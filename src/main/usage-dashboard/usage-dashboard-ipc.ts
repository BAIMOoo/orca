import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import type { DashboardReplicaClient } from './replica/dashboard-replica-client'

let replica: Promise<DashboardReplicaClient> | undefined
let stopped = false

async function getReplica(): Promise<DashboardReplicaClient> {
  if (stopped) {
    throw new Error('Usage dashboard replica service is stopping.')
  }
  return (replica ??= Promise.all([
    import('./replica/dashboard-replica-client'),
    import('../persistence/loading-store/user-data-path')
  ]).then(
    ([{ DashboardReplicaClient }, { getCanonicalUserDataPath }]) =>
      new DashboardReplicaClient(getCanonicalUserDataPath())
  ))
}

export async function disposeUsageDashboardReplica(): Promise<void> {
  stopped = true
  await (await replica?.catch(() => undefined))?.dispose()
}

async function requireUsageDocument(event: IpcMainInvokeEvent): Promise<void> {
  const { backendDocumentRole } = await import('../backend-desktop/backend-desktop-capabilities')
  if (
    !event.senderFrame ||
    event.senderFrame !== event.sender.mainFrame ||
    !backendDocumentRole(event.sender)
  ) {
    throw new Error('This document cannot query Orca usage.')
  }
}

// Literal channel: statically importing the protocol would pull packed-backend-usage into the pre-whenReady closure.
export function registerUsageDashboardHandler(): void {
  ipcMain.handle('usage-dashboard:query', async (event, raw: unknown) => {
    await requireUsageDocument(event)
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
  ipcMain.handle('usage-dashboard:sync', async (event, raw: unknown) => {
    await requireUsageDocument(event)
    const [{ usageDashboardSyncRequestSchema }, { invokeHostUsageDashboardSync }] =
      await Promise.all([
        import('../../shared/usage-dashboard/sync-protocol'),
        import('../usage/host-usage-analytics')
      ])
    return invokeHostUsageDashboardSync(
      usageDashboardSyncRequestSchema.parse(raw),
      `desktop:${event.sender.id}`
    )
  })
  ipcMain.handle('usage-dashboard:set-all-scope-admitted', async (event, raw: unknown) => {
    await requireUsageDocument(event)
    const { usageDashboardSetAllScopeAdmittedSchema } =
      await import('../../shared/usage-dashboard/replica-protocol')
    const request = usageDashboardSetAllScopeAdmittedSchema.parse(raw)
    if (request.target === 'replica') {
      return (await getReplica()).request({ operation: 'setAllScopeAdmitted', request })
    }
    const { invokeHostUsageDashboardAdmission } = await import('../usage/host-usage-analytics')
    await invokeHostUsageDashboardAdmission(request.admitted)
    return { ok: true, value: null }
  })
  ipcMain.handle('usage-dashboard:replica-read', async (event, raw: unknown) => {
    await requireUsageDocument(event)
    const { usageDashboardReadReplicasSchema } =
      await import('../../shared/usage-dashboard/replica-protocol')
    const request = usageDashboardReadReplicasSchema.parse(raw)
    return (await getReplica()).request({ operation: 'readReplicas', request })
  })
  ipcMain.handle('usage-dashboard:replica-write', async (event, raw: unknown) => {
    await requireUsageDocument(event)
    const { usageDashboardWriteReplicaSchema } =
      await import('../../shared/usage-dashboard/replica-protocol')
    const request = usageDashboardWriteReplicaSchema.parse(raw)
    return (await getReplica()).request({ operation: 'writeReplica', request })
  })
  ipcMain.handle('usage-dashboard:replica-evict-host', async (event, raw: unknown) => {
    await requireUsageDocument(event)
    const { usageDashboardEvictReplicaHostSchema } =
      await import('../../shared/usage-dashboard/replica-protocol')
    const request = usageDashboardEvictReplicaHostSchema.parse(raw)
    return (await getReplica()).request({ operation: 'evictHost', request })
  })
  ipcMain.handle('usage-dashboard:replica-clear-all', async (event, raw: unknown) => {
    await requireUsageDocument(event)
    const { usageDashboardClearReplicaCacheSchema } =
      await import('../../shared/usage-dashboard/replica-protocol')
    const request = usageDashboardClearReplicaCacheSchema.parse(raw)
    return (await getReplica()).request({ operation: 'clearAll', request })
  })
}
