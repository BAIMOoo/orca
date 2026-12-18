import type {
  UsageDashboardSyncRequest,
  UsageDashboardSyncReply
} from '../../shared/usage-dashboard/sync-types'
import { usageDashboardSyncReplySchema } from '../../shared/usage-dashboard/sync-protocol'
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
  return usageDashboardSyncReplySchema.parse(await hostSync(request, caller))
}
