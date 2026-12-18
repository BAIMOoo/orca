import { USAGE_DASHBOARD_PROVIDERS } from './constants'
import type { UsageDashboardReportBlock } from './sync-types'
import type {
  UsageDashboardProviderId,
  UsageDashboardQueryResponse,
  UsageDashboardRange,
  UsageDashboardScope
} from './types'

export function projectReportBlocksToQueryResponse(
  blocks: readonly UsageDashboardReportBlock[],
  {
    range,
    scope,
    providerFilter = 'all',
    nowMs,
    asOfMs
  }: {
    range: UsageDashboardRange
    scope: UsageDashboardScope
    providerFilter?: UsageDashboardProviderId | 'all'
    nowMs: number
    asOfMs: number
  }
): UsageDashboardQueryResponse {
  const scoped = USAGE_DASHBOARD_PROVIDERS.flatMap((provider) => {
    if (providerFilter !== 'all' && provider !== providerFilter) {
      return []
    }
    return blocks.filter((block) => block.scope === scope && block.provider === provider)
  })
  const totals = {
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
  const diagnostics = {
    zstFilesScanned: 0,
    zstFilesSkipped: 0,
    corruptFilesSkipped: 0,
    scanDurationMs: 0
  }
  const providers: UsageDashboardQueryResponse['providers'] = []
  const models: UsageDashboardQueryResponse['models'] = []
  const series: UsageDashboardQueryResponse['series'] = []
  for (const block of scoped) {
    const { providerSummary, models: rows } = block.windows[range]
    if (providerSummary.sessionCount > 0) {
      providers.push(providerSummary)
    }
    models.push(...rows)
    totals.uncachedInputTokens += providerSummary.uncachedInputTokens
    totals.cacheReadTokens += providerSummary.cacheReadTokens
    totals.cacheWriteTokens += providerSummary.cacheWriteTokens
    totals.outputTokens += providerSummary.outputTokens
    totals.reasoningTokens += providerSummary.reasoningTokens
    totals.totalProcessedTokens += providerSummary.totalProcessedTokens
    totals.costUsd += providerSummary.costUsd
    totals.cacheSavingsUsd += providerSummary.cacheSavingsUsd
    totals.hasUnpricedModels ||= providerSummary.hasUnpricedModels
    diagnostics.zstFilesScanned += block.diagnostics.zstFilesScanned
    diagnostics.zstFilesSkipped += block.diagnostics.zstFilesSkipped
    diagnostics.corruptFilesSkipped += block.diagnostics.corruptFilesSkipped
    diagnostics.scanDurationMs += block.diagnostics.scanDurationMs
    const buckets =
      range === '24h'
        ? block.hours24
        : range === '7d'
          ? (block.days7 ?? block.days90.slice(-7))
          : range === '30d'
            ? (block.days30 ?? block.days90.slice(-30))
            : block.days90
    for (const [
      index,
      { bucketStartMs, bucketKey, tokens, costUsd, cacheSavingsUsd }
    ] of buckets.entries()) {
      const cell = (series[index] ??= {
        bucketStartMs,
        bucketKey,
        byProvider: {},
        totalTokens: 0,
        totalCostUsd: 0
      })
      if (cell.bucketStartMs !== bucketStartMs || cell.bucketKey !== bucketKey) {
        throw new Error('Report blocks have different calendar boundaries')
      }
      if (tokens || costUsd || cacheSavingsUsd) {
        cell.byProvider[block.provider] = { tokens, costUsd, cacheSavingsUsd }
      }
      cell.totalTokens += tokens
      cell.totalCostUsd += costUsd
    }
  }
  if (new Set(scoped.map((block) => block.provider)).size !== scoped.length) {
    throw new Error('Duplicate report block')
  }
  models.sort(
    (a, b) =>
      b.totalProcessedTokens - a.totalProcessedTokens ||
      a.provider.localeCompare(b.provider) ||
      a.model.localeCompare(b.model)
  )
  return {
    schemaVersion: 1,
    generatedAtMs: asOfMs ?? nowMs,
    range,
    scope,
    granularity: range === '24h' ? 'hour' : 'day',
    totalSessionCount: providers.reduce((count, provider) => count + provider.sessionCount, 0),
    totals,
    providers,
    series,
    models,
    diagnostics
  }
}
