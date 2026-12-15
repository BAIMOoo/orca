import {
  USAGE_DASHBOARD_PROVIDER_ORDER,
  type UsageDashboardModelRow,
  type UsageDashboardProviderId,
  type UsageDashboardProviderSummary,
  type UsageDashboardQueryRequest,
  type UsageDashboardQueryResponse,
  type UsageDashboardSeriesBucket
} from './usage-dashboard-contract'
import {
  HOUR_MS,
  alignToHourPhaseMs,
  alignToLocalHourMs,
  buildEmptyHourlyBucketsAnchored,
  buildEmptySeriesBuckets,
  formatLocalHourKey,
  hasFilteredBucketActivity,
  parseCalendarDayStartMs,
  rangeDayCount
} from './usage-dashboard-buckets'

function accumulateBucketProviders(
  target: UsageDashboardSeriesBucket,
  source: UsageDashboardSeriesBucket,
  filterProvider: UsageDashboardProviderId | null
): { addedTokens: number; addedCost: number } {
  let addedTokens = 0
  let addedCost = 0
  for (const pid of USAGE_DASHBOARD_PROVIDER_ORDER) {
    const entry = source.byProvider[pid]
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
    addedTokens += entry.tokens
    addedCost += entry.costUsd
  }
  return { addedTokens, addedCost }
}

function emptyBucket(bucketKey: string, bucketStartMs: number): UsageDashboardSeriesBucket {
  return { bucketKey, bucketStartMs, byProvider: {}, totalTokens: 0, totalCostUsd: 0 }
}

function mergeHourlySeries(
  responses: readonly UsageDashboardQueryResponse[],
  nowMs: number,
  filterProvider: UsageDashboardProviderId | null
): UsageDashboardSeriesBucket[] {
  const bucketMap = new Map<number, UsageDashboardSeriesBucket>()
  if (responses.length === 1) {
    const single = responses[0]
    if (single.series.length < 24) {
      const sampleStart = single.series.find((b) => Number.isFinite(b.bucketStartMs))?.bucketStartMs
      const anchor =
        sampleStart !== undefined
          ? alignToHourPhaseMs(nowMs, sampleStart)
          : alignToLocalHourMs(nowMs)
      for (const seed of buildEmptyHourlyBucketsAnchored(anchor)) {
        bucketMap.set(seed.bucketStartMs, seed)
      }
    }
    for (const bucket of single.series) {
      if (!Number.isFinite(bucket.bucketStartMs)) {
        continue
      }
      let target = bucketMap.get(bucket.bucketStartMs)
      if (!target) {
        target = emptyBucket(bucket.bucketKey, bucket.bucketStartMs)
        bucketMap.set(bucket.bucketStartMs, target)
      } else {
        target.bucketKey = bucket.bucketKey
      }
      accumulateBucketProviders(target, bucket, filterProvider)
    }
    return [...bucketMap.values()].sort((a, b) => a.bucketStartMs - b.bucketStartMs)
  }

  const phases = new Set<number>()
  for (const response of responses) {
    for (const bucket of response.series) {
      if (Number.isFinite(bucket.bucketStartMs)) {
        phases.add(((bucket.bucketStartMs % HOUR_MS) + HOUR_MS) % HOUR_MS)
      }
    }
  }
  const hostAnchors = [...phases].map((phase) => alignToHourPhaseMs(nowMs, phase))
  const seedAnchors = hostAnchors.length > 0 ? hostAnchors : [alignToLocalHourMs(nowMs)]
  for (const seed of seedAnchors.flatMap((anchor) => buildEmptyHourlyBucketsAnchored(anchor))) {
    bucketMap.set(seed.bucketStartMs, seed)
  }
  for (const response of responses) {
    for (const bucket of response.series) {
      if (!Number.isFinite(bucket.bucketStartMs)) {
        continue
      }
      let target = bucketMap.get(bucket.bucketStartMs)
      if (!target) {
        if (
          hasFilteredBucketActivity(bucket, null) &&
          !hasFilteredBucketActivity(bucket, filterProvider)
        ) {
          continue
        }
        target = emptyBucket(
          formatLocalHourKey(new Date(bucket.bucketStartMs)),
          bucket.bucketStartMs
        )
        bucketMap.set(bucket.bucketStartMs, target)
      }
      accumulateBucketProviders(target, bucket, filterProvider)
    }
  }
  return [...bucketMap.values()].sort((a, b) => a.bucketStartMs - b.bucketStartMs)
}

