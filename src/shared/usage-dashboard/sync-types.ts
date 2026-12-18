import type {
  UsageDashboardModelRow,
  UsageDashboardProviderId,
  UsageDashboardProviderSummary,
  UsageDashboardQueryResponse,
  UsageDashboardRange,
  UsageDashboardScope
} from './types'

export type UsageDashboardCoverage = 'complete' | 'partial' | 'building' | 'unavailable'
export type UsageDashboardBlockStatus = 'ready' | 'stale' | 'building' | 'unavailable' | 'partial'

export type UsageDashboardBlockKey = {
  scope: UsageDashboardScope
  provider: UsageDashboardProviderId
}

export type UsageDashboardBlockVersion = UsageDashboardBlockKey & { version: string }

export type UsageDashboardBlockWindow = {
  startMs: number
  /** Exclusive calendar boundary. The publication's asOfMs is the inclusive data cutoff. */
  endMs: number
  providerSummary: UsageDashboardProviderSummary
  models: UsageDashboardModelRow[]
}

export type UsageDashboardBlockBucket = {
  bucketStartMs: number
  bucketKey: string
  tokens: number
  costUsd: number
  cacheSavingsUsd: number
}

export type UsageDashboardReportBlock = UsageDashboardBlockVersion & {
  windows: Record<UsageDashboardRange, UsageDashboardBlockWindow>
  hours24: UsageDashboardBlockBucket[]
  days90: UsageDashboardBlockBucket[]
  days7?: UsageDashboardBlockBucket[]
  days30?: UsageDashboardBlockBucket[]
  diagnostics: UsageDashboardQueryResponse['diagnostics']
  coverage: UsageDashboardCoverage
  degradedReasons?: string[]
}

export type UsageDashboardManifestEntry = UsageDashboardBlockVersion & {
  status: UsageDashboardBlockStatus
  coverage: UsageDashboardCoverage
  observedAtMs: number
}

export type UsageDashboardSyncRequest = {
  scopes: UsageDashboardScope[]
  providers: 'all' | UsageDashboardProviderId[]
  priority?: { scope: UsageDashboardScope; range: UsageDashboardRange }
  known?: { epoch: string; revision: number; blocks: UsageDashboardBlockVersion[] }
  action: 'read' | 'validate' | 'verify'
  targetCutMs?: number
  verifyId?: string
  pageToken?: string
}

export type UsageDashboardPublication = {
  epoch: string
  revision: number
  asOfMs: number
  indexedAtMs: number
  lastReconciledMs: number
  zone: string
  calendarVersion: number
  pricingVersion: number
  attributionVersion: number
  manifest: UsageDashboardManifestEntry[]
}

export type UsageDashboardSyncReply = UsageDashboardPublication & {
  schema: 2
  state: 'unchanged' | 'patch' | 'reset' | 'building' | 'partial'
  replace: UsageDashboardReportBlock[]
  remove: UsageDashboardBlockKey[]
  job?: {
    id: string
    state: 'queued' | 'running' | 'complete' | 'partial' | 'failed' | 'cancelled'
    retryAfterMs: number
  }
  nextPage?: string
}
