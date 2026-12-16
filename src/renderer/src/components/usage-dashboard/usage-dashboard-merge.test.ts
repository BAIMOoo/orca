import { describe, expect, it } from 'vitest'
import type { OpenCodeUsageSnapshot } from '../../../../shared/agent-usage/analytics/opencode-usage-types'
import type { CodexUsageSnapshot } from '../../../../shared/agent-usage/analytics/codex-usage-types'
import {
  HOUR_MS,
  buildEmptySeriesBuckets,
  computePartialDailyCostMeta
} from './usage-dashboard-buckets'
import type {
  UsageDashboardQueryResponse,
  UsageDashboardSeriesBucket
} from './usage-dashboard-contract'
import { formatSeriesBucketLabel } from './usage-dashboard-format'
import { convertLegacySnapshotsWithMetadata } from './usage-dashboard-legacy-adapter'
import { evaluateLegacyHostOutcome } from './usage-dashboard-legacy-fetch'
import { mergeUsageDashboardResponses } from './usage-dashboard-merge'
import { resolveChartProviderIds } from './usage-spline-math'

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

  it('preserves true zero buckets from both phases when merging Shanghai and Kolkata hosts', () => {
    const shanghaiZeroMs = Date.UTC(2026, 11, 15, 10, 0, 0)
    const kolkataZeroMs = Date.UTC(2026, 11, 15, 11, 30, 0)
    const makePhaseHost = (args: {
      endMs: number
      provider: 'antigravity' | 'codex'
      zeroMs: number
      bucketKeyFor: (startMs: number) => string
    }): UsageDashboardQueryResponse => {
      const base = makeHourlyHostResponse({
        endHourUtcMs: args.endMs,
        offsetHours: 8,
        provider: args.provider,
        latestHourTokens: 100,
        latestHourCostUsd: 1
      })
      const series: UsageDashboardSeriesBucket[] = Array.from({ length: 24 }, (_, idx) => {
        const startMs = args.endMs - (23 - idx) * HOUR_MS
        const isZero = startMs === args.zeroMs
        return {
          bucketKey: args.bucketKeyFor(startMs),
          bucketStartMs: startMs,
          byProvider: isZero
            ? {}
            : { [args.provider]: { tokens: 100, costUsd: 1, cacheSavingsUsd: 0 } },
          totalTokens: isZero ? 0 : 100,
          totalCostUsd: isZero ? 0 : 1
        }
      })
      return { ...base, series }
    }
    const shanghai = makePhaseHost({
      endMs: Date.UTC(2026, 11, 15, 12, 0, 0),
      provider: 'antigravity',
      zeroMs: shanghaiZeroMs,
      bucketKeyFor: (startMs) => formatOffsetHourKey(startMs, 8)
    })
    const kolkata = makePhaseHost({
      endMs: Date.UTC(2026, 11, 15, 12, 30, 0),
      provider: 'codex',
      zeroMs: kolkataZeroMs,
      bucketKeyFor: (startMs) => {
        const shifted = new Date(startMs + 330 * 60_000)
        const m = String(shifted.getUTCMonth() + 1).padStart(2, '0')
        const d = String(shifted.getUTCDate()).padStart(2, '0')
        const h = String(shifted.getUTCHours()).padStart(2, '0')
        return `${shifted.getUTCFullYear()}-${m}-${d}T${h}`
      }
    })

    const merged = mergeUsageDashboardResponses([shanghai, kolkata], {
      range: '24h',
      scope: 'orca',
      nowMs: Date.UTC(2026, 11, 15, 12, 45, 0)
    })
    expect(merged.series).toHaveLength(48)
    expect(new Set(merged.series.map((b) => b.bucketStartMs)).size).toBe(48)
    expect(
      merged.series.some((b) => ((b.bucketStartMs % HOUR_MS) + HOUR_MS) % HOUR_MS === 15 * 60_000)
    ).toBe(false)
    const shanghaiZero = merged.series.find((b) => b.bucketStartMs === shanghaiZeroMs)
    const kolkataZero = merged.series.find((b) => b.bucketStartMs === kolkataZeroMs)
    expect(shanghaiZero).toMatchObject({ totalTokens: 0, totalCostUsd: 0 })
    expect(kolkataZero).toMatchObject({ totalTokens: 0, totalCostUsd: 0 })
    expect(kolkataZero?.byProvider.codex?.tokens ?? 0).toBe(0)
    expect(merged.series.findIndex((b) => b.bucketStartMs === shanghaiZeroMs)).toBeLessThan(
      merged.series.findIndex((b) => b.bucketStartMs === kolkataZeroMs)
    )
    expect(
      merged.series.find((b) => b.bucketStartMs === Date.UTC(2026, 11, 15, 10, 30, 0))?.totalCostUsd
    ).toBe(1)
    expect(
      merged.series.find((b) => b.bucketStartMs === Date.UTC(2026, 11, 15, 11, 0, 0))?.totalCostUsd
    ).toBe(1)
  })
  it('seeds empty 24h template when all responses are empty', () => {
    const endHourUtcMs = Date.UTC(2026, 11, 15, 7, 0, 0)
    const empty = (provider: 'antigravity' | 'codex'): UsageDashboardQueryResponse => ({
      ...makeHourlyHostResponse({
        endHourUtcMs,
        offsetHours: 8,
        provider,
        latestHourTokens: 0,
        latestHourCostUsd: 0
      }),
      series: []
    })
    const merged = mergeUsageDashboardResponses([empty('antigravity'), empty('codex')], {
      range: '24h',
      scope: 'orca',
      nowMs: endHourUtcMs + 15 * 60_000
    })
    expect(merged.series).toHaveLength(24)
    expect(new Set(merged.series.map((b) => b.bucketStartMs)).size).toBe(24)
    expect(merged.series.every((b) => b.totalTokens === 0 && b.totalCostUsd === 0)).toBe(true)
    for (let i = 1; i < merged.series.length; i += 1) {
      expect(merged.series[i]?.bucketStartMs).toBe(
        (merged.series[i - 1]?.bucketStartMs ?? 0) + HOUR_MS
      )
    }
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

  it('preserves non-hour-aligned host buckets distinguishes dst labels and avoids fake zero legacy cost', () => {
    // B1a: Single UTC+05:30 host (India 18:00 = 12:30Z) preserves exact bucketStartMs & bucketKey without UTC truncation.
    const indiaEndStartMs = Date.UTC(2026, 11, 15, 12, 30, 0)
    const indiaSeries: UsageDashboardSeriesBucket[] = Array.from({ length: 24 }, (_, idx) => {
      const startMs = indiaEndStartMs - (23 - idx) * HOUR_MS
      const shifted = new Date(startMs + 330 * 60_000)
      const key = `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(shifted.getUTCDate()).padStart(2, '0')}T${String(shifted.getUTCHours()).padStart(2, '0')}`
      const isLatest = idx === 23
      return {
        bucketKey: key,
        bucketStartMs: startMs,
        byProvider: isLatest ? { codex: { tokens: 750, costUsd: 1.5, cacheSavingsUsd: 0 } } : {},
        totalTokens: isLatest ? 750 : 0,
        totalCostUsd: isLatest ? 1.5 : 0
      }
    })
    const indiaHost: UsageDashboardQueryResponse = {
      ...makeHourlyHostResponse({
        endHourUtcMs: Date.UTC(2026, 11, 15, 12, 0, 0),
        offsetHours: 8,
        provider: 'codex',
        latestHourTokens: 750,
        latestHourCostUsd: 1.5
      }),
      generatedAtMs: indiaEndStartMs + 10 * 60_000,
      series: indiaSeries
    }

    const singleIndia = mergeUsageDashboardResponses([indiaHost], {
      range: '24h',
      scope: 'orca',
      nowMs: indiaEndStartMs + 10 * 60_000
    })
    expect(singleIndia.series).toHaveLength(24)
    expect(singleIndia.series[23]?.bucketStartMs).toBe(indiaEndStartMs)
    expect(singleIndia.series[23]?.bucketKey).toBe('2026-12-15T18')
    expect(singleIndia.series[23]?.totalTokens).toBe(750)

    // B1b: Mixed-phase hosts (Shanghai 12:00Z + India 12:30Z) do NOT merge off-phase intervals into the same bucket.
    const shanghai12 = makeHourlyHostResponse({
      endHourUtcMs: Date.UTC(2026, 11, 15, 12, 0, 0),
      offsetHours: 8,
      provider: 'antigravity',
      latestHourTokens: 1_000,
      latestHourCostUsd: 2
    })
    const mixedPhase = mergeUsageDashboardResponses([shanghai12, indiaHost], {
      range: '24h',
      scope: 'orca',
      nowMs: indiaEndStartMs + 10 * 60_000
    })
    const shanghaiBucket = mixedPhase.series.find(
      (b) => b.bucketStartMs === Date.UTC(2026, 11, 15, 12, 0, 0)
    )
    const indiaBucket = mixedPhase.series.find((b) => b.bucketStartMs === indiaEndStartMs)
    expect(shanghaiBucket?.totalTokens).toBe(1_000)
    expect(indiaBucket?.totalTokens).toBe(750)
    expect(
      mixedPhase.series.findIndex((b) => b.bucketStartMs === Date.UTC(2026, 11, 15, 12, 0, 0))
    ).toBeLessThan(mixedPhase.series.findIndex((b) => b.bucketStartMs === indiaEndStartMs))

    // B1c: DST fall-back repeated 01:00 buckets (EDT UTC-4 vs EST UTC-5) render distinct labels in en-US and zh-CN.
    const firstOneAm = { bucketKey: '2026-11-01T01', bucketStartMs: Date.UTC(2026, 10, 1, 5, 0, 0) }
    const secondOneAm = {
      bucketKey: '2026-11-01T01',
      bucketStartMs: Date.UTC(2026, 10, 1, 6, 0, 0)
    }
    const dstPair = [firstOneAm, secondOneAm]
    expect(formatSeriesBucketLabel(firstOneAm, 'hour', 'en-US', dstPair)).toBe('01:00 (UTC-4)')
    expect(formatSeriesBucketLabel(secondOneAm, 'hour', 'en-US', dstPair)).toBe('01:00 (UTC-5)')
    expect(formatSeriesBucketLabel(firstOneAm, 'hour', 'zh-CN', dstPair)).toBe('01:00时 (UTC-4)')
    expect(formatSeriesBucketLabel(secondOneAm, 'hour', 'zh-CN', dstPair)).toBe('01:00时 (UTC-5)')

    // B3: Historical legacy cache + latest scan error keeps cached data AND emits legacy-refresh-failed;
    // enabled + never completed first scan + empty data emits legacy-not-scanned (never legacy-degraded).
    const legacyEnv = { id: 'env-old', label: 'Old Mac', kind: 'remote' as const, online: true }
    const baseCodex: CodexUsageSnapshot = {
      scanState: {
        enabled: true,
        isScanning: false,
        lastScanStartedAt: 1000,
        lastScanCompletedAt: 2000,
        lastScanError: 'temporary disk error',
        hasAnyCodexData: true
      },
      summary: {
        scope: 'orca',
        range: '7d',
        sessions: 2,
        events: 4,
        inputTokens: 500,
        cachedInputTokens: 0,
        outputTokens: 100,
        reasoningOutputTokens: 0,
        totalTokens: 600,
        estimatedCostUsd: 3,
        hasUnpricedModels: false,
        topModel: 'gpt-6.3-astra',
        topProject: 'orca',
        hasAnyCodexData: true
      },
      daily: [
        {
          day: '2026-12-14',
          inputTokens: 500,
          cachedInputTokens: 0,
          outputTokens: 100,
          reasoningOutputTokens: 0,
          totalTokens: 600
        }
      ],
      modelBreakdown: [],
      projectBreakdown: [],
      recentSessions: []
    }
    const staleOutcome = evaluateLegacyHostOutcome(
      legacyEnv,
      { codex: baseCodex },
      { range: '7d', scope: 'orca', provider: 'codex' }
    )
    expect(staleOutcome.response?.totals.totalProcessedTokens).toBe(600)
    expect(staleOutcome.notices.map((n) => n.kind)).toEqual([
      'legacy-degraded',
      'legacy-refresh-failed'
    ])
    expect(staleOutcome.notices[1]?.detail).toContain('temporary disk error')

    const neverScannedCodex: CodexUsageSnapshot = {
      ...baseCodex,
      scanState: {
        enabled: true,
        isScanning: false,
        lastScanStartedAt: null,
        lastScanCompletedAt: null,
        lastScanError: null,
        hasAnyCodexData: false
      },
      summary: {
        ...baseCodex.summary,
        sessions: 0,
        events: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
        hasAnyCodexData: false
      },
      daily: [],
      modelBreakdown: []
    }
    const notScannedOutcome = evaluateLegacyHostOutcome(
      legacyEnv,
      { codex: neverScannedCodex },
      { range: '7d', scope: 'orca', provider: 'codex' }
    )
    expect(notScannedOutcome.response).toBeNull()
    expect(notScannedOutcome.notices.map((n) => n.kind)).toEqual(['legacy-not-scanned'])

    // B4: Mixed modern + legacy attributes legacy-only provider & day accurately so chart excludes fake zero curve.
    const modern7d: UsageDashboardQueryResponse = {
      ...shanghai12,
      range: '7d',
      granularity: 'day',
      series: [
        {
          bucketKey: '2026-12-14',
          bucketStartMs: Date.UTC(2026, 11, 14, 0, 0, 0),
          byProvider: {},
          totalTokens: 0,
          totalCostUsd: 0
        },
        {
          bucketKey: '2026-12-15',
          bucketStartMs: Date.UTC(2026, 11, 15, 0, 0, 0),
          byProvider: { antigravity: { tokens: 1_000, costUsd: 2, cacheSavingsUsd: 0 } },
          totalTokens: 1_000,
          totalCostUsd: 2
        }
      ]
    }
    const legacyConverted = convertLegacySnapshotsWithMetadata(
      { codex: baseCodex },
      { range: '7d', scope: 'orca', nowMs: Date.UTC(2026, 11, 15, 12, 0, 0) }
    ).response
    const partialMeta = computePartialDailyCostMeta([modern7d], [legacyConverted], null)
    expect(partialMeta.legacyOnlyDailyCostProviders).toEqual(['codex'])
    expect(partialMeta.legacyOnlyDailyCostBucketKeys).toEqual(['2026-12-14'])

    const mergedMixed = mergeUsageDashboardResponses([modern7d, legacyConverted], {
      range: '7d',
      scope: 'orca',
      nowMs: Date.UTC(2026, 11, 15, 12, 0, 0)
    })
    expect(
      resolveChartProviderIds({
        providerIds: ['antigravity', 'codex'],
        series: mergedMixed.series,
        dailyCostPartial: true,
        excludedDailyCostProviders: partialMeta.legacyOnlyDailyCostProviders
      })
    ).toEqual(['antigravity'])
    expect(
      resolveChartProviderIds({
        providerIds: ['antigravity', 'codex'],
        series: mergedMixed.series,
        dailyCostPartial: true
      })
    ).toEqual(['antigravity'])
  })
})
