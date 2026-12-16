export type UsageDashboardRange = '24h' | '7d' | '30d' | '90d'
export type UsageDashboardScope = 'orca' | 'all'
export type UsageDashboardMode = 'cost' | 'tokens' | 'limits'
export type UsageDashboardProviderId = 'antigravity' | 'codex' | 'claude' | 'opencode' | 'muse'

export type UsageDashboardQueryRequest = {
  range: UsageDashboardRange
  scope: UsageDashboardScope
  provider?: UsageDashboardProviderId | 'all'
  forceRefresh?: boolean
  nowMs?: number
}

export type NormalizedTokenBreakdown = {
  uncachedInputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  /** Includes reasoning tokens. */
  outputTokens: number
  reasoningTokens: number
  totalProcessedTokens: number
}

type UsageDashboardCost = {
  costUsd: number
  cacheSavingsUsd: number
}

export type UsageDashboardProviderSummary = NormalizedTokenBreakdown &
  UsageDashboardCost & {
    provider: UsageDashboardProviderId
    sessionCount: number
    hasUnpricedModels: boolean
  }

export type UsageDashboardSeriesBucket = {
  /** Host-local YYYY-MM-DDTHH or YYYY-MM-DD. */
  bucketKey: string
  bucketStartMs: number
  byProvider: Partial<Record<UsageDashboardProviderId, UsageDashboardCost & { tokens: number }>>
  totalTokens: number
  totalCostUsd: number
}

export type UsageDashboardModelRow = NormalizedTokenBreakdown &
  UsageDashboardCost & {
    provider: UsageDashboardProviderId
    model: string
    rawModels: string[]
    sessionCount: number
    unpriced: boolean
  }

export type UsageDashboardQueryResponse = {
  schemaVersion: 1
  generatedAtMs: number
  range: UsageDashboardRange
  scope: UsageDashboardScope
  granularity: 'hour' | 'day'
  totalSessionCount: number
  totals: NormalizedTokenBreakdown & UsageDashboardCost & { hasUnpricedModels: boolean }
  providers: UsageDashboardProviderSummary[]
  series: UsageDashboardSeriesBucket[]
  models: UsageDashboardModelRow[]
  diagnostics: {
    zstFilesScanned: number
    zstFilesSkipped: number
    corruptFilesSkipped: number
    scanDurationMs: number
  }
}
