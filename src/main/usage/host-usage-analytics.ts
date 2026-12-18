import type {
  UsageDashboardSyncRequest,
  UsageDashboardSyncReply
} from '../../shared/usage-dashboard/sync-types'
import type { UsageCall } from '../../shared/backend/backend-service-contract'

type HostUsageAnalytics = (call: UsageCall) => Promise<unknown>

let hostUsageAnalytics: HostUsageAnalytics | null = null

/** Each host process has one usage service: the desktop's backend process or orcad's own. */
export function provideHostUsageAnalytics(analytics: HostUsageAnalytics): void {
  hostUsageAnalytics = analytics
}

export function invokeHostUsageAnalytics(call: UsageCall): Promise<unknown> {
  if (!hostUsageAnalytics) {
    return Promise.reject(new Error('Usage analytics are not available on this host.'))
  }
  return hostUsageAnalytics(call)
}

let hostSync: ((request: UsageDashboardSyncRequest, caller: string) => Promise<unknown>) | null =
  null

export function provideHostUsageDashboardSync(sync: NonNullable<typeof hostSync>): void {
  hostSync = sync
}

export async function invokeHostUsageDashboardSync(
  request: UsageDashboardSyncRequest,
  caller: string
): Promise<UsageDashboardSyncReply> {
  if (!hostSync) {
    throw new Error('Usage dashboard synchronization is not available on this host.')
  }
  const { usageDashboardSyncReplySchema } =
    await import('../../shared/usage-dashboard/sync-protocol')
  return usageDashboardSyncReplySchema.parse(await hostSync(request, caller))
}

let hostAdmission: ((admitted: boolean) => Promise<unknown>) | null = null

export function provideHostUsageDashboardAdmission(
  admission: NonNullable<typeof hostAdmission>
): void {
  hostAdmission = admission
}

export async function invokeHostUsageDashboardAdmission(admitted: boolean): Promise<void> {
  if (!hostAdmission) {
    throw new Error('Usage dashboard admission is not available on this host.')
  }
  await hostAdmission(admitted)
}
