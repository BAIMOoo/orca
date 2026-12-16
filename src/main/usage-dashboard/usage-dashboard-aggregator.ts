import { USAGE_DASHBOARD_PROVIDERS } from '../../shared/usage-dashboard/protocol'
import type {
  NormalizedTokenBreakdown,
  UsageDashboardProviderId,
  UsageDashboardQueryRequest,
  UsageDashboardQueryResponse
} from '../../shared/usage-dashboard/types'
import type { UsageEvent } from './usage-dashboard-event'
import { findUsageBucket, usageDashboardBuckets } from './usage-dashboard-buckets'
import { priceUsageEvent } from './usage-dashboard-event-pricing'

export type DashboardEvent = UsageEvent & { provider: UsageDashboardProviderId }

function initializeSummary() {
  return {
    uncachedInputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    totalProcessedTokens: 0,
    costUsd: 0,
    cacheSavingsUsd: 0,
    hasUnpricedModels: false
  }
}

type Summary = ReturnType<typeof initializeSummary>
type ModelStats = {
  provider: UsageDashboardProviderId
  model: string
  summary: Summary
  rawModels: Set<string>
  sessions: Set<string>
}

function addUsage(
  summary: Summary,
  tokens: NormalizedTokenBreakdown,
  price: ReturnType<typeof priceUsageEvent>
) {
  summary.uncachedInputTokens += tokens.uncachedInputTokens
  summary.cacheReadTokens += tokens.cacheReadTokens
  summary.cacheWriteTokens += tokens.cacheWriteTokens
  summary.outputTokens += tokens.outputTokens
  summary.reasoningTokens += tokens.reasoningTokens
  summary.totalProcessedTokens += tokens.totalProcessedTokens
  summary.costUsd += price.costUsd
  summary.cacheSavingsUsd += price.cacheSavingsUsd
  summary.hasUnpricedModels ||= price.unpriced
}

export function aggregateUsageDashboard(
  events: Iterable<DashboardEvent>,
  request: UsageDashboardQueryRequest,
  nowMs: number,
  diagnostics: UsageDashboardQueryResponse['diagnostics']
): UsageDashboardQueryResponse {
  const series = usageDashboardBuckets(request.range, nowMs)
  const models = new Map<string, ModelStats>()
  const totals = initializeSummary()
  const providerStats = new Map(
    USAGE_DASHBOARD_PROVIDERS.map((provider) => [
      provider,
      { summary: initializeSummary(), sessions: new Set<string>() }
    ])
  )
  for (const event of events) {
    if (
      event.timestampMs < series[0].bucketStartMs ||
      event.timestampMs > nowMs ||
      (request.provider && request.provider !== 'all' && request.provider !== event.provider)
    ) {
      continue
    }
    const tokens = {
      uncachedInputTokens: event.uncachedInputTokens,
      cacheReadTokens: event.cacheReadTokens,
      cacheWriteTokens: event.cacheWriteTokens,
      outputTokens: event.outputTokens,
      reasoningTokens: event.reasoningTokens,
      totalProcessedTokens:
        event.uncachedInputTokens +
        event.cacheReadTokens +
        event.cacheWriteTokens +
        event.outputTokens
    }
    const price = priceUsageEvent(event, tokens)
    const provider = providerStats.get(event.provider)!
    addUsage(totals, tokens, price)
    addUsage(provider.summary, tokens, price)
    provider.sessions.add(event.sessionId)
    const modelKey = `${event.provider}:${price.model}`
    let model = models.get(modelKey)
    if (!model) {
      model = {
        provider: event.provider,
        model: price.model,
        summary: initializeSummary(),
        rawModels: new Set(),
        sessions: new Set()
      }
      models.set(modelKey, model)
    }
    model.sessions.add(event.sessionId)
    if (event.rawModel) {
      model.rawModels.add(event.rawModel)
    }
    addUsage(model.summary, tokens, price)
    const bucket = findUsageBucket(series, event.timestampMs)
    const cell = (bucket.byProvider[event.provider] ??= {
      tokens: 0,
      costUsd: 0,
      cacheSavingsUsd: 0
    })
    cell.tokens += tokens.totalProcessedTokens
    cell.costUsd += price.costUsd
    cell.cacheSavingsUsd += price.cacheSavingsUsd
    bucket.totalTokens += tokens.totalProcessedTokens
    bucket.totalCostUsd += price.costUsd
  }
  const providers = Array.from(providerStats, ([provider, stats]) => ({
    provider,
    ...stats.summary,
    sessionCount: stats.sessions.size
  })).filter((provider) => provider.sessionCount > 0)
  return {
    schemaVersion: 1,
    generatedAtMs: Date.now(),
    range: request.range,
    scope: request.scope,
    granularity: request.range === '24h' ? 'hour' : 'day',
    totalSessionCount: providers.reduce((count, provider) => count + provider.sessionCount, 0),
    totals,
    providers,
    series,
    models: Array.from(models.values(), (model) => {
      const { hasUnpricedModels, ...summary } = model.summary
      return {
        ...summary,
        provider: model.provider,
        model: model.model,
        rawModels: [...model.rawModels].sort(),
        sessionCount: model.sessions.size,
        unpriced: hasUnpricedModels
      }
    }).sort(
      (a, b) =>
        b.totalProcessedTokens - a.totalProcessedTokens ||
        a.provider.localeCompare(b.provider) ||
        a.model.localeCompare(b.model)
    ),
    diagnostics
  }
}
