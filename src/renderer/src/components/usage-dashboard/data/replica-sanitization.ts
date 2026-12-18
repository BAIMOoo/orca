import {
  isPathSafeUsageModelId,
  validLegacyWindow,
  validWindow
} from '../../../../../shared/usage-dashboard/sync-block-schema'
import type { UsageDashboardReplica } from '../../../../../shared/usage-dashboard/replica-types'
import type {
  UsageDashboardBlockBucket,
  UsageDashboardBlockWindow
} from '../../../../../shared/usage-dashboard/sync-types'
import type {
  UsageDashboardModelRow,
  UsageDashboardProviderId,
  UsageDashboardProviderSummary,
  UsageDashboardQueryResponse,
  UsageDashboardRange,
  UsageDashboardSeriesBucket
} from '../usage-dashboard-contract'
import { buildEmptySeriesBuckets, HOUR_MS } from '../usage-dashboard-buckets'

const MODEL_ID_RE = /^[a-z0-9][a-z0-9._:/-]*(?:@\d{8})?(?:\[1m\])?(?: \([a-z]+\))?$/i
const BUCKET_KEY_RE = /^\d{4,6}-\d{2}-\d{2}(?:T\d{2})?$/
const RANGE_BUCKET_COUNTS: Record<UsageDashboardRange, number> = {
  '24h': 24,
  '7d': 7,
  '30d': 30,
  '90d': 90
}

function toNonNegativeInt(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0
}

function toMoney(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.min(value, Number.MAX_SAFE_INTEGER) : 0
}

export function isValidUsageModelId(value: string): boolean {
  return (
    value.length >= 1 &&
    value.length <= 160 &&
    MODEL_ID_RE.test(value) &&
    isPathSafeUsageModelId(value)
  )
}

export function sanitizeReplicaModelId(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed || /^unknown\s+model$/i.test(trimmed)) {
    return 'unknown'
  }
  return isValidUsageModelId(trimmed) ? trimmed : 'unknown'
}

export function sanitizeReplicaRawModels(
  rawModels: readonly string[],
  normalizedModel: string
): string[] {
  if (normalizedModel === 'unknown') {
    return []
  }
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of rawModels) {
    const trimmed = item.trim()
    if (!trimmed || /^unknown\s+model$/i.test(trimmed) || !isValidUsageModelId(trimmed)) {
      continue
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed)
      out.push(trimmed)
      if (out.length >= 512) {
        break
      }
    }
  }
  return out.sort()
}

export function sanitizeModelRowsForReplica(
  rows: readonly UsageDashboardModelRow[],
  provider: UsageDashboardProviderId
): UsageDashboardModelRow[] {
  const merged = new Map<string, UsageDashboardModelRow>()
  for (const row of rows) {
    if (row.provider !== provider) {
      continue
    }
    const model = sanitizeReplicaModelId(row.model)
    const rawModels = sanitizeReplicaRawModels(row.rawModels, model)
    const uncachedInputTokens = toNonNegativeInt(row.uncachedInputTokens)
    const cacheReadTokens = toNonNegativeInt(row.cacheReadTokens)
    const cacheWriteTokens = toNonNegativeInt(row.cacheWriteTokens)
    const outputTokens = toNonNegativeInt(row.outputTokens)
    const reasoningTokens = Math.min(toNonNegativeInt(row.reasoningTokens), outputTokens)
    const totalProcessedTokens =
      uncachedInputTokens + cacheReadTokens + cacheWriteTokens + outputTokens
    const sessionCount = toNonNegativeInt(row.sessionCount)
    const costUsd = toMoney(row.costUsd)
    const cacheSavingsUsd = toMoney(row.cacheSavingsUsd)
    const existing = merged.get(model)
    if (!existing) {
      merged.set(model, {
        provider,
        model,
        rawModels,
        uncachedInputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        outputTokens,
        reasoningTokens,
        totalProcessedTokens,
        sessionCount,
        costUsd,
        cacheSavingsUsd,
        unpriced: Boolean(row.unpriced)
      })
    } else {
      existing.uncachedInputTokens += uncachedInputTokens
      existing.cacheReadTokens += cacheReadTokens
      existing.cacheWriteTokens += cacheWriteTokens
      existing.outputTokens += outputTokens
      existing.reasoningTokens = Math.min(
        existing.reasoningTokens + reasoningTokens,
        existing.outputTokens
      )
      existing.totalProcessedTokens =
        existing.uncachedInputTokens +
        existing.cacheReadTokens +
        existing.cacheWriteTokens +
        existing.outputTokens
      existing.sessionCount += sessionCount
      existing.costUsd += costUsd
      existing.cacheSavingsUsd += cacheSavingsUsd
      existing.unpriced = existing.unpriced && Boolean(row.unpriced)
      if (model !== 'unknown') {
        existing.rawModels = [...new Set([...existing.rawModels, ...rawModels])]
          .sort()
          .slice(0, 512)
      }
    }
  }
  return [...merged.values()].slice(0, 2048)
}

