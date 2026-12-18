import type {
  UsageDashboardBlockBucket,
  UsageDashboardBlockStatus,
  UsageDashboardBlockWindow,
  UsageDashboardCoverage,
  UsageDashboardPublication,
  UsageDashboardReportBlock
} from './sync-types'
import type { UsageDashboardProviderId, UsageDashboardRange, UsageDashboardScope } from './types'

export type UsageDashboardReplicaHostBinding = {
  profileId: string
  tenantKey: string
  hostIdentity: string
  pairingEpoch: string
  authEpoch: string
}

type ReplicaTimes = { observedAtMs: number; verifiedAtMs: number }

export type UsageDashboardReplica = ReplicaTimes &
  (
    | {
        kind: 'v2'
        block: UsageDashboardReportBlock
        publication: Omit<UsageDashboardPublication, 'manifest'>
        status: UsageDashboardBlockStatus
      }
    | {
        kind: 'v1' | 'legacy'
        scope: UsageDashboardScope
        provider: UsageDashboardProviderId
        range: UsageDashboardRange
        window: UsageDashboardBlockWindow
        buckets: UsageDashboardBlockBucket[]
        coverage: UsageDashboardCoverage
        asOfMs: number
      }
  )

export type UsageDashboardReadReplicasRequest = { binding: UsageDashboardReplicaHostBinding }
export type UsageDashboardWriteReplicaRequest = UsageDashboardReadReplicasRequest & {
  replica: UsageDashboardReplica
}
export type UsageDashboardEvictReplicaHostRequest = Pick<
  UsageDashboardReplicaHostBinding,
  'profileId' | 'hostIdentity'
>
export type UsageDashboardClearReplicaCacheRequest = { profileId: string }

export type UsageDashboardSetAllScopeAdmittedRequest =
  | { admitted: boolean; target: 'local' }
  | { admitted: boolean; target: 'replica'; binding: UsageDashboardReplicaHostBinding }

export type UsageDashboardReplicaErrorReason =
  | 'sqlite-unavailable'
  | 'newer-schema'
  | 'invalid-schema'
  | 'busy'
  | 'permission'
  | 'disk-full'
  | 'corrupt'
  | 'open-failed'
  | 'invalid-request'
  | 'binding-changed'
  | 'scope-revoked'
  | 'budget-exceeded'
  | 'worker-failed'
  | 'disposed'

export type UsageDashboardReplicaResult<T> =
  | { ok: true; value: T }
  | { ok: false; reason: UsageDashboardReplicaErrorReason }

export type UsageDashboardReadReplicasResponse = UsageDashboardReplicaResult<
  UsageDashboardReplica[]
>
export type UsageDashboardWriteReplicaResponse = UsageDashboardReplicaResult<{
  evictedBlocks: number
}>
export type UsageDashboardReplicaClearCounts = { clearedBlocks: number; clearedHosts: number }
export type UsageDashboardClearReplicaCacheResponse =
  UsageDashboardReplicaResult<UsageDashboardReplicaClearCounts>
export type UsageDashboardSetAllScopeAdmittedResponse = UsageDashboardReplicaResult<null>