function mergeDailySeries(
  responses: readonly UsageDashboardQueryResponse[],
  range: Exclude<UsageDashboardQueryRequest['range'], '24h'>,
  nowMs: number,
  filterProvider: UsageDashboardProviderId | null
): UsageDashboardSeriesBucket[] {
  const bucketMap = new Map<string, UsageDashboardSeriesBucket>()
  const minFullWindow = rangeDayCount(range)
  const preserveSingleHostWindow =
    responses.length === 1 && responses[0].series.length >= minFullWindow

  if (!preserveSingleHostWindow) {
    for (const seed of buildEmptySeriesBuckets(range, nowMs)) {
      bucketMap.set(seed.bucketKey, seed)
    }
  }

  for (const response of responses) {
    for (const bucket of response.series) {
      let target = bucketMap.get(bucket.bucketKey)
      if (!target) {
        if (!preserveSingleHostWindow && !hasFilteredBucketActivity(bucket, filterProvider)) {
          continue
        }
        const parsedStart = parseCalendarDayStartMs(bucket.bucketKey)
        target = {
          bucketKey: bucket.bucketKey,
          bucketStartMs: Number.isFinite(bucket.bucketStartMs)
            ? bucket.bucketStartMs
            : (parsedStart ?? nowMs),
          byProvider: {},
          totalTokens: 0,
          totalCostUsd: 0
        }
        bucketMap.set(bucket.bucketKey, target)
      }
      accumulateBucketProviders(target, bucket, filterProvider)
    }
  }

  return [...bucketMap.values()].sort((a, b) => a.bucketKey.localeCompare(b.bucketKey))
}

function resolveAnchorNowMs(
  responses: readonly UsageDashboardQueryResponse[],
  request: UsageDashboardQueryRequest
): number {
  if (request.nowMs !== undefined) {
    return request.nowMs
  }
  if (request.range === '24h') {
    let maxBucketStart = -Infinity
    for (const response of responses) {
      for (const bucket of response.series) {
        if (Number.isFinite(bucket.bucketStartMs) && bucket.bucketStartMs > maxBucketStart) {
          maxBucketStart = bucket.bucketStartMs
        }
      }
    }
    if (Number.isFinite(maxBucketStart)) {
      return maxBucketStart
    }
  }
  let maxGenerated = -Infinity
  for (const response of responses) {
    if (Number.isFinite(response.generatedAtMs) && response.generatedAtMs > maxGenerated) {
      maxGenerated = response.generatedAtMs
    }
  }
  return Number.isFinite(maxGenerated) ? maxGenerated : Date.now()
}

export function mergeUsageDashboardResponses(
  responses: readonly UsageDashboardQueryResponse[],
  request: UsageDashboardQueryRequest
): UsageDashboardQueryResponse {
  const nowMs = resolveAnchorNowMs(responses, request)
  const filterProvider = request.provider && request.provider !== 'all' ? request.provider : null

  const providerMap = new Map<UsageDashboardProviderId, UsageDashboardProviderSummary>()
  const modelMap = new Map<string, UsageDashboardModelRow>()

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

  const series =
    request.range === '24h'
      ? mergeHourlySeries(responses, nowMs, filterProvider)
      : mergeDailySeries(responses, request.range, nowMs, filterProvider)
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
