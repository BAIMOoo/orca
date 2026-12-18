import { USAGE_DASHBOARD_PROVIDERS } from '../../../../../shared/usage-dashboard/constants'
import type {
  UsageDashboardModelRow,
  UsageDashboardProviderId,
  UsageDashboardProviderSummary,
  UsageDashboardQueryResponse,
  UsageDashboardRange,
  UsageDashboardScope,
  UsageDashboardSeriesBucket
} from '../usage-dashboard-contract'
import { isSliceWindowRolledOver, sliceBoundarySignature } from './block-boundaries'
import type { UsageDashboardSliceEntry } from './types'

export type ProjectedSliceBundle = {
  readonly response: UsageDashboardQueryResponse
  readonly matchedCount: number
  readonly excludedByBoundaryCount: number
  readonly oldestVerifiedAtMs: number
  readonly oldestObservedAtMs: number
  readonly staleWindow: boolean
  readonly hasIncompleteSlice: boolean
  readonly combinedCacheReadWrite: boolean
}

export function projectSlicesToQueryResponse(input: {
  readonly slices: readonly UsageDashboardSliceEntry[]
  readonly range: UsageDashboardRange
  readonly scope: UsageDashboardScope
  readonly providerFilter: UsageDashboardProviderId | 'all'
  readonly fallbackNowMs: number
}): ProjectedSliceBundle | null {
  const candidates = USAGE_DASHBOARD_PROVIDERS.flatMap((provider) => {
    if (input.providerFilter !== 'all' && provider !== input.providerFilter) {
      return []
    }
    const entry = input.slices.find(
      (item) =>
        item.scope === input.scope && item.range === input.range && item.provider === provider
    )
    return entry ? [entry] : []
  })
  if (candidates.length === 0) {
    return null
  }

  // Never merge slices across mismatched calendar boundaries (B4).
  const newest = [...candidates].sort(
    (left, right) =>
      right.window.endMs - left.window.endMs ||
      right.asOfMs - left.asOfMs ||
      right.verifiedAtMs - left.verifiedAtMs
  )[0]
  const refSignature = sliceBoundarySignature(newest)
  const matching: UsageDashboardSliceEntry[] = []
  let excludedByBoundaryCount = 0
  for (const slice of candidates) {
    if (sliceBoundarySignature(slice) === refSignature) {
      matching.push(slice)
    } else {
      excludedByBoundaryCount += 1
    }
  }
  if (matching.length === 0) {
    return null
  }

  const providers: UsageDashboardProviderSummary[] = []
  const models: UsageDashboardModelRow[] = []
  const seriesMap = new Map<string, UsageDashboardSeriesBucket>()
  let generatedAtMs = 0
  let oldestVerifiedAtMs = Number.POSITIVE_INFINITY
  let oldestObservedAtMs = Number.POSITIVE_INFINITY
  let staleWindow = false
  let hasIncompleteSlice = false
  let combinedCacheReadWrite = false
  let uncachedInputTokens = 0
  let cacheReadTokens = 0
  let cacheWriteTokens = 0
  let outputTokens = 0
  let reasoningTokens = 0
  let costUsd = 0
  let cacheSavingsUsd = 0
  let hasUnpricedModels = false

  for (const slice of matching) {
    generatedAtMs = Math.max(generatedAtMs, slice.asOfMs)
    if (slice.verifiedAtMs > 0) {
      oldestVerifiedAtMs = Math.min(oldestVerifiedAtMs, slice.verifiedAtMs)
    }
    if (slice.observedAtMs > 0) {
      oldestObservedAtMs = Math.min(oldestObservedAtMs, slice.observedAtMs)
    }
    if (isSliceWindowRolledOver(slice, input.fallbackNowMs)) {
      staleWindow = true
    }
    if (slice.coverage !== 'complete') {
      hasIncompleteSlice = true
    }
    combinedCacheReadWrite = combinedCacheReadWrite || slice.combinedCacheReadWrite

    const summary = slice.window.providerSummary
    if (summary.sessionCount > 0 || summary.totalProcessedTokens > 0) {
      providers.push(summary)
    }
    models.push(...slice.window.models)
    uncachedInputTokens += summary.uncachedInputTokens
    cacheReadTokens += summary.cacheReadTokens
    cacheWriteTokens += summary.cacheWriteTokens
    outputTokens += summary.outputTokens
    reasoningTokens += summary.reasoningTokens
    costUsd += summary.costUsd
    cacheSavingsUsd += summary.cacheSavingsUsd
    hasUnpricedModels = hasUnpricedModels || summary.hasUnpricedModels

    for (const bucket of slice.buckets) {
      let cell = seriesMap.get(bucket.bucketKey)
      if (!cell) {
        cell = {
          bucketKey: bucket.bucketKey,
          bucketStartMs: bucket.bucketStartMs,
          byProvider: {},
          totalTokens: 0,
          totalCostUsd: 0
        }
        seriesMap.set(bucket.bucketKey, cell)
      }
      if (bucket.tokens || bucket.costUsd || bucket.cacheSavingsUsd) {
        cell.byProvider[slice.provider] = {
          tokens: bucket.tokens,
          costUsd: bucket.costUsd,
          cacheSavingsUsd: bucket.cacheSavingsUsd
        }
      }
      cell.totalTokens += bucket.tokens
      cell.totalCostUsd += bucket.costUsd
    }
  }

  const series = [...seriesMap.values()].sort((a, b) =>
    input.range === '24h'
      ? a.bucketStartMs - b.bucketStartMs
      : a.bucketKey.localeCompare(b.bucketKey)
  )
  models.sort(
    (a, b) =>
      b.totalProcessedTokens - a.totalProcessedTokens ||
      a.provider.localeCompare(b.provider) ||
      a.model.localeCompare(b.model)
  )

  return {
    response: {
      schemaVersion: 1,
      generatedAtMs: generatedAtMs || input.fallbackNowMs,
      range: input.range,
      scope: input.scope,
      granularity: input.range === '24h' ? 'hour' : 'day',
      totalSessionCount: providers.reduce((count, item) => count + item.sessionCount, 0),
      totals: {
        uncachedInputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        outputTokens,
        reasoningTokens,
        totalProcessedTokens:
          uncachedInputTokens + cacheReadTokens + cacheWriteTokens + outputTokens,
        costUsd,
        cacheSavingsUsd,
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
    },
    matchedCount: matching.length,
    excludedByBoundaryCount,
    oldestVerifiedAtMs: Number.isFinite(oldestVerifiedAtMs) ? oldestVerifiedAtMs : 0,
    oldestObservedAtMs: Number.isFinite(oldestObservedAtMs) ? oldestObservedAtMs : 0,
    staleWindow,
    hasIncompleteSlice,
    combinedCacheReadWrite
  }
}
