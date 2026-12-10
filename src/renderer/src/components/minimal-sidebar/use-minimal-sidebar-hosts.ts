import { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '@/store/index'
import {
  useAppStoreWithHostStatuses,
  useRuntimeStatusByEnvironmentId
} from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { runtimeHostStatusEntry } from '@/store/slices/runtime-status/views/runtime-host-status-entry'
import { selectSidebarChildrenByParentIdentity } from '@/store/slices/worktrees/metadata/cross-store-lineage-parents'
import {
  isDisconnectedRuntimeHostState,
  runtimeHostConnectionStateForEntry
} from '@/runtime/hosts/connections/runtime-host-connection-state'
import { selectFrontTab } from '@/store/slices/tabs/active-tab-selection'
import { structuredAgentSessionOwnerForTab } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { isBotHostDown } from '@/lib/bot-host-views'
import { useBotHostLabels } from '@/components/bots/use-bot-host-label'
import {
  LOCAL_EXECUTION_HOST_ID,
  parseExecutionHostId,
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { Bot } from '../../../../shared/bot-types'
import type { PublicKnownRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { Worktree } from '../../../../shared/worktree/types'
import { getWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import {
  getActiveSidebarWorkspaceId,
  workspaceKeyOfRow
} from '../../../../shared/workspace/identity/workspace-scope'
import type { MinimalSidebarActiveSelection } from './minimal-sidebar-rows'

export function useMinimalSidebarActiveSelection(): MinimalSidebarActiveSelection {
  return useAppStore(
    useShallow((s): MinimalSidebarActiveSelection => {
      const tab = selectFrontTab(s)
      const isChatTab = tab?.contentType === 'agent-session' && Boolean(tab.entityId)
      return {
        activeWorktreeId: getActiveSidebarWorkspaceId(s.activeWorkspaceKey, s.activeWorktreeId),
        activeWorkspaceExecutionHostId: s.activeWorkspaceExecutionHostId,
        activeSessionId: isChatTab ? (tab.entityId ?? null) : null,
        activeSessionWorkspaceId: isChatTab ? tab.worktreeId : null,
        activeSessionHostId: isChatTab ? structuredAgentSessionOwnerForTab(s, tab) : null
      }
    })
  )
}

export function useMinimalSidebarChildWorktreeIdentities(
  allWorktrees: readonly Worktree[]
): ReadonlySet<string> {
  const childrenByParent = useAppStoreWithHostStatuses(selectSidebarChildrenByParentIdentity)
  const worktreeLineageById = useAppStore((s) => s.worktreeLineageById)
  const workspaceLineageByChildKey = useAppStore((s) => s.workspaceLineageByChildKey)

  return useMemo(() => {
    const identities = new Set<string>()
    for (const children of childrenByParent.values()) {
      for (const child of children) {
        identities.add(getWorktreeHostIdentity(child))
      }
    }
    for (const wt of allWorktrees) {
      const hasLineageParent =
        Boolean(worktreeLineageById[wt.id]?.parentWorktreeId) ||
        Boolean(workspaceLineageByChildKey[workspaceKeyOfRow(wt.id)]?.parentWorkspaceKey)
      if (hasLineageParent) {
        identities.add(
          getWorktreeHostIdentity({ id: wt.id, hostId: wt.hostId ?? LOCAL_EXECUTION_HOST_ID })
        )
      }
    }
    return identities
  }, [childrenByParent, worktreeLineageById, workspaceLineageByChildKey, allWorktrees])
}

export function useMinimalSidebarHostMeta(
  runtimeEnvironments: readonly PublicKnownRuntimeEnvironment[],
  orderedBots: readonly Bot[],
  allWorktrees: readonly Worktree[]
): {
  readonly hostLabels: ReadonlyMap<ExecutionHostId, string>
  readonly offlineHostIds: ReadonlySet<ExecutionHostId>
} {
  const runtimeStatuses = useRuntimeStatusByEnvironmentId()

  const distinctHostIds = useMemo<readonly ExecutionHostId[]>(() => {
    const ids = new Set<ExecutionHostId>()
    runtimeEnvironments.forEach((env) => ids.add(toRuntimeExecutionHostId(env.id)))
    orderedBots.forEach((bot) => ids.add(bot.hostId))
    allWorktrees.forEach((wt) => {
      if (wt.hostId) {
        ids.add(wt.hostId)
      }
    })
    return [...ids]
  }, [runtimeEnvironments, orderedBots, allWorktrees])

  const hostLabels = useBotHostLabels(distinctHostIds)

  const offlineHostIds = useMemo<ReadonlySet<ExecutionHostId>>(() => {
    const offline = new Set<ExecutionHostId>()
    for (const hostId of distinctHostIds) {
      if (hostId === LOCAL_EXECUTION_HOST_ID) {
        continue
      }
      const parsed = parseExecutionHostId(hostId)
      const disconnected =
        parsed?.kind === 'runtime' &&
        isDisconnectedRuntimeHostState(
          runtimeHostConnectionStateForEntry(
            runtimeHostStatusEntry(runtimeStatuses, parsed.environmentId)
          )
        )
      if (disconnected || isBotHostDown(hostId)) {
        offline.add(hostId)
      }
    }
    return offline
  }, [distinctHostIds, runtimeStatuses])

  return { hostLabels, offlineHostIds }
}
