import { ipcMain } from 'electron'
import {
  USAGE_DASHBOARD_QUERY_CHANNEL,
  USAGE_DASHBOARD_QUERY_METHOD,
  UsageDashboardQueryParams
} from '../../shared/usage-dashboard/protocol'
import { backendDocumentRole } from '../backend-desktop/backend-desktop-capabilities'
import { invokeHostUsageAnalytics } from '../usage/host-usage-analytics'

export function registerUsageDashboardHandler(): void {
  ipcMain.handle(USAGE_DASHBOARD_QUERY_CHANNEL, (event, raw: unknown) => {
    if (
      !event.senderFrame ||
      event.senderFrame !== event.sender.mainFrame ||
      !backendDocumentRole(event.sender)
    ) {
      throw new Error('This document cannot query Orca usage.')
    }
    const params = UsageDashboardQueryParams.parse(raw)
    return invokeHostUsageAnalytics({ method: USAGE_DASHBOARD_QUERY_METHOD, params })
  })
}
