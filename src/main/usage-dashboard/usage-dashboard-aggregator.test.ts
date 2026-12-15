import { expect, it } from 'vitest'
import { aggregateUsageDashboard, type DashboardEvent } from './usage-dashboard-aggregator'
import { toUsageEvent } from './usage-dashboard-event'

const diagnostics = {
  zstFilesScanned: 0,
  zstFilesSkipped: 0,
  corruptFilesSkipped: 0,
  scanDurationMs: 0
}

function event(timestampMs: number, tokens: number): DashboardEvent {
  return {
    ...toUsageEvent(
      {
        timestamp: new Date(timestampMs).toISOString(),
        sessionId: 'one-session',
        cwd: null,
        model: 'gemini-4-hydrogen-low'
      },
      String(timestampMs),
      { uncachedInputTokens: tokens }
    )!,
    provider: 'antigravity'
  }
}

it('buckets 24h by exact event timestamp with 24 contiguous slots', () => {
  const hour = 3_600_000
  const now = new Date(2026, 11, 15, 12, 45)
  const start = new Date(2026, 11, 14, 13).getTime()
  const nowMs = now.getTime()
  const events = [
    event(nowMs - 30 * hour, 100),
    event(nowMs - 2 * hour, 20),
    event(start - 1, 100),
    event(start, 2),
    event(nowMs, 1),
    event(nowMs + 1, 100)
  ]
  const result = aggregateUsageDashboard(
    events,
    { range: '24h', scope: 'orca' },
    nowMs,
    diagnostics
  )
  expect(result.series).toHaveLength(24)
  expect(result.series.map((bucket) => bucket.bucketStartMs)).toEqual(
    Array.from({ length: 24 }, (_, index) => start + index * hour)
  )
  expect(result.series[0]).toMatchObject({ bucketKey: '2026-12-14T13', totalTokens: 2 })
  expect(result.series[21]).toMatchObject({ bucketKey: '2026-12-15T10', totalTokens: 20 })
  expect(result.series[23].totalTokens).toBe(1)
  expect(result.totalSessionCount).toBe(1)
  expect(result.totals.totalProcessedTokens).toBe(23)
  expect(result.series.reduce((sum, bucket) => sum + bucket.totalTokens, 0)).toBe(23)
})

it('returns consecutive local calendar days with conserved model totals', () => {
  const nowMs = new Date(2026, 2, 10, 12).getTime()
  const events = [
    event(new Date(2026, 2, 5, 12).getTime(), 100),
    event(nowMs, 42),
    event(nowMs + 1, 900)
  ]
  for (const [range, count, first] of [
    ['7d', 7, '2026-03-04'],
    ['30d', 30, '2026-02-09'],
    ['90d', 90, '2025-12-11']
  ] as const) {
    const result = aggregateUsageDashboard(events, { range, scope: 'all' }, nowMs, diagnostics)
    expect(result.series).toHaveLength(count)
    expect(result.series[0].bucketKey).toBe(first)
    expect(result.series[count - 1].bucketKey).toBe('2026-03-10')
    for (const [index, bucket] of result.series.entries()) {
      const expected = new Date(2026, 2, 10 - (count - 1 - index))
      expect(bucket.bucketStartMs).toBe(expected.getTime())
    }
    expect(result.series.reduce((sum, bucket) => sum + bucket.totalTokens, 0)).toBe(142)
    expect(result.models.reduce((sum, model) => sum + model.totalProcessedTokens, 0)).toBe(
      result.totals.totalProcessedTokens
    )
  }
})

it('merges model rows without losing original models or token counts', () => {
  const nowMs = new Date(2026, 11, 15, 12).getTime()
  const neon = { ...event(nowMs, 100), cacheReadTokens: 500, outputTokens: 50, contextTokens: 600 }
  const events: DashboardEvent[] = [
    { ...neon, rawModel: 'gemini-4-neon-xhigh' },
    { ...neon, rawModel: 'gemini-4-neon-high' },
    { ...event(nowMs, 10), rawModel: 'gpt-6.3-astra', provider: 'codex' },
    { ...event(nowMs, 20), rawModel: 'muse-ember-1.1', provider: 'codex' },
    { ...event(nowMs, 30), rawModel: 'deepseek-v4-flash', provider: 'muse' }
  ]
  const result = aggregateUsageDashboard(events, { range: '24h', scope: 'all' }, nowMs, diagnostics)
  expect(result.models[0]).toMatchObject({
    model: 'gemini-4-neon',
    rawModels: ['gemini-4-neon-high', 'gemini-4-neon-xhigh'],
    totalProcessedTokens: 1300,
    costUsd: 0.0018,
    cacheSavingsUsd: 0.0018,
    unpriced: false
  })
  expect(result.models.filter((model) => model.unpriced)).toMatchObject([
    { model: 'deepseek-v4-flash', costUsd: 0, cacheSavingsUsd: 0 },
    { model: 'muse-ember-1.1', costUsd: 0, cacheSavingsUsd: 0 }
  ])
  expect(result.totals.totalProcessedTokens).toBe(1360)
  expect(result.models.reduce((sum, model) => sum + model.totalProcessedTokens, 0)).toBe(1360)
})
