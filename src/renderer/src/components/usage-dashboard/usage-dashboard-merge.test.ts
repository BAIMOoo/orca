import { describe, expect, it } from 'vitest'
import type { OpenCodeUsageSnapshot } from '../../../../shared/agent-usage/analytics/opencode-usage-types'
import type { CodexUsageSnapshot } from '../../../../shared/agent-usage/analytics/codex-usage-types'
import { HOUR_MS, buildEmptySeriesBuckets } from './usage-dashboard-buckets'
import type {
  UsageDashboardQueryResponse,
  UsageDashboardSeriesBucket
} from './usage-dashboard-contract'
import { convertLegacySnapshotsWithMetadata } from './usage-dashboard-legacy-adapter'
import { mergeUsageDashboardResponses } from './usage-dashboard-merge'

function formatOffsetHourKey(utcMs: number, offsetHours: number): string {
  const shifted = new Date(utcMs + offsetHours * HOUR_MS)
  const y = shifted.getUTCFullYear()
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0')
  const d = String(shifted.getUTCDate()).padStart(2, '0')
  const h = String(shifted.getUTCHours()).padStart(2, '0')
  return `${y}-${m}-${d}T${h}`
}

function makeHourlyHostResponse(args: {
  endHourUtcMs: number
  offsetHours: number
  provider: 'antigravity' | 'codex'
  latestHourTokens: number
  latestHourCostUsd: number
}): UsageDashboardQueryResponse {
  const series: UsageDashboardSeriesBucket[] = []
  for (let offset = 23; offset >= 0; offset -= 1) {
    const startMs = args.endHourUtcMs - offset * HOUR_MS
    const isLatest = offset === 0
    const tokens = isLatest ? args.latestHourTokens : 0
    const costUsd = isLatest ? args.latestHourCostUsd : 0
    series.push({
      bucketKey: formatOffsetHourKey(startMs, args.offsetHours),
      bucketStartMs: startMs,
      byProvider: isLatest ? { [args.provider]: { tokens, costUsd, cacheSavingsUsd: 0 } } : {},
      totalTokens: tokens,
      totalCostUsd: costUsd
    })
  }
  return {
    schemaVersion: 1,
    generatedAtMs: args.endHourUtcMs,
    range: '24h',
    scope: 'orca',
    granularity: 'hour',
    totalSessionCount: 1,
    totals: {
      uncachedInputTokens: args.latestHourTokens,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      totalProcessedTokens: args.latestHourTokens,
      costUsd: args.latestHourCostUsd,
      cacheSavingsUsd: 0,
      hasUnpricedModels: false
    },
    providers: [
      {
        provider: args.provider,
        sessionCount: 1,
        uncachedInputTokens: args.latestHourTokens,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        totalProcessedTokens: args.latestHourTokens,
        costUsd: args.latestHourCostUsd,
        cacheSavingsUsd: 0,
        hasUnpricedModels: false
      }
    ],
    series,
    models: [],
    diagnostics: {
      zstFilesScanned: 0,
      zstFilesSkipped: 0,
      corruptFilesSkipped: 0,
      scanDurationMs: 1
    }
  }
}

