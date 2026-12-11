import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import { isAgentSubjectUnread } from '@/attention/agent-attention-acknowledgement'
import { getSharedWorktreeAgentRowsSelector } from '@/components/sidebar/workspace-card/activity/worktree-agent-rows-projection'
import { readStructuredChatTabName } from '@/runtime/native-chat/naming/structured-chat-tab-name'
import { structuredAgentSessionOwnerForTab } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { isExecutionHostForWorktree } from '@/lib/workspace/ownership/qualified-worktree-execution-owner'
import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { LineageChildRef } from '../../../../shared/sidebar-list/row-types'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import { mapAgentEntryToMinimalStatus } from './minimal-sidebar-model'
import type { MinimalSidebarWorkspaceTabSnapshot } from './minimal-sidebar-rows'

export {
  useMinimalSidebarAiVaultClosedSessions,
  useMinimalSidebarClosedTabTracker
} from './use-minimal-sidebar-closed-sessions'

const EMPTY_TABS_MAP: ReadonlyMap<string, readonly MinimalSidebarWorkspaceTabSnapshot[]> = new Map()
const EMPTY_RECORD: Record<string, never> = {}
const subscribeToNothing = (): (() => void) => () => {}
const getEmptyTabsMap = (): ReadonlyMap<string, readonly MinimalSidebarWorkspaceTabSnapshot[]> =>
  EMPTY_TABS_MAP
// Non-hook helpers so React Compiler does not treat Zustand store methods as bare hook references.
const getAppStoreState = (): AppState => useAppStore.getState()
const subscribeAppStore = (listener: () => void): (() => void) => useAppStore.subscribe(listener)

function tabsSnapshotsEqual(
  left: readonly MinimalSidebarWorkspaceTabSnapshot[] | undefined,
  right: readonly MinimalSidebarWorkspaceTabSnapshot[] | undefined
): boolean {
  if (left === right) {
    return true
  }
  if (!left || !right || left.length !== right.length) {
    return false
  }
  for (let i = 0; i < left.length; i += 1) {
    const a = left[i]!
    const b = right[i]!
    if (
      a.tabId !== b.tabId ||
      a.paneKey !== b.paneKey ||
      a.sessionId !== b.sessionId ||
      a.title !== b.title ||
      a.summary !== b.summary ||
      a.status !== b.status ||
      a.unread !== b.unread ||
      a.isPinned !== b.isPinned ||
      a.lastActivityAt !== b.lastActivityAt
    ) {
      return false
    }
  }
  return true
}

