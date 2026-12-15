import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import { isAgentSubjectUnread } from '@/attention/agent-attention-acknowledgement'
import type { DashboardAgentRow } from '@/components/dashboard/rows/dashboard-agent-row'
import { getSharedWorktreeAgentRowsSelector } from '@/components/sidebar/workspace-card/activity/worktree-agent-rows-projection'
import { readStructuredChatTabName } from '@/runtime/native-chat/naming/structured-chat-tab-name'
import {
  structuredAgentSessionOwnerForTab,
  structuredAgentSessionTargetForHost
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { getStructuredAgentSessionStatusFeed } from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import { isExecutionHostForWorktree } from '@/lib/workspace/ownership/qualified-worktree-execution-owner'
import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import { agentVerdictDisplayMark } from '../../../../shared/agent-status/lifecycle/agent-main-agent-verdict'
import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { LineageChildRef } from '../../../../shared/sidebar-list/row-types'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import { mapAgentEntryToMinimalStatus } from './minimal-sidebar-model'
import type { MinimalSidebarWorkspaceTabSnapshot } from './minimal-sidebar-rows'

export {
  useMinimalSidebarAiVaultClosedSessions,
  useMinimalSidebarClosedTabTracker
} from './use-minimal-sidebar-closed-sessions'

type TabSnapshots = readonly MinimalSidebarWorkspaceTabSnapshot[]
const EMPTY_TABS_MAP: ReadonlyMap<string, TabSnapshots> = new Map()
const EMPTY_RECORD: Record<string, never> = {}
const subscribeToNothing = (): (() => void) => () => {}
const getEmptyTabsMap = (): ReadonlyMap<string, TabSnapshots> => EMPTY_TABS_MAP
// Non-hook helpers so React Compiler does not treat Zustand store methods as bare hook references.
const getAppStoreState = (): AppState => useAppStore.getState()
const subscribeAppStore = (listener: () => void): (() => void) => useAppStore.subscribe(listener)

function tabsSnapshotsEqual(
  left: TabSnapshots | undefined,
  right: TabSnapshots | undefined
): boolean {
  if (!left || !right || left.length !== right.length) {
    return left === right
  }
  for (let i = 0; i < left.length; i += 1) {
    const a = left[i]!
    const b = right[i]!
    if (
      a.tabId !== b.tabId ||
      a.paneKey !== b.paneKey ||
      a.sessionId !== b.sessionId ||
      a.providerSessionId !== b.providerSessionId ||
      a.title !== b.title ||
      a.summary !== b.summary ||
      a.status !== b.status ||
      a.endedWithoutCompletion !== b.endedWithoutCompletion ||
      a.unread !== b.unread ||
      a.isPinned !== b.isPinned ||
      a.lastActivityAt !== b.lastActivityAt
    ) {
      return false
    }
  }
  return true
}

function isEndedWithoutCompletion(entry: AgentStatusEntry | undefined): boolean {
  const verdict =
    entry && !entry.sessionBoundary && entry.restoredUnconfirmed !== true && entry.state === 'done'
      ? agentVerdictDisplayMark(entry)
      : null
  return verdict === 'interrupted' || verdict === 'unconfirmed'
}

export function readWorkspaceOpenSessions(
  state: AppState,
  worktreeId: string,
  hostId: ExecutionHostId,
  untitledChatLabel: string,
  now = Date.now()
): readonly MinimalSidebarWorkspaceTabSnapshot[] {
  const unifiedTabs = state.unifiedTabsByWorktree?.[worktreeId]
  if (!unifiedTabs || unifiedTabs.length === 0) {
    return []
  }
  const agentRows = getSharedWorktreeAgentRowsSelector(worktreeId, hostId)(state)
  // Group all agent panes by tab id so multi-pane terminal tabs never overwrite sibling panes (B5).
  const agentRowsByTabId = new Map<string, DashboardAgentRow[]>()
  for (const row of agentRows) {
    const existing = agentRowsByTabId.get(row.tab.id)
    if (existing) {
      existing.push(row)
    } else {
      agentRowsByTabId.set(row.tab.id, [row])
    }
  }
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
      const status = mapAgentEntryToMinimalStatus(entry, isUnread, now)
      const title = readStructuredChatTabName(tab, state).trim() || untitledChatLabel
      const agentRow = agentRowsByTabId.get(tab.entityId)?.[0] ?? agentRowsByTabId.get(tab.id)?.[0]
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
        endedWithoutCompletion: isEndedWithoutCompletion(entry),
        unread: isUnread,
        lastActivityAt: entry?.updatedAt || tab.lastFocusedAt || tab.createdAt || 0
      })
      continue
    }

    if (tab.contentType === 'terminal') {
      const paneRows = agentRowsByTabId.get(tab.entityId) ?? agentRowsByTabId.get(tab.id) ?? []
      if (paneRows.length === 0 && tab.viewMode !== 'chat') {
        continue
      }
      const entriesToEmit =
        paneRows.length > 0
          ? paneRows.map((agentRow) => {
              const paneKey = agentRow.activationPaneKey ?? agentRow.paneKey
              return {
                agentRow,
                paneKey,
                entry: agentRow.entry ?? state.agentStatusByPaneKey.get(paneKey)
              }
            })
          : [
              {
                agentRow: undefined,
                paneKey: `${tab.entityId}:main`,
                entry: state.agentStatusByPaneKey.get(`${tab.entityId}:main`)
              }
            ]
      const isMultiPane = entriesToEmit.length > 1
      for (const { agentRow, paneKey, entry } of entriesToEmit) {
        const isUnread =
          Boolean(state.unreadAgentCompletionPanes?.[paneKey]) ||
          (!isMultiPane &&
            (Boolean(state.unreadTerminalTabs?.[tab.id]) ||
              Boolean(state.unreadTerminalTabs?.[tab.entityId]))) ||
          Boolean(state.manuallyUnreadTurnsByPaneKey?.[paneKey]) ||
          isAgentSubjectUnread(turnRecords, paneKey)
        const status = mapAgentEntryToMinimalStatus(entry, isUnread, now)
        const baseTitle =
          tab.customLabel?.trim() ||
          agentRow?.tab.customTitle?.trim() ||
          agentRow?.tab.title?.trim() ||
          tab.label.trim() ||
          untitledChatLabel
        const promptTitle = isMultiPane ? entry?.prompt?.trim() : ''
        const title = promptTitle || baseTitle
        const agent = entry?.agentType
        const providerSessionId = entry?.providerSession?.id?.trim() || null
        const sessionId = entry?.orcaSessionId?.trim() || providerSessionId
        result.push({
          tabId: tab.id,
          worktreeId,
          hostId,
          paneKey,
          sessionId,
          ...(providerSessionId ? { providerSessionId } : {}),
          isStructuredChat: false,
          ...(agent ? { agent } : {}),
          title,
          summary: entry?.prompt?.trim() || '',
          isPinned: Boolean(tab.isPinned),
          status,
          endedWithoutCompletion: isEndedWithoutCompletion(entry),
          unread: isUnread,
          lastActivityAt: entry?.updatedAt || tab.lastFocusedAt || tab.createdAt || 0
        })
      }
    }
  }
  return result
}

