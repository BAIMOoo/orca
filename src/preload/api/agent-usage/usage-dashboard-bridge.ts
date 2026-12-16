import { ipcRenderer } from 'electron'
import { USAGE_DASHBOARD_QUERY_CHANNEL } from '../../../shared/usage-dashboard/protocol'
import type {
  UsageDashboardQueryRequest,
  UsageDashboardQueryResponse
} from '../../../shared/usage-dashboard/types'

export const usageDashboardApi = {
  query: (request: UsageDashboardQueryRequest): Promise<UsageDashboardQueryResponse> =>
    ipcRenderer.invoke(USAGE_DASHBOARD_QUERY_CHANNEL, request)
}
