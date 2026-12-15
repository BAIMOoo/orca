import { useMemo } from 'react'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../../../../shared/project/groups/project-group-types'
import type { PublicKnownRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../shared/worktree/types'
import { buildDeviceDescriptors, type MinimalSidebarRepoIndex } from './minimal-sidebar-devices'
import type {
  MinimalSidebarBotSummary,
  MinimalSidebarDeviceDescriptor,
  MinimalSidebarRow
} from './minimal-sidebar-types'

export function useMinimalSidebarDeviceState(input: {
  readonly runtimeEnvironments: readonly PublicKnownRuntimeEnvironment[]
  readonly sshTargetLabels: ReadonlyMap<string, string>
  readonly sshConfigTargetIds: ReadonlySet<string>
  readonly repos: readonly Repo[]
  readonly nonHomeFolders: readonly FolderWorkspace[]
  readonly projectGroups: readonly ProjectGroup[]
  readonly bots: readonly MinimalSidebarBotSummary[]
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
}): {
  readonly deviceDescriptors: readonly MinimalSidebarDeviceDescriptor[]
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
    allWorktrees,
    sessionRows,
    repoIndex,
    hostLabels,
    offlineHostIds,
    labels,
    deviceAliases,
    hiddenHostIds,
    unhiddenHostIds
  } = input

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
    return {
      deviceDescriptors: visible,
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
    unhiddenHostIds
  ])
}
