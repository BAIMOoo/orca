import { ipcRenderer } from 'electron'
import { USAGE_DASHBOARD_QUERY_CHANNEL } from '../../../shared/usage-dashboard/protocol'
import type {
  UsageDashboardQueryRequest,
  UsageDashboardQueryResponse
} from '../../../shared/usage-dashboard/types'
import type {
  UsageDashboardSyncRequest,
  UsageDashboardSyncReply
} from '../../../shared/usage-dashboard/sync-types'
import type {
  UsageDashboardReadReplicasRequest,
  UsageDashboardReadReplicasResponse,
  UsageDashboardWriteReplicaRequest,
  UsageDashboardWriteReplicaResponse,
  UsageDashboardEvictReplicaHostRequest,
  UsageDashboardClearReplicaCacheRequest,
  UsageDashboardClearReplicaCacheResponse,
  UsageDashboardSetAllScopeAdmittedRequest,
  UsageDashboardSetAllScopeAdmittedResponse
} from '../../../shared/usage-dashboard/replica-types'

export const usageDashboardApi = {
  query: (request: UsageDashboardQueryRequest): Promise<UsageDashboardQueryResponse> =>
    ipcRenderer.invoke(USAGE_DASHBOARD_QUERY_CHANNEL, request),
  sync: (request: UsageDashboardSyncRequest): Promise<UsageDashboardSyncReply> =>
    ipcRenderer.invoke('usage-dashboard:sync', request),
  setAllScopeAdmitted: (
    request: UsageDashboardSetAllScopeAdmittedRequest
  ): Promise<UsageDashboardSetAllScopeAdmittedResponse> =>
    ipcRenderer.invoke('usage-dashboard:set-all-scope-admitted', request),
  readReplicas: (
    request: UsageDashboardReadReplicasRequest
  ): Promise<UsageDashboardReadReplicasResponse> =>
    ipcRenderer.invoke('usage-dashboard:replica-read', request),
  writeReplica: (
    request: UsageDashboardWriteReplicaRequest
  ): Promise<UsageDashboardWriteReplicaResponse> =>
    ipcRenderer.invoke('usage-dashboard:replica-write', request),
  evictReplicaHost: (
    request: UsageDashboardEvictReplicaHostRequest
  ): Promise<UsageDashboardClearReplicaCacheResponse> =>
    ipcRenderer.invoke('usage-dashboard:replica-evict-host', request),
  clearReplicaCache: (
    request: UsageDashboardClearReplicaCacheRequest
  ): Promise<UsageDashboardClearReplicaCacheResponse> =>
    ipcRenderer.invoke('usage-dashboard:replica-clear-all', request)
}
