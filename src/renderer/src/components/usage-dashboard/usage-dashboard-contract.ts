// Wave 2A switches this module to re-export from `@shared/usage-dashboard`.

export type UsageDashboardRange = '24h' | '7d' | '30d' | '90d'
export type UsageDashboardScope = 'orca' | 'all'
export type UsageDashboardMode = 'cost' | 'tokens' | 'limits'
export type UsageDashboardProviderId = 'antigravity' | 'codex' | 'claude' | 'opencode' | 'muse'

export const USAGE_DASHBOARD_PROVIDER_ORDER: readonly UsageDashboardProviderId[] = [
  'antigravity',
  'codex',
  'claude',
  'opencode',
  'muse'
]

export const USAGE_DASHBOARD_RUNTIME_CAPABILITY = 'usage.dashboard.v1' as const
export const USAGE_DASHBOARD_RPC_METHOD = 'usageDashboard.query' as const
export const USAGE_DASHBOARD_IPC_CHANNEL = 'usage-dashboard:query' as const

export type UsageDashboardQueryRequest = {
  range: UsageDashboardRange
  scope: UsageDashboardScope
  provider?: UsageDashboardProviderId | 'all'
  forceRefresh?: boolean
  nowMs?: number
}

export type NormalizedTokenBreakdown = {
  /** Uncached fresh input tokens (never includes cacheRead or cacheWrite). */
  uncachedInputTokens: number
  /** Cache read tokens (cache_read / cached_input). */
  cacheReadTokens: number
  /** Cache creation/write tokens (e.g. Claude cache_creation; 0 when absent). */
  cacheWriteTokens: number
  /** Output tokens (includes reasoning subset; never double-counted). */
  outputTokens: number
  /** Reasoning subset for informational display (already inside outputTokens). */
  reasoningTokens: number
  /** uncachedInputTokens + cacheReadTokens + cacheWriteTokens + outputTokens */
  totalProcessedTokens: number
}

export type UsageDashboardProviderSummary = NormalizedTokenBreakdown & {
  provider: UsageDashboardProviderId
  sessionCount: number
  costUsd: number
  cacheSavingsUsd: number
  hasUnpricedModels: boolean
}

export type UsageDashboardSeriesBucket = {
  /** 24h: 'YYYY-MM-DDTHH' (24 local hour buckets); 7d/30d/90d: 'YYYY-MM-DD' (7/30/90 local day buckets). */
  bucketKey: string
  bucketStartMs: number
  byProvider: Partial<
    Record<
      UsageDashboardProviderId,
      {
        tokens: number
        costUsd: number
        cacheSavingsUsd: number
      }
    >
  >
  totalTokens: number
  totalCostUsd: number
}

export type UsageDashboardModelRow = NormalizedTokenBreakdown & {
  provider: UsageDashboardProviderId
  /** Normalized display model family name, e.g. 'gemini-4-neon'. */
  model: string
  /** Deduplicated sorted raw model IDs merged into this family row. */
  rawModels: string[]
  sessionCount: number
  costUsd: number
  cacheSavingsUsd: number
  unpriced: boolean
}

export type UsageDashboardQueryResponse = {
  schemaVersion: 1
  generatedAtMs: number
  range: UsageDashboardRange
  scope: UsageDashboardScope
  granularity: 'hour' | 'day'
  totalSessionCount: number
  totals: NormalizedTokenBreakdown & {
    costUsd: number
    cacheSavingsUsd: number
    hasUnpricedModels: boolean
  }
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
