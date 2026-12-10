import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { PublicKnownRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { Worktree } from '../../../../shared/worktree/types'
import { summarizeStatusCounts, urgentToneFromCounts } from './minimal-sidebar-model'
import type {
  MinimalDeviceDotTone,
  MinimalSidebarBotSummary,
  MinimalSidebarDevice,
  MinimalSidebarDeviceDescriptor,
  MinimalSidebarRow
} from './minimal-sidebar-types'

export function resolveDeviceLabel(
  hostId: ExecutionHostId,
  hostLabels: ReadonlyMap<ExecutionHostId, string>,
  localDeviceLabel: string
): string {
  if (hostId === LOCAL_EXECUTION_HOST_ID) {
    return localDeviceLabel
  }
  const label = hostLabels.get(hostId)?.trim()
  return label && label.length > 0 ? label : hostId
}

export function buildDeviceDescriptors(input: {
  readonly environments: readonly PublicKnownRuntimeEnvironment[]
  readonly bots: readonly MinimalSidebarBotSummary[]
  readonly worktrees: readonly Worktree[]
  readonly hostLabels: ReadonlyMap<ExecutionHostId, string>
  readonly offlineHostIds: ReadonlySet<ExecutionHostId>
  readonly localDeviceLabel: string
}): readonly MinimalSidebarDeviceDescriptor[] {
  const seen = new Set<ExecutionHostId>()
  const descriptors: MinimalSidebarDeviceDescriptor[] = []

  const add = (hostId: ExecutionHostId, fallbackName?: string): void => {
    if (seen.has(hostId)) {
      return
    }
    seen.add(hostId)
    const label =
      hostId === LOCAL_EXECUTION_HOST_ID
        ? input.localDeviceLabel
        : input.hostLabels.get(hostId)?.trim() || fallbackName?.trim() || hostId
    descriptors.push({
      id: hostId,
      label,
      fullName: label,
      online: hostId === LOCAL_EXECUTION_HOST_ID ? true : !input.offlineHostIds.has(hostId)
    })
  }

  add(LOCAL_EXECUTION_HOST_ID)
  for (const environment of input.environments) {
    add(toRuntimeExecutionHostId(environment.id), environment.name)
  }
  for (const bot of input.bots) {
    add(bot.hostId, bot.hostLabel)
  }
  for (const worktree of input.worktrees) {
    add(worktree.hostId ?? LOCAL_EXECUTION_HOST_ID)
  }
  return descriptors
}

export function buildDevicePills(
  descriptors: readonly MinimalSidebarDeviceDescriptor[],
  rows: readonly MinimalSidebarRow[],
  allLabel: string,
  allFullName: string
): readonly MinimalSidebarDevice[] {
  const allCounts = summarizeStatusCounts(rows)
  const allPill: MinimalSidebarDevice = {
    id: 'all',
    label: allLabel,
    fullName: allFullName,
    online: true,
    counts: allCounts,
    urgentCount: allCounts.urgent,
    dotTone: 'online',
    countTone: urgentToneFromCounts(allCounts)
  }

  return [
    allPill,
    ...descriptors.map((descriptor): MinimalSidebarDevice => {
      const counts = summarizeStatusCounts(rows.filter((row) => row.hostId === descriptor.id))
      const dotTone: MinimalDeviceDotTone =
        counts.failed > 0
          ? 'red'
          : counts.needsYou > 0
            ? 'yellow'
            : counts.doneUnread > 0
              ? 'green'
              : counts.working > 0
                ? 'blue'
                : descriptor.online
                  ? 'online'
                  : 'off'
      return {
        id: descriptor.id,
        label: descriptor.label,
        fullName: descriptor.fullName,
        online: descriptor.online,
        counts,
        urgentCount: counts.urgent,
        dotTone,
        countTone: urgentToneFromCounts(counts)
      }
    })
  ]
}
