import {
  USAGE_DASHBOARD_PROVIDER_ORDER,
  type UsageDashboardModelRow,
  type UsageDashboardProviderId,
  type UsageDashboardProviderSummary,
  type UsageDashboardQueryRequest,
  type UsageDashboardQueryResponse,
  type UsageDashboardSeriesBucket
} from './usage-dashboard-contract'
import { buildEmptySeriesBuckets } from './usage-dashboard-buckets'

export function mergeUsageDashboardResponses(
  responses: readonly UsageDashboardQueryResponse[],
  request: UsageDashboardQueryRequest
): UsageDashboardQueryResponse {
  const nowMs = request.nowMs ?? Date.now()
  const filterProvider = request.provider && request.provider !== 'all' ? request.provider : null

  const providerMap = new Map<UsageDashboardProviderId, UsageDashboardProviderSummary>()
  const modelMap = new Map<string, UsageDashboardModelRow>()
  const bucketMap = new Map<string, UsageDashboardSeriesBucket>()

  for (const seed of buildEmptySeriesBuckets(request.range, nowMs)) {
    bucketMap.set(seed.bucketKey, seed)
  }

  let totalSessionCount = 0
  let zstFilesScanned = 0
  let zstFilesSkipped = 0
  let corruptFilesSkipped = 0
  let scanDurationMs = 0

  for (const response of responses) {
    zstFilesScanned += response.diagnostics.zstFilesScanned
    zstFilesSkipped += response.diagnostics.zstFilesSkipped
    corruptFilesSkipped += response.diagnostics.corruptFilesSkipped
    scanDurationMs = Math.max(scanDurationMs, response.diagnostics.scanDurationMs)

    for (const p of response.providers) {
      if (filterProvider && p.provider !== filterProvider) {
        continue
      }
      totalSessionCount += p.sessionCount
      const existing = providerMap.get(p.provider)
      if (!existing) {
        providerMap.set(p.provider, { ...p })
      } else {
        existing.sessionCount += p.sessionCount
        existing.uncachedInputTokens += p.uncachedInputTokens
        existing.cacheReadTokens += p.cacheReadTokens
        existing.cacheWriteTokens += p.cacheWriteTokens
        existing.outputTokens += p.outputTokens
        existing.reasoningTokens += p.reasoningTokens
        existing.totalProcessedTokens += p.totalProcessedTokens
        existing.costUsd += p.costUsd
        existing.cacheSavingsUsd += p.cacheSavingsUsd
        existing.hasUnpricedModels = existing.hasUnpricedModels || p.hasUnpricedModels
      }
    }

    for (const bucket of response.series) {
      let target = bucketMap.get(bucket.bucketKey)
      if (!target) {
        target = {
          bucketKey: bucket.bucketKey,
          bucketStartMs: bucket.bucketStartMs,
          byProvider: {},
          totalTokens: 0,
          totalCostUsd: 0
        }
        bucketMap.set(bucket.bucketKey, target)
      }
      for (const pid of USAGE_DASHBOARD_PROVIDER_ORDER) {
        const entry = bucket.byProvider[pid]
        if (!entry || (filterProvider && pid !== filterProvider)) {
          continue
        }
        const prev = target.byProvider[pid] ?? { tokens: 0, costUsd: 0, cacheSavingsUsd: 0 }
        prev.tokens += entry.tokens
        prev.costUsd += entry.costUsd
        prev.cacheSavingsUsd += entry.cacheSavingsUsd
        target.byProvider[pid] = prev
        target.totalTokens += entry.tokens
        target.totalCostUsd += entry.costUsd
      }
    }

    for (const model of response.models) {
      if (filterProvider && model.provider !== filterProvider) {
        continue
      }
      const key = `${model.provider}::${model.model}`
      const existing = modelMap.get(key)
      if (!existing) {
        modelMap.set(key, { ...model, rawModels: [...model.rawModels].sort() })
      } else {
        existing.uncachedInputTokens += model.uncachedInputTokens
        existing.cacheReadTokens += model.cacheReadTokens
        existing.cacheWriteTokens += model.cacheWriteTokens
        existing.outputTokens += model.outputTokens
        existing.reasoningTokens += model.reasoningTokens
        existing.totalProcessedTokens += model.totalProcessedTokens
        existing.sessionCount += model.sessionCount
        existing.costUsd += model.costUsd
        existing.cacheSavingsUsd += model.cacheSavingsUsd
        existing.unpriced = existing.unpriced && model.unpriced
        existing.rawModels = [...new Set([...existing.rawModels, ...model.rawModels])].sort()
      }
    }
  }

  const providers = [...providerMap.values()]
  let uncachedInputTokens = 0
  let cacheReadTokens = 0
  let cacheWriteTokens = 0
  let outputTokens = 0
  let reasoningTokens = 0
  let costUsd = 0
  let cacheSavingsUsd = 0
  let hasUnpricedModels = false

  for (const p of providers) {
    uncachedInputTokens += p.uncachedInputTokens
    cacheReadTokens += p.cacheReadTokens
    cacheWriteTokens += p.cacheWriteTokens
    outputTokens += p.outputTokens
    reasoningTokens += p.reasoningTokens
    costUsd += p.costUsd
    cacheSavingsUsd += p.cacheSavingsUsd
    hasUnpricedModels = hasUnpricedModels || p.hasUnpricedModels
  }

  const series = [...bucketMap.values()].sort((a, b) => a.bucketStartMs - b.bucketStartMs)
  const models = [...modelMap.values()]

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
      cacheSavingsUsd,
      hasUnpricedModels
    },
    providers,
    series,
    models,
    diagnostics: {
      zstFilesScanned,
      zstFilesSkipped,
      corruptFilesSkipped,
      scanDurationMs
    }
  }
}
