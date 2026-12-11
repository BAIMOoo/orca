import { useMemo } from 'react'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../../../../shared/project/groups/project-group-types'
import type { PublicKnownRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../shared/worktree/types'
import { buildBotViewGroups } from './minimal-sidebar-bot-groups'
import {
  buildDeviceDescriptors,
  buildDevicePills,
  type MinimalSidebarRepoIndex
} from './minimal-sidebar-devices'
import type {
  MinimalSidebarAttributedItem,
  MinimalSidebarBotSummary,
  MinimalSidebarDevice,
  MinimalSidebarDeviceDescriptor,
  MinimalSidebarRow,
  MinimalSidebarSettledBotChatMeta,
  MinimalSidebarSettlementMaps
} from './minimal-sidebar-types'

export function useMinimalSidebarDeviceState(input: {
  readonly runtimeEnvironments: readonly PublicKnownRuntimeEnvironment[]
  readonly sshTargetLabels: ReadonlyMap<string, string>
  readonly sshConfigTargetIds: ReadonlySet<string>
  readonly repos: readonly Repo[]
  readonly nonHomeFolders: readonly FolderWorkspace[]
  readonly projectGroups: readonly ProjectGroup[]
  readonly bots: readonly MinimalSidebarBotSummary[]
  readonly botRows: readonly MinimalSidebarRow[]
  readonly unassignedItemsByBotKey: ReadonlyMap<string, readonly MinimalSidebarAttributedItem[]>
  readonly allWorktrees: readonly Worktree[]
  readonly sessionRows: readonly MinimalSidebarRow[]
  readonly repoIndex: MinimalSidebarRepoIndex
  readonly hostLabels: ReadonlyMap<ExecutionHostId, string>
  readonly offlineHostIds: ReadonlySet<ExecutionHostId>
  readonly labels: {
    readonly localDevice: string
    readonly allDevices: string
    readonly allDevicesFull: string
  }
  readonly deviceAliases: Readonly<Record<string, string>>
  readonly hiddenHostIds: readonly ExecutionHostId[]
  readonly unhiddenHostIds: readonly ExecutionHostId[]
  readonly settlement: MinimalSidebarSettlementMaps
  readonly persistedSettledBotChats?: Readonly<Record<string, MinimalSidebarSettledBotChatMeta>>
  readonly freshChatBotKeys?: ReadonlySet<string>
  readonly now: number
}): {
  readonly devices: readonly MinimalSidebarDevice[]
  readonly hiddenDevices: readonly MinimalSidebarDeviceDescriptor[]
} {
  const {
    runtimeEnvironments,
    sshTargetLabels,
    sshConfigTargetIds,
    repos,
    nonHomeFolders,
    projectGroups,
    bots,
    botRows,
    unassignedItemsByBotKey,
    allWorktrees,
    sessionRows,
    repoIndex,
    hostLabels,
    offlineHostIds,
    labels,
    deviceAliases,
    hiddenHostIds,
    unhiddenHostIds,
    settlement,
    persistedSettledBotChats,
    freshChatBotKeys,
    now
  } = input

  const allBotGroups = useMemo(
    () =>
      buildBotViewGroups(bots, botRows, {
        activeDevice: 'all',
        query: '',
        now,
        settlement,
        unassignedItemsByBotKey,
        persistedSettledBotChats,
        freshChatBotKeys
      }).groups,
    [
      bots,
      botRows,
      freshChatBotKeys,
      now,
      persistedSettledBotChats,
      settlement,
      unassignedItemsByBotKey
    ]
  )
  const sessionHostIds = useMemo(
    () => new Set<ExecutionHostId>(sessionRows.map((row) => row.hostId)),
    [sessionRows]
  )

  return useMemo(() => {
    const { visible, hidden } = buildDeviceDescriptors({
      environments: runtimeEnvironments,
      sshTargetLabels,
      sshConfigTargetIds,
      repos,
      folders: nonHomeFolders,
      projectGroups,
      bots,
      worktrees: allWorktrees,
      sessionHostIds,
      repoIndex,
      hostLabels,
      offlineHostIds,
      localDeviceLabel: labels.localDevice,
      deviceAliases,
      hiddenHostIds,
      unhiddenHostIds
    })
    // Combine manual sessionRows with unified botGroups so folded Bot worker failures roll up to Device pills (B17).
    return {
      devices: buildDevicePills(
        visible,
        sessionRows,
        labels.allDevices,
        labels.allDevicesFull,
        settlement,
        allBotGroups
      ),
      hiddenDevices: hidden
    }
  }, [
    runtimeEnvironments,
    sshTargetLabels,
    sshConfigTargetIds,
    repos,
    nonHomeFolders,
    projectGroups,
    bots,
    allWorktrees,
    sessionHostIds,
    repoIndex,
    hostLabels,
    offlineHostIds,
    labels,
    deviceAliases,
    hiddenHostIds,
    unhiddenHostIds,
    sessionRows,
    allBotGroups,
    settlement
  ])
}
