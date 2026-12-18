import {
  USAGE_ANALYTICS_RUNTIME_CAPABILITY,
  USAGE_DASHBOARD_RUNTIME_CAPABILITY,
  USAGE_DASHBOARD_SYNC_V2_CAPABILITY
} from '../../../../../shared/remote-runtime/protocol/host-runtime-capabilities'
import { USAGE_DASHBOARD_SYNC_RPC_METHOD } from '../../../../../shared/usage-dashboard/sync-protocol'
import type { UsageDashboardSyncReply } from '../../../../../shared/usage-dashboard/sync-types'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { peekRuntimeEnvironmentCapability } from '@/runtime/rpc/compatibility/runtime-compatibility-cache'
import { runtimeEnvironmentSupportsCapabilities } from '@/runtime/rpc/compatibility/runtime-capability-proof'
import { ensureRuntimeEnvironmentCompatible } from '@/runtime/rpc/compatibility/runtime-compatibility-probe'
import { defaultUsageDashboardClientDeps } from '../usage-dashboard-client'
import { withTimeout } from '../usage-dashboard-legacy-fetch'
import { isSyncV2KillSwitchEnabled } from './replica-bridge'
import type {
  RemoteSyncCallOptions,
  RemoteUsageCapabilitiesV2,
  UsageDashboardControllerDeps
} from './types'

const LOCAL_SYNC_TIMEOUT_MS = 30_000
const REMOTE_SYNC_TIMEOUT_MS = 30_000
const REMOTE_CAPABILITY_TIMEOUT_MS = 5_000

export function createDefaultControllerDeps(): UsageDashboardControllerDeps {
  return {
    ...defaultUsageDashboardClientDeps,
    syncLocalDashboard: async (request) => {
      if (typeof window === 'undefined' || isSyncV2KillSwitchEnabled()) {
        return null
      }
      const api = window.api?.usageDashboard
      if (!api || typeof api.sync !== 'function') {
        return null
      }
      return withTimeout(api.sync(request), LOCAL_SYNC_TIMEOUT_MS, 'Local usage sync timed out')
    },
    syncRemoteDashboard: (environmentId, request, options) =>
      callRuntimeRpc<UsageDashboardSyncReply>(
        { kind: 'environment', environmentId },
        USAGE_DASHBOARD_SYNC_RPC_METHOD,
        request,
        {
          timeoutMs: REMOTE_SYNC_TIMEOUT_MS,
          background: options?.background,
          wake: options?.wake,
          expectedEnvironmentPairingRevision: options?.expectedPairingRevision,
          expectedEnvironmentRuntimeId: options?.expectedRuntimeId
        }
      ),
    checkRemoteCapabilitiesV2: async (environmentId, options) => {
      const syncDisabled = isSyncV2KillSwitchEnabled()
      const cachedSync = peekRuntimeEnvironmentCapability(
        environmentId,
        USAGE_DASHBOARD_SYNC_V2_CAPABILITY
      )
      const cachedV1 = peekRuntimeEnvironmentCapability(
        environmentId,
        USAGE_DASHBOARD_RUNTIME_CAPABILITY
      )
      const cachedLegacy = peekRuntimeEnvironmentCapability(
        environmentId,
        USAGE_ANALYTICS_RUNTIME_CAPABILITY
      )
      if (cachedSync !== undefined && cachedV1 !== undefined && cachedLegacy !== undefined) {
        return {
          supportsSyncV2: !syncDisabled && cachedSync,
          supportsDashboard: cachedV1,
          supportsLegacyAnalytics: cachedLegacy
        }
      }
      // Background or non-wake checks must never wake an idle WSL or offline host.
      if (options?.background || options?.wake === false) {
        const status = await withTimeout(
          ensureRuntimeEnvironmentCompatible(environmentId, {
            timeoutMs: REMOTE_CAPABILITY_TIMEOUT_MS,
            wake: false
          }),
          REMOTE_CAPABILITY_TIMEOUT_MS + 1_000,
          'Remote capability check timed out'
        )
        const caps = status?.capabilities ?? []
        return {
          supportsSyncV2: !syncDisabled && caps.includes(USAGE_DASHBOARD_SYNC_V2_CAPABILITY),
          supportsDashboard: caps.includes(USAGE_DASHBOARD_RUNTIME_CAPABILITY),
          supportsLegacyAnalytics: caps.includes(USAGE_ANALYTICS_RUNTIME_CAPABILITY)
        }
      }
      const [supportsSyncV2, supportsDashboard, supportsLegacyAnalytics] = await withTimeout(
        runtimeEnvironmentSupportsCapabilities(
          environmentId,
          [
            USAGE_DASHBOARD_SYNC_V2_CAPABILITY,
            USAGE_DASHBOARD_RUNTIME_CAPABILITY,
            USAGE_ANALYTICS_RUNTIME_CAPABILITY
          ],
          REMOTE_CAPABILITY_TIMEOUT_MS,
          [USAGE_DASHBOARD_SYNC_V2_CAPABILITY, USAGE_DASHBOARD_RUNTIME_CAPABILITY]
        ),
        REMOTE_CAPABILITY_TIMEOUT_MS + 1_000,
        'Remote capability check timed out'
      )
      return {
        supportsSyncV2: !syncDisabled && supportsSyncV2,
        supportsDashboard,
        supportsLegacyAnalytics
      }
    },
    isSyncV2Disabled: isSyncV2KillSwitchEnabled
  }
}

export async function resolveRemoteCapabilities(
  deps: UsageDashboardControllerDeps,
  environmentId: string,
  options?: Pick<RemoteSyncCallOptions, 'background' | 'wake'>
): Promise<RemoteUsageCapabilitiesV2> {
  const syncDisabled = deps.isSyncV2Disabled ? deps.isSyncV2Disabled() : isSyncV2KillSwitchEnabled()
  if (deps.checkRemoteCapabilitiesV2) {
    const result = await deps.checkRemoteCapabilitiesV2(environmentId, options)
    return {
      supportsSyncV2: !syncDisabled && result.supportsSyncV2,
      supportsDashboard: result.supportsDashboard,
      supportsLegacyAnalytics: result.supportsLegacyAnalytics
    }
  }
  const legacyCaps = await deps.checkRemoteCapabilities(environmentId)
  return {
    supportsSyncV2: false,
    supportsDashboard: legacyCaps.supportsDashboard,
    supportsLegacyAnalytics: legacyCaps.supportsLegacyAnalytics
  }
}
