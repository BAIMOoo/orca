import type { ClaudeUsageSnapshot } from '../../../../shared/agent-usage/analytics/claude-usage-types'
import type { CodexUsageSnapshot } from '../../../../shared/agent-usage/analytics/codex-usage-types'
import type { MuseUsageSnapshot } from '../../../../shared/agent-usage/analytics/muse-usage-types'
import type { OpenCodeUsageSnapshot } from '../../../../shared/agent-usage/analytics/opencode-usage-types'
import { buildEmptySeriesBuckets, normalizeLegacyModelFamily } from './usage-dashboard-buckets'
import type {
  UsageDashboardModelRow,
  UsageDashboardProviderId,
  UsageDashboardProviderSummary,
  UsageDashboardQueryRequest,
  UsageDashboardQueryResponse
} from './usage-dashboard-contract'

export { buildEmptySeriesBuckets, normalizeLegacyModelFamily }

export type LegacyUsageSnapshots = {
  claude?: ClaudeUsageSnapshot | null
  codex?: CodexUsageSnapshot | null
  opencode?: OpenCodeUsageSnapshot | null
  muse?: MuseUsageSnapshot | null
}

type ProviderBucketData = {
  provider: UsageDashboardProviderId
  summary: UsageDashboardProviderSummary
  daily: { day: string; tokens: number }[]
  models: UsageDashboardModelRow[]
}

function upsertModelRow(
  map: Map<string, UsageDashboardModelRow>,
  row: UsageDashboardModelRow
): void {
  const key = `${row.provider}::${row.model}`
  const existing = map.get(key)
  if (!existing) {
    map.set(key, { ...row, rawModels: [...row.rawModels].sort() })
    return
  }
  existing.uncachedInputTokens += row.uncachedInputTokens
  existing.cacheReadTokens += row.cacheReadTokens
  existing.cacheWriteTokens += row.cacheWriteTokens
  existing.outputTokens += row.outputTokens
  existing.reasoningTokens += row.reasoningTokens
  existing.totalProcessedTokens += row.totalProcessedTokens
  existing.sessionCount += row.sessionCount
  existing.costUsd += row.costUsd
  existing.cacheSavingsUsd += row.cacheSavingsUsd
  existing.unpriced = existing.unpriced && row.unpriced
  existing.rawModels = [...new Set([...existing.rawModels, ...row.rawModels])].sort()
}

function convertClaudeSnapshot(snapshot: ClaudeUsageSnapshot): ProviderBucketData | null {
  const s = snapshot.summary
  const totalProcessed = s.inputTokens + s.cacheReadTokens + s.cacheWriteTokens + s.outputTokens
  if (totalProcessed <= 0 && s.sessions <= 0) {
    return null
  }
  const modelMap = new Map<string, UsageDashboardModelRow>()
  for (const row of snapshot.modelBreakdown) {
    const rawName = row.label || row.key
    upsertModelRow(modelMap, {
      provider: 'claude',
      model: normalizeLegacyModelFamily(rawName),
      rawModels: [rawName],
      uncachedInputTokens: row.inputTokens,
      cacheReadTokens: row.cacheReadTokens,
      cacheWriteTokens: row.cacheWriteTokens,
      outputTokens: row.outputTokens,
      reasoningTokens: 0,
      totalProcessedTokens:
        row.inputTokens + row.cacheReadTokens + row.cacheWriteTokens + row.outputTokens,
      sessionCount: row.sessions,
      costUsd: row.estimatedCostUsd ?? 0,
      cacheSavingsUsd: 0,
      unpriced: row.estimatedCostUsd === null
    })
  }
  return {
    provider: 'claude',
    summary: {
      provider: 'claude',
      sessionCount: s.sessions,
      uncachedInputTokens: s.inputTokens,
      cacheReadTokens: s.cacheReadTokens,
      cacheWriteTokens: s.cacheWriteTokens,
      outputTokens: s.outputTokens,
      reasoningTokens: 0,
      totalProcessedTokens: totalProcessed,
      costUsd: s.estimatedCostUsd ?? 0,
      cacheSavingsUsd: 0,
      hasUnpricedModels: s.hasUnpricedModels || s.estimatedCostUsd === null
    },
    daily: snapshot.daily.map((d) => ({
      day: d.day,
      tokens: d.inputTokens + d.cacheReadTokens + d.cacheWriteTokens + d.outputTokens
    })),
    models: [...modelMap.values()]
  }
}

