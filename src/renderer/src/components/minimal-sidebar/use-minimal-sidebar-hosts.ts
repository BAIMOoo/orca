import { useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '@/store/index'
import { useRuntimeStatusByEnvironmentId } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { runtimeHostStatusEntry } from '@/store/slices/runtime-status/views/runtime-host-status-entry'
import {
  isDisconnectedRuntimeHostState,
  runtimeHostConnectionStateForEntry
} from '@/runtime/hosts/connections/runtime-host-connection-state'
import { selectFrontTab } from '@/store/slices/tabs/active-tab-selection'
import { structuredAgentSessionOwnerForTab } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { isBotHostDown } from '@/lib/bot-host-views'
import { useBotHostLabels } from '@/components/bots/use-bot-host-label'
import {
  getRepoExecutionHostId,
  isOwnedSshTargetId,
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId,
  toSshExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { Bot } from '../../../../shared/bot-types'
import { getFolderWorkspaceHostId } from '../../../../shared/folder-workspaces/folder-workspace-host-id'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../../../../shared/project/groups/project-group-types'
import type { PublicKnownRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import { isSshConfigSourcedTarget } from '../../../../shared/remote-runtime/ssh/ssh-target-source'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../shared/worktree/types'
import { getActiveSidebarWorkspaceId } from '../../../../shared/workspace/identity/workspace-scope'
import {
  computeOfflineHostIds,
  resolveWorktreeHostId,
  type MinimalSidebarRepoIndex
} from './minimal-sidebar-devices'
import type { MinimalSidebarActiveSelection } from './minimal-sidebar-rows'

const EMPTY_STRING_SET: ReadonlySet<string> = new Set()

export function useMinimalSidebarActiveSelection(): MinimalSidebarActiveSelection {
  return useAppStore(
    useShallow((s): MinimalSidebarActiveSelection => {
      const tab = selectFrontTab(s)
      const isChatTab = tab?.contentType === 'agent-session' && Boolean(tab.entityId)
      return {
        activeWorktreeId: getActiveSidebarWorkspaceId(s.activeWorkspaceKey, s.activeWorktreeId),
        activeWorkspaceExecutionHostId: s.activeWorkspaceExecutionHostId,
        selectedTabId: tab?.id ?? null,
        activeSessionId: isChatTab ? (tab.entityId ?? null) : null,
        activeSessionWorkspaceId: isChatTab ? tab.worktreeId : null,
        activeSessionHostId: isChatTab ? structuredAgentSessionOwnerForTab(s, tab) : null
      }
    })
  )
}

export function useMinimalSidebarHostMeta(input: {
  readonly runtimeEnvironments: readonly PublicKnownRuntimeEnvironment[]
  readonly repos: readonly Repo[]
  readonly folderWorkspaces: readonly FolderWorkspace[]
  readonly projectGroups: readonly ProjectGroup[]
  readonly orderedBots: readonly Bot[]
  readonly allWorktrees: readonly Worktree[]
  readonly repoIndex: MinimalSidebarRepoIndex
}): {
  readonly hostLabels: ReadonlyMap<ExecutionHostId, string>
  readonly offlineHostIds: ReadonlySet<ExecutionHostId>
  readonly sshTargetLabels: ReadonlyMap<string, string>
  readonly sshConfigTargetIds: ReadonlySet<string>
  readonly runtimeStatuses: ReturnType<typeof useRuntimeStatusByEnvironmentId>
} {
  const {
    runtimeEnvironments,
    repos,
    folderWorkspaces,
    projectGroups,
    orderedBots,
    allWorktrees,
    repoIndex
  } = input
  const runtimeStatuses = useRuntimeStatusByEnvironmentId()
  const sshTargetLabels = useAppStore((s) => s.sshTargetLabels)
  const sshConnectionStates = useAppStore((s) => s.sshConnectionStates)
  const [sshConfigTargetIds, setSshConfigTargetIds] =
    useState<ReadonlySet<string>>(EMPTY_STRING_SET)

  const sshTargetKeyDigest = useMemo(
    () => [...sshTargetLabels.keys()].sort().join('\u0000'),
    [sshTargetLabels]
  )

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.api?.ssh?.listTargets !== 'function') {
      return
    }
    let cancelled = false
    void window.api.ssh
      .listTargets()
      .then((targets) => {
        if (cancelled) {
          return
        }
        const configIds = new Set<string>()
        for (const target of targets) {
          if (isSshConfigSourcedTarget(target)) {
            configIds.add(target.id)
          }
        }
        setSshConfigTargetIds(configIds)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [sshTargetKeyDigest])

  const distinctHostIds = useMemo<readonly ExecutionHostId[]>(() => {
    const ids = new Set<ExecutionHostId>()
    runtimeEnvironments.forEach((env) => ids.add(toRuntimeExecutionHostId(env.id)))
    for (const targetId of sshTargetLabels.keys()) {
      if (!isOwnedSshTargetId(targetId)) {
        ids.add(toSshExecutionHostId(targetId))
      }
    }
    repos.forEach((repo) => {
      const hostId = getRepoExecutionHostId(repo)
      if (hostId !== LOCAL_EXECUTION_HOST_ID) {
        ids.add(hostId)
      }
    })
    folderWorkspaces.forEach((folder) => {
      const hostId = getFolderWorkspaceHostId(folder, projectGroups)
      if (hostId !== LOCAL_EXECUTION_HOST_ID) {
        ids.add(hostId)
      }
    })
    orderedBots.forEach((bot) => ids.add(bot.hostId))
    allWorktrees.forEach((wt) => {
      const hostId = resolveWorktreeHostId(wt, repoIndex)
      if (hostId !== LOCAL_EXECUTION_HOST_ID) {
        ids.add(hostId)
      }
    })
    return [...ids]
  }, [
    runtimeEnvironments,
    sshTargetLabels,
    repos,
    folderWorkspaces,
    projectGroups,
    orderedBots,
    allWorktrees,
    repoIndex
  ])

  const resolvedBotHostLabels = useBotHostLabels(distinctHostIds)

  const hostLabels = useMemo<ReadonlyMap<ExecutionHostId, string>>(() => {
    const merged = new Map(resolvedBotHostLabels)
    for (const [targetId, label] of sshTargetLabels) {
      if (isOwnedSshTargetId(targetId)) {
        continue
      }
      const hostId = toSshExecutionHostId(targetId)
      if (!merged.has(hostId) && label.trim().length > 0) {
        merged.set(hostId, label)
      }
    }
    return merged
  }, [resolvedBotHostLabels, sshTargetLabels])

  const offlineHostIds = useMemo(
    () =>
      computeOfflineHostIds({
        distinctHostIds,
        isRuntimeDisconnected: (environmentId) =>
          isDisconnectedRuntimeHostState(
            runtimeHostConnectionStateForEntry(
              runtimeHostStatusEntry(runtimeStatuses, environmentId)
            )
          ),
        isBotHostOffline: isBotHostDown,
        sshConnectionStates
      }),
    [distinctHostIds, runtimeStatuses, sshConnectionStates]
  )

  return { hostLabels, offlineHostIds, sshTargetLabels, sshConfigTargetIds, runtimeStatuses }
}
