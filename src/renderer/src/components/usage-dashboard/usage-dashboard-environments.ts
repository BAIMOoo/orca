import { runtimeHostConnectionStateForEntry } from '@/runtime/hosts/connections/runtime-host-connection-state'
import {
  runtimeHostStatusEntry,
  type RuntimeStatuses
} from '@/store/slices/runtime-status/views/runtime-host-status-entry'
import type { PublicKnownRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import { isUserManagedRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { RuntimeHostConnectionState } from '../../../../shared/remote-runtime/host-status/runtime-host-connection-state'
import type { UsageDashboardEnvFilter } from './usage-dashboard-store'

export type UsageDashboardEnvironmentDescriptor = {
  readonly id: string
  readonly label: string
  readonly kind: 'local' | 'remote'
  readonly online: boolean
  readonly connectionState?: RuntimeHostConnectionState
}

export function resolveEnvironmentConnectionState(
  env: Pick<UsageDashboardEnvironmentDescriptor, 'kind' | 'online' | 'connectionState'>
): RuntimeHostConnectionState {
  if (env.kind === 'local') {
    return 'connected'
  }
  return env.connectionState ?? (env.online ? 'connected' : 'disconnected')
}

export function isEnvironmentConnected(
  env: Pick<UsageDashboardEnvironmentDescriptor, 'kind' | 'online' | 'connectionState'>
): boolean {
  return resolveEnvironmentConnectionState(env) === 'connected'
}

export function isEnvironmentConnecting(
  env: Pick<UsageDashboardEnvironmentDescriptor, 'kind' | 'online' | 'connectionState'>
): boolean {
  if (env.kind === 'local') {
    return false
  }
  const state = resolveEnvironmentConnectionState(env)
  return state === 'checking' || state === 'reconnecting'
}

/** Falls back to 'all' consistently across store, header, usage query, and limits when a host disappears. */
export function resolveEffectiveEnvFilter(
  envFilter: UsageDashboardEnvFilter,
  environments: readonly Pick<UsageDashboardEnvironmentDescriptor, 'id'>[]
): UsageDashboardEnvFilter {
  if (envFilter === 'all') {
    return 'all'
  }
  return environments.some((env) => env.id === envFilter) ? envFilter : 'all'
}

/** Builds the dashboard host list, omitting the synthetic local entry in Web Client mode to avoid double counting. */
export function buildUsageDashboardEnvironments(input: {
  readonly isWebClient: boolean
  readonly localLabel: string
  readonly runtimeEnvironments: readonly PublicKnownRuntimeEnvironment[]
  readonly remoteLabels: readonly string[]
  readonly runtimeStatuses: RuntimeStatuses | undefined
}): UsageDashboardEnvironmentDescriptor[] {
  const list: UsageDashboardEnvironmentDescriptor[] = []
  if (!input.isWebClient) {
    list.push({
      id: 'local',
      label: input.localLabel,
      kind: 'local',
      online: true,
      connectionState: 'connected'
    })
  }
  input.runtimeEnvironments.forEach((env, index) => {
    if (!isUserManagedRuntimeEnvironment(env)) {
      return
    }
    const statusEntry = runtimeHostStatusEntry(input.runtimeStatuses, env.id)
    const connectionState = runtimeHostConnectionStateForEntry(statusEntry)
    list.push({
      id: env.id,
      label: input.remoteLabels[index] ?? env.name,
      kind: 'remote',
      online: connectionState === 'connected',
      connectionState
    })
  })
  return list
}
