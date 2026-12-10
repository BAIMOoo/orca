import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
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
import { getSharedWorktreeAgentRowsSelector } from '@/components/sidebar/workspace-card/activity/worktree-agent-rows-projection'
import {
  isOwnedSshTargetId,
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId,
  toSshExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { Bot } from '../../../../shared/bot-types'
import type { PublicKnownRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { LineageChildRef } from '../../../../shared/sidebar-list/row-types'
import type { Worktree } from '../../../../shared/worktree/types'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import { readInlineFolderLineage } from '../../../../shared/worktree/lineage/folder-lineage-parents'
import {
  lineageStoreKeyOfRow,
  OWN_LINEAGE_STORE_KEY
} from '../../../../shared/worktree/lineage/cross-store-lineage-resolution'
import {
  getActiveSidebarWorkspaceId,
  workspaceKeyOfRow
} from '../../../../shared/workspace/identity/workspace-scope'
import {
  computeOfflineHostIds,
  resolveWorktreeHostId,
  type MinimalSidebarRepoIndex
} from './minimal-sidebar-devices'
import { pickPendingAgentPane } from './minimal-sidebar-model'
import type { MinimalSidebarActiveSelection } from './minimal-sidebar-rows'
import type { MinimalSidebarAgentPaneRef } from './minimal-sidebar-types'

const EMPTY_AGENT_PANES: ReadonlyMap<string, MinimalSidebarAgentPaneRef> = new Map()
const subscribeToNothing = (): (() => void) => () => {}
const getEmptyAgentPanes = (): ReadonlyMap<string, MinimalSidebarAgentPaneRef> => EMPTY_AGENT_PANES
// Non-hook helpers so React Compiler does not treat Zustand store methods as bare hook references.
const getAppStoreState = (): AppState => useAppStore.getState()
const subscribeAppStore = (listener: () => void): (() => void) => useAppStore.subscribe(listener)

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

export function collectChildWorktreeIdentities(input: {
  readonly childrenByParent: ReadonlyMap<string, readonly Worktree[]>
  readonly worktreeLineageById: AppState['worktreeLineageById']
  readonly workspaceLineageByChildKey: AppState['workspaceLineageByChildKey']
  readonly allWorktrees: readonly Worktree[]
  readonly repoIndex: MinimalSidebarRepoIndex
}): ReadonlySet<string> {
  const identities = new Set<string>()
  for (const children of input.childrenByParent.values()) {
    for (const child of children) {
      const hostId = resolveWorktreeHostId(child, input.repoIndex)
      identities.add(composeWorktreeHostIdentity(hostId, child.id))
    }
  }
  for (const wt of input.allWorktrees) {
    const hostId = resolveWorktreeHostId(wt, input.repoIndex)
    const identity = composeWorktreeHostIdentity(hostId, wt.id)
    if (identities.has(identity)) {
      continue
    }
    const inlineParent =
      Boolean('lineage' in wt && wt.lineage) || Boolean(readInlineFolderLineage(wt))
    if (inlineParent) {
      identities.add(identity)
      continue
    }
    if (
      hostId !== LOCAL_EXECUTION_HOST_ID ||
      lineageStoreKeyOfRow({ ...wt, hostId }) !== OWN_LINEAGE_STORE_KEY
    ) {
      continue
    }
    const wtEdge = input.worktreeLineageById[wt.id]
    const wsEdge = input.workspaceLineageByChildKey[workspaceKeyOfRow(wt.id)]
    const localWtChild =
      Boolean(wtEdge?.parentWorktreeId) &&
      (!wtEdge.worktreeInstanceId || wtEdge.worktreeInstanceId === wt.instanceId)
    const localWsChild =
      Boolean(wsEdge?.parentWorkspaceKey) &&
      (!wsEdge.childInstanceId || wsEdge.childInstanceId === wt.instanceId)
    if (localWtChild || localWsChild) {
      identities.add(identity)
    }
  }
  return identities
}

export function useMinimalSidebarChildWorktreeIdentities(
  allWorktrees: readonly Worktree[],
  repoIndex: MinimalSidebarRepoIndex
): ReadonlySet<string> {
  const childrenByParent = useAppStoreWithHostStatuses(selectSidebarChildrenByParentIdentity)
  const worktreeLineageById = useAppStore((s) => s.worktreeLineageById)
  const workspaceLineageByChildKey = useAppStore((s) => s.workspaceLineageByChildKey)

  return useMemo(
    () =>
      collectChildWorktreeIdentities({
        childrenByParent,
        worktreeLineageById,
        workspaceLineageByChildKey,
        allWorktrees,
        repoIndex
      }),
    [childrenByParent, worktreeLineageById, workspaceLineageByChildKey, allWorktrees, repoIndex]
  )
}

export function useMinimalSidebarHostMeta(
  runtimeEnvironments: readonly PublicKnownRuntimeEnvironment[],
  orderedBots: readonly Bot[],
  allWorktrees: readonly Worktree[],
  repoIndex: MinimalSidebarRepoIndex
): {
  readonly hostLabels: ReadonlyMap<ExecutionHostId, string>
  readonly offlineHostIds: ReadonlySet<ExecutionHostId>
  readonly sshTargetLabels: ReadonlyMap<string, string>
} {
  const runtimeStatuses = useRuntimeStatusByEnvironmentId()
  const sshTargetLabels = useAppStore((s) => s.sshTargetLabels)
  const sshConnectionStates = useAppStore((s) => s.sshConnectionStates)

  const distinctHostIds = useMemo<readonly ExecutionHostId[]>(() => {
    const ids = new Set<ExecutionHostId>()
    runtimeEnvironments.forEach((env) => ids.add(toRuntimeExecutionHostId(env.id)))
    for (const targetId of sshTargetLabels.keys()) {
      if (!isOwnedSshTargetId(targetId)) {
        ids.add(toSshExecutionHostId(targetId))
      }
    }
    orderedBots.forEach((bot) => ids.add(bot.hostId))
    allWorktrees.forEach((wt) => {
      const hostId = resolveWorktreeHostId(wt, repoIndex)
      if (hostId !== LOCAL_EXECUTION_HOST_ID) {
        ids.add(hostId)
      }
    })
    return [...ids]
  }, [runtimeEnvironments, sshTargetLabels, orderedBots, allWorktrees, repoIndex])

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

  return { hostLabels, offlineHostIds, sshTargetLabels }
}

function createPendingAgentPanesSelector(refs: readonly LineageChildRef[]) {
  let previous: ReadonlyMap<string, MinimalSidebarAgentPaneRef> = EMPTY_AGENT_PANES
  return (state: AppState): ReadonlyMap<string, MinimalSidebarAgentPaneRef> => {
    let next: Map<string, MinimalSidebarAgentPaneRef> | null = null
    for (const ref of refs) {
      const key = composeWorktreeHostIdentity(ref.hostId, ref.id)
      const picked = pickPendingAgentPane(
        getSharedWorktreeAgentRowsSelector(ref.id, ref.hostId)(state)
      )
      const prev = previous.get(key)
      const same =
        prev === picked ||
        (prev !== undefined &&
          picked !== undefined &&
          prev.tabId === picked.tabId &&
          prev.paneKey === picked.paneKey)
      if (!same) {
        next ??= new Map(previous)
        if (picked) {
          next.set(key, picked)
        } else {
          next.delete(key)
        }
      }
    }
    if (next) {
      previous = next
    }
    return previous
  }
}

export function usePendingAgentPanesByWorktreeIdentity(
  urgentRefs: readonly LineageChildRef[]
): ReadonlyMap<string, MinimalSidebarAgentPaneRef> {
  const active = urgentRefs.length > 0
  const select = useMemo(
    () => (active ? createPendingAgentPanesSelector(urgentRefs) : null),
    [active, urgentRefs]
  )
  const getSnapshot = useCallback(
    () => (select ? select(getAppStoreState()) : EMPTY_AGENT_PANES),
    [select]
  )
  return useSyncExternalStore(
    active ? subscribeAppStore : subscribeToNothing,
    getSnapshot,
    getEmptyAgentPanes
  )
}