function convertInclusiveInputSnapshot(
  provider: 'codex' | 'opencode' | 'muse',
  snapshot: CodexUsageSnapshot | OpenCodeUsageSnapshot | MuseUsageSnapshot
): ProviderBucketData | null {
  const s = snapshot.summary
  const uncached = Math.max(s.inputTokens - s.cachedInputTokens, 0)
  const totalProcessed = uncached + s.cachedInputTokens + s.outputTokens
  if (totalProcessed <= 0 && s.sessions <= 0) {
    return null
  }
  const summaryCost = 'estimatedCostUsd' in s ? (s.estimatedCostUsd ?? 0) : 0
  const hasUnpriced =
    provider === 'muse'
      ? true
      : 'hasUnpricedModels' in s
        ? Boolean(s.hasUnpricedModels)
        : 'estimatedCostUsd' in s && s.estimatedCostUsd === null
  const modelMap = new Map<string, UsageDashboardModelRow>()
  for (const row of snapshot.modelBreakdown) {
    const rawName = row.label || row.key
    const rowUncached = Math.max(row.inputTokens - row.cachedInputTokens, 0)
    const rowCost = 'estimatedCostUsd' in row ? row.estimatedCostUsd : null
    upsertModelRow(modelMap, {
      provider,
      model: normalizeLegacyModelFamily(rawName),
      rawModels: [rawName],
      uncachedInputTokens: rowUncached,
      cacheReadTokens: row.cachedInputTokens,
      cacheWriteTokens: 0,
      outputTokens: row.outputTokens,
      reasoningTokens: row.reasoningOutputTokens,
      totalProcessedTokens: rowUncached + row.cachedInputTokens + row.outputTokens,
      sessionCount: row.sessions,
      costUsd: rowCost ?? 0,
      cacheSavingsUsd: 0,
      unpriced: rowCost === null
    })
  }
  return {
    provider,
    summary: {
      provider,
      sessionCount: s.sessions,
      uncachedInputTokens: uncached,
      cacheReadTokens: s.cachedInputTokens,
      cacheWriteTokens: 0,
      outputTokens: s.outputTokens,
      reasoningTokens: s.reasoningOutputTokens,
      totalProcessedTokens: totalProcessed,
      costUsd: summaryCost,
      cacheSavingsUsd: 0,
      hasUnpricedModels: hasUnpriced
    },
    daily: snapshot.daily.map((d) => ({
      day: d.day,
      tokens:
        Math.max(d.inputTokens - d.cachedInputTokens, 0) + d.cachedInputTokens + d.outputTokens
    })),
    models: [...modelMap.values()]
  }
}

export function convertLegacySnapshotsToDashboardResponse(
  snapshots: LegacyUsageSnapshots,
  request: UsageDashboardQueryRequest
): UsageDashboardQueryResponse {
  const nowMs = request.nowMs ?? Date.now()
  const series = buildEmptySeriesBuckets(request.range, nowMs)
  const bucketByKey = new Map(series.map((b) => [b.bucketKey, b]))
  const providerData: ProviderBucketData[] = []

  const includeProvider = (id: UsageDashboardProviderId): boolean =>
    !request.provider || request.provider === 'all' || request.provider === id

  const pushIfPresent = (data: ProviderBucketData | null): void => {
    if (data) {
      providerData.push(data)
    }
  }
  if (snapshots.claude && includeProvider('claude')) {
    pushIfPresent(convertClaudeSnapshot(snapshots.claude))
  }
  if (snapshots.codex && includeProvider('codex')) {
    pushIfPresent(convertInclusiveInputSnapshot('codex', snapshots.codex))
  }
  if (snapshots.opencode && includeProvider('opencode')) {
    pushIfPresent(convertInclusiveInputSnapshot('opencode', snapshots.opencode))
  }
  if (snapshots.muse && includeProvider('muse')) {
    pushIfPresent(convertInclusiveInputSnapshot('muse', snapshots.muse))
  }

  const providers: UsageDashboardProviderSummary[] = []
  const models: UsageDashboardModelRow[] = []
  let totalSessionCount = 0
  let uncachedInputTokens = 0
  let cacheReadTokens = 0
  let cacheWriteTokens = 0
  let outputTokens = 0
  let reasoningTokens = 0
  let costUsd = 0
  let hasUnpricedModels = false

  for (const item of providerData) {
    providers.push(item.summary)
    models.push(...item.models)
    totalSessionCount += item.summary.sessionCount
    uncachedInputTokens += item.summary.uncachedInputTokens
    cacheReadTokens += item.summary.cacheReadTokens
    cacheWriteTokens += item.summary.cacheWriteTokens
    outputTokens += item.summary.outputTokens
    reasoningTokens += item.summary.reasoningTokens
    costUsd += item.summary.costUsd
    hasUnpricedModels = hasUnpricedModels || item.summary.hasUnpricedModels

    const totalDailyTokens = item.daily.reduce((acc, d) => acc + d.tokens, 0)
    for (const point of item.daily) {
      const bucket = bucketByKey.get(point.day)
      if (!bucket) {
        continue
      }
      const estimatedDayCost =
        totalDailyTokens > 0 && item.summary.costUsd > 0
          ? (point.tokens / totalDailyTokens) * item.summary.costUsd
          : 0
      const prev = bucket.byProvider[item.provider] ?? {
        tokens: 0,
        costUsd: 0,
        cacheSavingsUsd: 0
      }
      prev.tokens += point.tokens
      prev.costUsd += estimatedDayCost
      bucket.byProvider[item.provider] = prev
      bucket.totalTokens += point.tokens
      bucket.totalCostUsd += estimatedDayCost
    }
  }

  return {
    schemaVersion: 1,
    generatedAtMs: nowMs,
    range: request.range,
    scope: request.scope,
    granularity: request.range === '24h' ? 'hour' : 'day',
    totalSessionCount,
    totals: {
      uncachedInputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      outputTokens,
      reasoningTokens,
      totalProcessedTokens: uncachedInputTokens + cacheReadTokens + cacheWriteTokens + outputTokens,
      costUsd,
      cacheSavingsUsd: 0,
      hasUnpricedModels
    },
    providers,
    series,
    models,
    diagnostics: {
      zstFilesScanned: 0,
      zstFilesSkipped: 0,
      corruptFilesSkipped: 0,
      scanDurationMs: 0
    }
  }
}