describe('usage-dashboard-merge', () => {
  it('merges 24h buckets by utc start across timezones and dst', () => {
    // Same UTC instant: 2026-12-15T07:00:00Z = Shanghai 15:00 (+08) = Remote 05:00 (-02).
    const endHourUtcMs = Date.UTC(2026, 11, 15, 7, 0, 0)
    const shanghai = makeHourlyHostResponse({
      endHourUtcMs,
      offsetHours: 8,
      provider: 'antigravity',
      latestHourTokens: 1_000,
      latestHourCostUsd: 2
    })
    const utcMinus2 = makeHourlyHostResponse({
      endHourUtcMs,
      offsetHours: -2,
      provider: 'codex',
      latestHourTokens: 500,
      latestHourCostUsd: 1
    })

    // Cross-timezone merge stays strictly 24 buckets and merges both hosts into the exact same UTC hour.
    const merged = mergeUsageDashboardResponses([shanghai, utcMinus2], {
      range: '24h',
      scope: 'orca',
      nowMs: endHourUtcMs + 15 * 60_000
    })
    expect(merged.series).toHaveLength(24)
    const latestBucket = merged.series.at(-1)
    expect(latestBucket?.bucketStartMs).toBe(endHourUtcMs)
    expect(latestBucket?.totalTokens).toBe(1_500)
    expect(latestBucket?.totalCostUsd).toBe(3)
    expect(latestBucket?.byProvider.antigravity?.tokens).toBe(1_000)
    expect(latestBucket?.byProvider.codex?.tokens).toBe(500)

    // Single remote host keeps its own 24-bucket window without injecting browser-timezone extra buckets.
    const singleRemote = mergeUsageDashboardResponses([utcMinus2], {
      range: '24h',
      scope: 'orca',
      nowMs: endHourUtcMs + 15 * 60_000
    })
    expect(singleRemote.series).toHaveLength(24)
    expect(singleRemote.series[23]?.bucketKey).toBe('2026-12-15T05')
    expect(singleRemote.series[23]?.bucketStartMs).toBe(endHourUtcMs)
    expect(singleRemote.series[23]?.totalTokens).toBe(500)

    // America/New_York DST fall-back day (2026-11-01 02:30 EST = 07:30Z) has two distinct 01:00 UTC hours.
    const dstNowMs = Date.UTC(2026, 10, 1, 7, 30, 0)
    const dstEndHourUtcMs = Date.UTC(2026, 10, 1, 7, 0, 0)
    const firstOneAmUtc = Date.UTC(2026, 10, 1, 5, 0, 0) // 01:00 EDT
    const secondOneAmUtc = Date.UTC(2026, 10, 1, 6, 0, 0) // 01:00 EST

    const emptyDst = buildEmptySeriesBuckets('24h', dstNowMs)
    expect(emptyDst).toHaveLength(24)
    expect(new Set(emptyDst.map((b) => b.bucketStartMs)).size).toBe(24)

    const dstSeries: UsageDashboardSeriesBucket[] = Array.from({ length: 24 }, (_, idx) => {
      const startMs = dstEndHourUtcMs - (23 - idx) * HOUR_MS
      const isRepeatedOneAm = startMs === firstOneAmUtc || startMs === secondOneAmUtc
      const tokens = startMs === firstOneAmUtc ? 100 : startMs === secondOneAmUtc ? 200 : 0
      return {
        bucketKey: isRepeatedOneAm ? '2026-11-01T01' : formatOffsetHourKey(startMs, -5),
        bucketStartMs: startMs,
        byProvider: tokens > 0 ? { codex: { tokens, costUsd: 0, cacheSavingsUsd: 0 } } : {},
        totalTokens: tokens,
        totalCostUsd: 0
      }
    })
    const dstHost: UsageDashboardQueryResponse = {
      ...utcMinus2,
      generatedAtMs: dstNowMs,
      series: dstSeries
    }
    const mergedDst = mergeUsageDashboardResponses([dstHost], {
      range: '24h',
      scope: 'orca',
      nowMs: dstNowMs
    })
    expect(mergedDst.series).toHaveLength(24)
    expect(mergedDst.series.find((b) => b.bucketStartMs === firstOneAmUtc)?.totalTokens).toBe(100)
    expect(mergedDst.series.find((b) => b.bucketStartMs === secondOneAmUtc)?.totalTokens).toBe(200)
  })

  it('normalizes legacy opencode reasoning and preserves remote boundary days without fabricating daily cost', () => {
    const nowMs = new Date(2026, 11, 14, 20, 0, 0, 0).getTime()
    // Remote host is ahead by one calendar day (2026-12-15) while browser is still on 2026-12-14.
    const openCodeSnapshot: OpenCodeUsageSnapshot = {
      scanState: {
        enabled: true,
        isScanning: false,
        lastScanStartedAt: nowMs - 1000,
        lastScanCompletedAt: nowMs,
        lastScanError: null,
        hasAnyOpenCodeData: true
      },
      summary: {
        scope: 'orca',
        range: '7d',
        sessions: 2,
        events: 4,
        inputTokens: 140,
        cachedInputTokens: 40,
        outputTokens: 20,
        reasoningOutputTokens: 30,
        totalTokens: 190,
        estimatedCostUsd: 1,
        topModel: 'deepseek-r1',
        topProject: 'orca',
        hasAnyOpenCodeData: true
      },
      daily: [
        {
          day: '2026-12-14',
          inputTokens: 70,
          cachedInputTokens: 20,
          outputTokens: 10,
          reasoningOutputTokens: 15,
          totalTokens: 95
        },
        {
          day: '2026-12-15',
          inputTokens: 70,
          cachedInputTokens: 20,
          outputTokens: 10,
          reasoningOutputTokens: 15,
          totalTokens: 95
        }
      ],
      modelBreakdown: [
        {
          key: 'deepseek-r1',
          label: 'deepseek-r1',
          sessions: 2,
          events: 4,
          inputTokens: 140,
          cachedInputTokens: 40,
          outputTokens: 20,
          reasoningOutputTokens: 30,
          totalTokens: 190,
          estimatedCostUsd: 1
        }
      ],
      projectBreakdown: [],
      recentSessions: []
    }

    const codexSnapshot: CodexUsageSnapshot = {
      scanState: {
        enabled: true,
        isScanning: false,
        lastScanStartedAt: nowMs - 1000,
        lastScanCompletedAt: nowMs,
        lastScanError: null,
        hasAnyCodexData: true
      },
      summary: {
        scope: 'orca',
        range: '7d',
        sessions: 2,
        events: 2,
        inputTokens: 100,
        cachedInputTokens: 0,
        outputTokens: 100,
        reasoningOutputTokens: 40,
        totalTokens: 200,
        estimatedCostUsd: 1,
        hasUnpricedModels: true,
        topModel: 'gpt-6.3-astra',
        topProject: 'orca',
        hasAnyCodexData: true
      },
      daily: [
        // Day 1: 100 tokens of an unpriced free model; Day 2: 100 tokens of a $1.00 paid model.
        {
          day: '2026-12-13',
          inputTokens: 50,
          cachedInputTokens: 0,
          outputTokens: 50,
          reasoningOutputTokens: 20,
          totalTokens: 100
        },
        {
          day: '2026-12-14',
          inputTokens: 50,
          cachedInputTokens: 0,
          outputTokens: 50,
          reasoningOutputTokens: 20,
          totalTokens: 100
        }
      ],
      modelBreakdown: [
        {
          key: 'free-model',
          label: 'free-model',
          sessions: 1,
          events: 1,
          inputTokens: 50,
          cachedInputTokens: 0,
          outputTokens: 50,
          reasoningOutputTokens: 20,
          totalTokens: 100,
          estimatedCostUsd: null,
          hasInferredPricing: false
        },
        {
          key: 'paid-model',
          label: 'paid-model',
          sessions: 1,
          events: 1,
          inputTokens: 50,
          cachedInputTokens: 0,
          outputTokens: 50,
          reasoningOutputTokens: 20,
          totalTokens: 100,
          estimatedCostUsd: 1,
          hasInferredPricing: false
        }
      ],
      projectBreakdown: [],
      recentSessions: []
    }

    const converted = convertLegacySnapshotsWithMetadata(
      { opencode: openCodeSnapshot, codex: codexSnapshot },
      { range: '7d', scope: 'orca', nowMs }
    )

    // B2: OpenCode normalized outputTokens = 20 + 30 = 50, totalProcessedTokens = 190, combined cache flagged.
    expect(converted.combinedCacheReadWrite).toBe(true)
    const ocProvider = converted.response.providers.find((p) => p.provider === 'opencode')
    expect(ocProvider?.uncachedInputTokens).toBe(100)
    expect(ocProvider?.cacheReadTokens).toBe(40)
    expect(ocProvider?.outputTokens).toBe(50)
    expect(ocProvider?.reasoningTokens).toBe(30)
    expect(ocProvider?.totalProcessedTokens).toBe(190)

    const ocModel = converted.response.models.find((m) => m.provider === 'opencode')
    expect(ocModel?.outputTokens).toBe(50)
    expect(ocModel?.totalProcessedTokens).toBe(190)

    // Codex keeps inclusive reasoning semantics (output=100 already includes reasoning=40).
    const codexProvider = converted.response.providers.find((p) => p.provider === 'codex')
    expect(codexProvider?.outputTokens).toBe(100)
    expect(codexProvider?.totalProcessedTokens).toBe(200)

    // B1: Remote ahead boundary day 2026-12-15 is preserved rather than dropped.
    const dec15 = converted.response.series.find((b) => b.bucketKey === '2026-12-15')
    expect(dec15?.byProvider.opencode?.tokens).toBe(95)

    // B4: Totals and model costs stay intact, while daily buckets NEVER fabricate pro-rated daily costs.
    expect(converted.response.totals.costUsd).toBe(2)
    expect(converted.response.models.find((m) => m.model === 'paid-model')?.costUsd).toBe(1)
    expect(converted.response.models.find((m) => m.model === 'free-model')?.costUsd).toBe(0)
    for (const bucket of converted.response.series) {
      expect(bucket.totalCostUsd).toBe(0)
      expect(bucket.byProvider.codex?.costUsd ?? 0).toBe(0)
      expect(bucket.byProvider.opencode?.costUsd ?? 0).toBe(0)
    }
  })
})