function readWorkspaceOpenSessions(
  state: AppState,
  worktreeId: string,
  hostId: ExecutionHostId,
  untitledChatLabel: string
): readonly MinimalSidebarWorkspaceTabSnapshot[] {
  const unifiedTabs = state.unifiedTabsByWorktree?.[worktreeId]
  if (!unifiedTabs || unifiedTabs.length === 0) {
    return []
  }
  const agentRows = getSharedWorktreeAgentRowsSelector(worktreeId, hostId)(state)
  const agentRowByTabId = new Map(agentRows.map((row) => [row.tab.id, row]))
  const turnRecords = {
    liveTurns: state.agentStatusByPaneKey,
    acknowledgedTurnStartedAt: state.acknowledgedAgentsByPaneKey ?? EMPTY_RECORD
  }

  const result: MinimalSidebarWorkspaceTabSnapshot[] = []
  for (const tab of unifiedTabs) {
    if (
      tab.executionHostId &&
      !isExecutionHostForWorktree(state, worktreeId, hostId, tab.executionHostId)
    ) {
      continue
    }

    if (tab.contentType === 'agent-session') {
      const owner = structuredAgentSessionOwnerForTab(state, tab)
      if (!isExecutionHostForWorktree(state, worktreeId, hostId, owner)) {
        continue
      }
      const paneKey = chatPaneKey(tab.entityId)
      const entry = state.agentStatusByPaneKey.get(paneKey)
      const isUnread =
        Boolean(state.unreadAgentCompletionPanes?.[paneKey]) ||
        Boolean(state.unreadTerminalTabs?.[tab.id]) ||
        Boolean(state.manuallyUnreadTurnsByPaneKey?.[paneKey]) ||
        isAgentSubjectUnread(turnRecords, paneKey)
      const status = mapAgentEntryToMinimalStatus(entry, isUnread)
      const resolvedName = readStructuredChatTabName(tab, state)
      const title =
        tab.customLabel?.trim() || resolvedName?.trim() || tab.label.trim() || untitledChatLabel
      const agentRow = agentRowByTabId.get(tab.entityId) ?? agentRowByTabId.get(tab.id)
      const agent = entry?.agentType ?? agentRow?.entry?.agentType
      result.push({
        tabId: tab.id,
        worktreeId,
        hostId,
        paneKey,
        sessionId: tab.entityId,
        isStructuredChat: true,
        ...(agent ? { agent } : {}),
        title,
        summary: entry?.prompt?.trim() || '',
        isPinned: Boolean(tab.isPinned),
        status,
        unread: isUnread || status === 'done_unread',
        lastActivityAt: entry?.updatedAt || tab.lastFocusedAt || tab.createdAt || 0
      })
      continue
    }

    if (tab.contentType === 'terminal') {
      const agentRow = agentRowByTabId.get(tab.entityId) ?? agentRowByTabId.get(tab.id)
      if (!agentRow && tab.viewMode !== 'chat') {
        continue
      }
      const paneKey = agentRow?.activationPaneKey ?? agentRow?.paneKey ?? `${tab.entityId}:main`
      const entry = agentRow?.entry ?? state.agentStatusByPaneKey.get(paneKey)
      const isUnread =
        Boolean(state.unreadAgentCompletionPanes?.[paneKey]) ||
        Boolean(state.unreadTerminalTabs?.[tab.id]) ||
        Boolean(state.unreadTerminalTabs?.[tab.entityId]) ||
        Boolean(state.manuallyUnreadTurnsByPaneKey?.[paneKey]) ||
        isAgentSubjectUnread(turnRecords, paneKey)
      const status = mapAgentEntryToMinimalStatus(entry, isUnread)
      const title =
        tab.customLabel?.trim() ||
        agentRow?.tab.customTitle?.trim() ||
        agentRow?.tab.title?.trim() ||
        tab.label.trim() ||
        untitledChatLabel
      const agent = entry?.agentType
      result.push({
        tabId: tab.id,
        worktreeId,
        hostId,
        paneKey,
        sessionId: null,
        isStructuredChat: false,
        ...(agent ? { agent } : {}),
        title,
        summary: entry?.prompt?.trim() || '',
        isPinned: Boolean(tab.isPinned),
        status,
        unread: isUnread || status === 'done_unread',
        lastActivityAt: entry?.updatedAt || tab.lastFocusedAt || tab.createdAt || 0
      })
    }
  }
  return result
}

function createWorkspaceSessionsSelector(
  refs: readonly LineageChildRef[],
  untitledChatLabel: string
) {
  let previous: ReadonlyMap<string, readonly MinimalSidebarWorkspaceTabSnapshot[]> = EMPTY_TABS_MAP
  return (state: AppState): ReadonlyMap<string, readonly MinimalSidebarWorkspaceTabSnapshot[]> => {
    let next: Map<string, readonly MinimalSidebarWorkspaceTabSnapshot[]> | null = null
    const liveKeys = new Set<string>()
    for (const ref of refs) {
      const key = composeWorktreeHostIdentity(ref.hostId, ref.id)
      liveKeys.add(key)
      const current = readWorkspaceOpenSessions(state, ref.id, ref.hostId, untitledChatLabel)
      const prev = previous.get(key)
      const hasCurrent = current.length > 0
      if (!tabsSnapshotsEqual(prev, hasCurrent ? current : undefined)) {
        next ??= new Map(previous)
        if (hasCurrent) {
          next.set(key, current)
        } else {
          next.delete(key)
        }
      }
    }
    for (const key of previous.keys()) {
      if (!liveKeys.has(key)) {
        next ??= new Map(previous)
        next.delete(key)
      }
    }
    if (next) {
      previous = next
    }
    return previous
  }
}

export function useMinimalSidebarWorkspaceSessions(
  refs: readonly LineageChildRef[],
  untitledChatLabel: string
): ReadonlyMap<string, readonly MinimalSidebarWorkspaceTabSnapshot[]> {
  const active = refs.length > 0
  const select = useMemo(
    () => (active ? createWorkspaceSessionsSelector(refs, untitledChatLabel) : null),
    [active, refs, untitledChatLabel]
  )
  const getSnapshot = useCallback(
    () => (select ? select(getAppStoreState()) : EMPTY_TABS_MAP),
    [select]
  )
  return useSyncExternalStore(
    active ? subscribeAppStore : subscribeToNothing,
    getSnapshot,
    getEmptyTabsMap
  )
}