function readNamingHostsKey(state: AppState, refs: readonly LineageChildRef[]): string {
  const owners = refs.flatMap((ref) =>
    (state.unifiedTabsByWorktree?.[ref.id] ?? []).flatMap((tab) => {
      const owner =
        tab.contentType === 'agent-session' ? structuredAgentSessionOwnerForTab(state, tab) : null
      return owner &&
        isExecutionHostForWorktree(state, ref.id, ref.hostId, owner) &&
        structuredAgentSessionTargetForHost(owner)
        ? [owner]
        : []
    })
  )
  return [...new Set(owners)].sort().join('\0')
}

function createWorkspaceSessionsSelector(refs: readonly LineageChildRef[], untitled: string) {
  let previous: ReadonlyMap<string, readonly MinimalSidebarWorkspaceTabSnapshot[]> = EMPTY_TABS_MAP
  return (state: AppState): ReadonlyMap<string, readonly MinimalSidebarWorkspaceTabSnapshot[]> => {
    const now = Date.now()
    let next: Map<string, readonly MinimalSidebarWorkspaceTabSnapshot[]> | null = null
    const liveKeys = new Set<string>()
    for (const ref of refs) {
      const key = composeWorktreeHostIdentity(ref.hostId, ref.id)
      liveKeys.add(key)
      const current = readWorkspaceOpenSessions(state, ref.id, ref.hostId, untitled, now)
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

type HostFeed = ReturnType<typeof getStructuredAgentSessionStatusFeed>
type HostSubscriptionMap = Map<HostFeed, { unsubscribe: () => void; release: () => void }>

// Key by feed instance so host aliases share one listener/activation and retained feeds stay untouched.
function syncHostSubscriptions(subs: HostSubscriptionMap, key: string, notify?: () => void): void {
  const desired = new Set(
    (key ? key.split('\0') : []).flatMap((hostId) => {
      const target = structuredAgentSessionTargetForHost(hostId)
      return target ? [getStructuredAgentSessionStatusFeed(target)] : []
    })
  )
  for (const [feed, subscription] of subs) {
    if (!desired.has(feed)) {
      subs.delete(feed)
      subscription.unsubscribe()
      subscription.release()
    }
  }
  for (const feed of desired) {
    if (!subs.has(feed) && notify) {
      subs.set(feed, { unsubscribe: feed.subscribe(notify), release: feed.activate() })
    }
  }
}

const clearHostSubs = (subs: HostSubscriptionMap) => (): void => syncHostSubscriptions(subs, '')

export function useMinimalSidebarWorkspaceSessions(
  refs: readonly LineageChildRef[],
  untitledChatLabel: string
): ReadonlyMap<string, readonly MinimalSidebarWorkspaceTabSnapshot[]> {
  const active = refs.length > 0
  const select = useMemo(
    () => (active ? createWorkspaceSessionsSelector(refs, untitledChatLabel) : null),
    [active, refs, untitledChatLabel]
  )
  const getSnapshot = useCallback(() => select?.(getAppStoreState()) ?? EMPTY_TABS_MAP, [select])
  const getNamingHostsKey = useCallback(() => readNamingHostsKey(getAppStoreState(), refs), [refs])
  const storeSubscribe = active ? subscribeAppStore : subscribeToNothing
  const namingHostsKey = useSyncExternalStore(storeSubscribe, getNamingHostsKey, () => '')
  const hostSubs = useMemo<HostSubscriptionMap>(() => new Map(), [])
  const liveListener = useRef<(() => void) | null>(null)
  useEffect(() => (active ? clearHostSubs(hostSubs) : undefined), [active, hostSubs])
  // Naming pushes arrive outside AppStore; wake on a visible chat's host feed change.
  const subscribe = useCallback(
    (listener: () => void) => {
      liveListener.current = listener
      syncHostSubscriptions(hostSubs, namingHostsKey, () => liveListener.current?.())
      const unsubscribeAppStore = subscribeAppStore(listener)
      return () => {
        liveListener.current = null
        unsubscribeAppStore()
      }
    },
    [hostSubs, namingHostsKey]
  )
  return useSyncExternalStore(active ? subscribe : subscribeToNothing, getSnapshot, getEmptyTabsMap)
}
