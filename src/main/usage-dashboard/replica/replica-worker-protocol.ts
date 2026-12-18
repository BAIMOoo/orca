import type {
  UsageDashboardClearReplicaCacheRequest,
  UsageDashboardEvictReplicaHostRequest,
  UsageDashboardReadReplicasRequest,
  UsageDashboardReplica,
  UsageDashboardReplicaClearCounts,
  UsageDashboardReplicaErrorReason,
  UsageDashboardReplicaResult,
  UsageDashboardSetAllScopeAdmittedRequest,
  UsageDashboardWriteReplicaRequest
} from '../../../shared/usage-dashboard/replica-types'

export type ReplicaCommand =
  | { operation: 'readReplicas'; request: UsageDashboardReadReplicasRequest }
  | { operation: 'writeReplica'; request: UsageDashboardWriteReplicaRequest }
  | { operation: 'evictHost'; request: UsageDashboardEvictReplicaHostRequest }
  | { operation: 'clearAll'; request: UsageDashboardClearReplicaCacheRequest }
  | {
      operation: 'setAllScopeAdmitted'
      request: Extract<UsageDashboardSetAllScopeAdmittedRequest, { target: 'replica' }>
    }
  | { operation: 'shutdown' }

export type ReplicaValue =
  | UsageDashboardReplica[]
  | UsageDashboardReplicaClearCounts
  | { evictedBlocks: number }
  | null
export type ReplicaRequest = ReplicaCommand & { id: number }
export type ReplicaMessage =
  | { type: 'ready' }
  | { type: 'unavailable'; reason: UsageDashboardReplicaErrorReason }
  | { type: 'result'; id: number; result: UsageDashboardReplicaResult<ReplicaValue> }
