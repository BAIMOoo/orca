import { runtimeHostConnectionStateForEntry } from '@/runtime/hosts/connections/runtime-host-connection-state'
import {
  runtimeHostStatusEntry,
  type RuntimeStatuses
} from '@/store/slices/runtime-status/views/runtime-status-subscriptions'
import {
  isRepairableWithAccessLink,
  type PublicKnownRuntimeEnvironment
} from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { CanvasHostHubModel } from '../../../../shared/global-canvas/global-canvas-types'
import type { MinimalSidebarDeviceDescriptor } from './minimal-sidebar-types'

export type MinimalSidebarCanvasHost = Pick<
  CanvasHostHubModel,
  'hostId' | 'environmentId' | 'label' | 'isLocal' | 'connectionState' | 'isOnline'
>

export function buildMinimalSidebarCanvasHosts(
  devices: readonly MinimalSidebarDeviceDescriptor[],
  environments: readonly PublicKnownRuntimeEnvironment[],
  statuses: RuntimeStatuses
): MinimalSidebarCanvasHost[] {
  const manual = new Set(environments.filter(isRepairableWithAccessLink).map(({ id }) => id))
  return devices.flatMap((device) => {
    const isLocal = device.kind === 'local'
    const environmentId = device.runtimeEnvironmentId ?? null
    if (!isLocal && (!environmentId || !manual.has(environmentId))) {
      return []
    }
    const connectionState = environmentId
      ? runtimeHostConnectionStateForEntry(runtimeHostStatusEntry(statuses, environmentId))
      : 'connected'
    return [
      {
        hostId: device.id,
        label: device.label,
        isLocal,
        environmentId,
        connectionState,
        isOnline: connectionState === 'connected'
      }
    ]
  })
}
