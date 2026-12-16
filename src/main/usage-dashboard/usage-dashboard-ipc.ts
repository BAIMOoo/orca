import { ipcMain } from 'electron'

// Literal channel: statically importing the protocol would pull packed-backend-usage into the pre-whenReady closure.
export function registerUsageDashboardHandler(): void {
  ipcMain.handle('usage-dashboard:query', async (event, raw: unknown) => {
    const { backendDocumentRole } = await import('../backend-desktop/backend-desktop-capabilities')
    if (
      !event.senderFrame ||
      event.senderFrame !== event.sender.mainFrame ||
      !backendDocumentRole(event.sender)
    ) {
      throw new Error('This document cannot query Orca usage.')
    }
    const [
      { USAGE_DASHBOARD_QUERY_METHOD, UsageDashboardQueryParams },
      { invokeHostUsageAnalytics }
    ] = await Promise.all([
      import('../../shared/usage-dashboard/protocol'),
      import('../usage/host-usage-analytics')
    ])
    const params = UsageDashboardQueryParams.parse(raw)
    return invokeHostUsageAnalytics({ method: USAGE_DASHBOARD_QUERY_METHOD, params })
  })
}