function buildNormalizedBuckets(
  series: readonly UsageDashboardSeriesBucket[],
  range: UsageDashboardRange,
  provider: UsageDashboardProviderId,
  asOfMs: number
): UsageDashboardBlockBucket[] | null {
  const expected = RANGE_BUCKET_COUNTS[range]
  const hourly = range === '24h'
  const source = series.length === expected ? series : buildEmptySeriesBuckets(range, asOfMs)
  const lookup = new Map<string, UsageDashboardSeriesBucket>()
  for (const item of series) {
    lookup.set(item.bucketKey, item)
  }
  const buckets: UsageDashboardBlockBucket[] = []
  for (const item of source) {
    const key = hourly ? item.bucketKey.slice(0, 13) : item.bucketKey.slice(0, 10)
    if (!BUCKET_KEY_RE.test(key) || (hourly ? !key.includes('T') : key.includes('T'))) {
      return null
    }
    const matched = lookup.get(item.bucketKey) ?? item
    const entry = matched.byProvider[provider]
    buckets.push({
      bucketStartMs: Math.trunc(item.bucketStartMs),
      bucketKey: key,
      tokens: toNonNegativeInt(entry?.tokens ?? 0),
      costUsd: toMoney(entry?.costUsd ?? 0),
      cacheSavingsUsd: toMoney(entry?.cacheSavingsUsd ?? 0)
    })
  }
  buckets.sort((a, b) => a.bucketStartMs - b.bucketStartMs)
  return buckets.length === expected ? buckets : null
}

function buildSummaryForReplica(
  raw: UsageDashboardProviderSummary | undefined,
  provider: UsageDashboardProviderId,
  models: readonly UsageDashboardModelRow[]
): UsageDashboardProviderSummary {
  const uncachedInputTokens = toNonNegativeInt(raw?.uncachedInputTokens ?? 0)
  const cacheReadTokens = toNonNegativeInt(raw?.cacheReadTokens ?? 0)
  const cacheWriteTokens = toNonNegativeInt(raw?.cacheWriteTokens ?? 0)
  const outputTokens = toNonNegativeInt(raw?.outputTokens ?? 0)
  const reasoningTokens = Math.min(toNonNegativeInt(raw?.reasoningTokens ?? 0), outputTokens)
  return {
    provider,
    uncachedInputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    outputTokens,
    reasoningTokens,
    totalProcessedTokens: uncachedInputTokens + cacheReadTokens + cacheWriteTokens + outputTokens,
    costUsd: toMoney(raw?.costUsd ?? 0),
    cacheSavingsUsd: toMoney(raw?.cacheSavingsUsd ?? 0),
    sessionCount: toNonNegativeInt(raw?.sessionCount ?? 0),
    hasUnpricedModels: models.some((row) => row.unpriced)
  }
}

export function buildPersistableSliceReplicas(input: {
  readonly kind: 'v1' | 'legacy'
  readonly response: UsageDashboardQueryResponse
  readonly coveredProviders: readonly UsageDashboardProviderId[]
  readonly observedAtMs: number
  readonly verifiedAtMs: number
}): Extract<UsageDashboardReplica, { kind: 'v1' | 'legacy' }>[] {
  const { kind, response, coveredProviders, observedAtMs, verifiedAtMs } = input
  const hourly = response.range === '24h'
  const results: Extract<UsageDashboardReplica, { kind: 'v1' | 'legacy' }>[] = []

  for (const provider of coveredProviders) {
    const models = sanitizeModelRowsForReplica(response.models, provider)
    const rawSummary = response.providers.find((entry) => entry.provider === provider)
    const providerSummary = buildSummaryForReplica(rawSummary, provider, models)
    const buckets = buildNormalizedBuckets(
      response.series,
      response.range,
      provider,
      response.generatedAtMs
    )
    if (!buckets || buckets.length === 0) {
      continue
    }
    const startMs = buckets[0].bucketStartMs
    const lastStartMs = buckets.at(-1)!.bucketStartMs
    const naturalEndMs = lastStartMs + (hourly ? HOUR_MS : 86_400_000)
    const rawAsOf = Math.trunc(response.generatedAtMs)
    const asOfMs = Math.max(startMs, Math.min(rawAsOf, naturalEndMs - 1))
    const endMs = Math.max(naturalEndMs, asOfMs + 1)
    const window: UsageDashboardBlockWindow = { startMs, endMs, providerSummary, models }
    const check = kind === 'legacy' ? validLegacyWindow : validWindow
    if (!check(window, buckets, provider, hourly)) {
      continue
    }
    results.push({
      kind,
      scope: response.scope,
      provider,
      range: response.range,
      window,
      buckets,
      coverage: 'complete',
      asOfMs,
      observedAtMs: Math.trunc(observedAtMs),
      verifiedAtMs: Math.trunc(verifiedAtMs)
    })
  }
  return results
}
