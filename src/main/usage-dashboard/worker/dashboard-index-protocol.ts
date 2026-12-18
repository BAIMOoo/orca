import type { UsageWorktreeCatalog } from '../../usage/usage-store-host'
import type {
  UsageDashboardProviderId,
  UsageDashboardScope
} from '../../../shared/usage-dashboard/types'
import type { UsageDashboardReportBlock } from '../../../shared/usage-dashboard/sync-types'
import type { RootsSnapshot } from '../ingest/source-discovery'
import type { LedgerPublicationSnapshot } from '../ledger/ledger-publication-store'

export type IndexOptions = {
  rootsSnapshot: RootsSnapshot
  catalog: UsageWorktreeCatalog
  allScopeAdmitted: boolean
  nowMs: number
  providers: UsageDashboardProviderId[]
}
export type IndexCommand =
  | ({ operation: 'reconcile'; reason: string } & IndexOptions)
  | ({ operation: 'verify'; verifyId: string; scopes: UsageDashboardScope[] } & IndexOptions)
  | ({
      operation: 'projectAt'
      scopes: UsageDashboardScope[]
      forceRefresh: boolean
    } & IndexOptions)
  | ({ operation: 'setAllScopeAdmitted' } & IndexOptions)
  | { operation: 'rollover' }
  | { operation: 'revokeAll' }
  | { operation: 'shutdown' }

export type IndexResult = {
  blocks: UsageDashboardReportBlock[]
  parsedBytes: number
  verifyId?: string
}
export type IndexRequest = IndexCommand & { id: number }
export type IndexMessage =
  | {
      type: 'ready'
      snapshot: LedgerPublicationSnapshot | null
      admitted: boolean
      nextFutureMs?: number
    }
  | {
      type: 'publication-updated'
      snapshot: LedgerPublicationSnapshot
      admitted: boolean
      nextFutureMs?: number
    }
  | { type: 'watch-roots'; provider: UsageDashboardProviderId; paths: string[]; admitted: boolean }
  | { type: 'unavailable'; reason: string }
  | { type: 'result'; id: number; result: IndexResult }
  | { type: 'error'; id: number; reason: string }
