import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { activateAndRevealWorkspace } from '@/lib/workspace/activation/worktree-activation'
import { useAppStore } from '@/store/index'
import {
  composeWorktreeHostIdentity,
  getExecutionHostIdFromWorktreeHostIdentity as hostOfIdentity
} from '../../../../shared/worktree/host-qualified-identity'
import {
  collectResurfacedSettlementKeys,
  minimalSidebarRowSettlementKey
} from './minimal-sidebar-model'
import { collectConfirmedClosedOpenSettledKeys } from './minimal-sidebar-prefs-records'
import {
  buildSettledBotChatMetaEntry,
  recordMinimalSidebarSettledBotChats,
  reorderMinimalSidebarManualOrder,
  resurfaceMinimalSidebarRows,
  syncMinimalSidebarOpenSettledKeys,
  useMinimalSidebarPrefs
} from './minimal-sidebar-prefs'
import type { MinimalSidebarReorderRequest } from './minimal-sidebar-manual-order'
import { scopedMinimalSidebarOrderKeys } from './minimal-sidebar-dual-views'
import {
  openMinimalSidebarAttributedItem,
  openMinimalSidebarTarget
} from './minimal-sidebar-navigation'
import type { MinimalSidebarRow } from './minimal-sidebar-types'
import type { MinimalSidebarWorkingBackground } from './minimal-sidebar-working-view'
import { createMinimalSidebarLiveBotCache } from './MinimalSidebarBotSubscriptions'
import { useMinimalSidebarActions } from './use-minimal-sidebar-actions'
import { useMinimalSidebarData } from './use-minimal-sidebar-data'
import {
  useMinimalSidebarDeletedSessionKeys,
  useMinimalSidebarFilterCollapsedBots,
  useMinimalSidebarModalState,
  useMinimalSidebarSlashShortcut
} from './use-minimal-sidebar-keyboard'
import { useMinimalSidebarMenuActions } from './use-minimal-sidebar-menu-actions'
import { useMinimalSidebarPeek } from './use-minimal-sidebar-peek'
import { useMinimalSidebarProjections } from './use-minimal-sidebar-projections'

export function useMinimalSidebarController(
  onOpenTarget: () => void,
  rootRef: RefObject<HTMLDivElement | null>,
  searchInputRef: RefObject<HTMLInputElement | null>
) {
  const prefs = useMinimalSidebarPrefs()
  const [query, setQuery] = useState('')
  const [liveCache] = useState(createMinimalSidebarLiveBotCache)
  const modals = useMinimalSidebarModalState()
  const { deletedSessionKeysRef, deletedSessionKeys, handleMarkSessionDeleted } =
    useMinimalSidebarDeletedSessionKeys()
  const filterCollapseKey = query.trim()
  const hasSearchQuery = filterCollapseKey.length > 0

  useMinimalSidebarSlashShortcut(rootRef, searchInputRef)
  const { activeFilterCollapsedKeys, setFilterBotCollapsed } =
    useMinimalSidebarFilterCollapsedBots(filterCollapseKey)

  const settlement = useMemo(
    () => ({ unsettledRows: prefs.unsettledRows, settledRows: prefs.settledRows }),
    [prefs.unsettledRows, prefs.settledRows]
  )
  const data = useMinimalSidebarData({
    liveCache,
    settlement,
    persistedSettledBotChats: prefs.settledBotChats,
    activeDevice: prefs.activeDevice,
    deviceAliases: prefs.deviceAliases,
    hiddenHostIds: prefs.hiddenHostIds,
    unhiddenHostIds: prefs.unhiddenHostIds,
    storedClosedSessions: prefs.closedSessions,
    loadAiVaultClosed:
      prefs.folds.archive || Boolean(prefs.folds.settledBotChats) || hasSearchQuery,
    deletedSessionKeysRef,
    deletedSessionKeys
  })

  const hydrationSucceeded = useAppStore((s) => s.hydrationSucceeded)
  const prevOpenSessionsRef = useRef<ReadonlyMap<string, readonly string[]>>(new Map())

  const allLiveRows = useMemo(
    () => [...data.sessionRows, ...data.botRows],
    [data.sessionRows, data.botRows]
  )
  const openRowSettlementKeys = useMemo<ReadonlySet<string>>(
    () =>
      new Set(
        allLiveRows
          .filter(
            (row) =>
              row.target.kind !== 'chat' || !row.target.chat.closed || Boolean(row.target.chat.tab)
          )
          .map((row) => minimalSidebarRowSettlementKey(row))
      ),
    [allLiveRows]
  )
  const resurfacedRows = useMemo(
    () => collectResurfacedSettlementKeys(allLiveRows, prefs.settledRows),
    [allLiveRows, prefs.settledRows]
  )
  useEffect(() => {
    if (resurfacedRows.length > 0) {
      resurfaceMinimalSidebarRows(resurfacedRows, Date.now())
    }
  }, [resurfacedRows])
  useEffect(() => {
    const prevOpenSessions = prevOpenSessionsRef.current
    const nextOpenSessions = new Map<string, readonly string[]>()
    for (const row of data.sessionRows) {
      if (row.target.kind === 'session') {
        nextOpenSessions.set(minimalSidebarRowSettlementKey(row), [
          composeWorktreeHostIdentity(row.target.hostId, row.target.worktreeId),
          composeWorktreeHostIdentity(row.hostId, row.target.worktreeId)
        ])
      }
    }
    prevOpenSessionsRef.current = nextOpenSessions
    if (prefs.openSettledKeys.length === 0) {
      return
    }
    // Remove openSettledKeys ONLY on positive closure evidence; never overwrite during phased startup (B27).
    const confirmedClosed = collectConfirmedClosedOpenSettledKeys({
      openSettledKeys: prefs.openSettledKeys,
      openRowSettlementKeys,
      prevOpenSessions,
      loadedWorkspaceIdentities: data.loadedWorkspaceIdentities,
      freshChatBotKeys: data.freshChatBotKeys,
      liveChatsByBotKey: data.liveChatsByBotKey,
      hydrationSucceeded,
      unifiedTabsByWorktree: useAppStore.getState().unifiedTabsByWorktree
    })
    if (confirmedClosed.size > 0) {
      syncMinimalSidebarOpenSettledKeys(openRowSettlementKeys, confirmedClosed)
    }
  }, [
    data.freshChatBotKeys,
    data.liveChatsByBotKey,
    data.loadedWorkspaceIdentities,
    data.sessionRows,
    hydrationSucceeded,
    openRowSettlementKeys,
    prefs.openSettledKeys
  ])

  const view = useMinimalSidebarProjections({
    data,
    prefs,
    settlement,
    query,
    hasSearchQuery,
    activeFilterCollapsedKeys
  })

  const stalePersistedBotChatKeys = useMemo(() => {
    const stale: string[] = []
    for (const [key, meta] of Object.entries(prefs.settledBotChats)) {
      const liveChats = data.freshChatBotKeys.has(meta.botKey)
        ? data.liveChatsByBotKey.get(meta.botKey)
        : undefined
      if (liveChats && !liveChats.some((chat) => chat.chatId === meta.chatId)) {
        stale.push(key)
      }
    }
    return stale
  }, [data.freshChatBotKeys, data.liveChatsByBotKey, prefs.settledBotChats])

  useEffect(() => {
    const entries = view.botView.settledTopicChats
      .map((row) => buildSettledBotChatMetaEntry(row))
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    if (entries.length > 0 || stalePersistedBotChatKeys.length > 0) {
      recordMinimalSidebarSettledBotChats(entries, stalePersistedBotChatKeys)
    }
  }, [stalePersistedBotChatKeys, view.botView.settledTopicChats])

  const { openBotKeys: open, hasExplicitBotFolds: exp } = prefs.folds
  const { botView: bv, defaultOpenBotKey: def, expandedBotKeys: eb, visibleRowIds: vr } = view
  const list = prefs.view === 'bots' && !hasSearchQuery ? bv.activeGroups : []
  const off = list.filter(({ bot: b }) => b.offline && (exp ? open[b.botKey] : b.botKey === def))
  const expandedBotKeys = off.length ? new Set([...eb, ...off.map((g) => g.bot.botKey)]) : eb
  const rowIds = off.length ? new Set([...vr, ...off.flatMap((g) => g.rows.map((r) => r.id))]) : vr
  const peekControls = useMinimalSidebarPeek(rootRef, {
    contextKey: `${prefs.view}\u0000${view.effectiveDevice}\u0000${query}`,
    visibleRowIds: rowIds
  })
  const { hidePeekImmediate } = peekControls

  const { setBotsOpen, setProjectsCollapsed, ...actions } = useMinimalSidebarActions({
    onOpenTarget,
    hidePeekImmediate,
    liveCache,
    openRowSettlementKeys,
    scopedBotRows: view.scopedBotRows,
    inactiveBotKeys: view.inactiveBotKeys,
    inactiveBotsFoldOpen: prefs.folds.inactiveBots,
    defaultOpenBotKey: view.defaultOpenBotKey,
    isFilterAutoExpandActive: view.isFilterAutoExpandActive,
    setFilterBotCollapsed,
    setQuery
  })

  const menuActions = useMinimalSidebarMenuActions({
    liveCache,
    hidePeekImmediate: peekControls.hidePeekImmediate,
    onMarkSessionDeleted: handleMarkSessionDeleted,
    onOpenNewBotDialog: () => modals.setNewBotOpen(true),
    onOpenHiddenDevicesDialog: () => modals.setHiddenDevicesOpen(true),
    onShareBot: (bot) => modals.setSharingBot(bot),
    onOpenSshRemoveDialog: (request) => modals.setSshRemoveTarget(request),
    onOpenManagedSshRemoveDialog: (label) => modals.setManagedSshRemoveLabel(label)
  })
  const {
    scopedBotRows: _scopedBotRows,
    inactiveBotKeys: _inactiveBotKeys,
    defaultOpenBotKey: _defaultOpenBotKey,
    isFilterAutoExpandActive: _isFilterAutoExpandActive,
    ...publicView
  } = view
  const { projectTree, botView, effectiveDevice } = publicView
  const isBotsView = prefs.view === 'bots'
  const collapseKeys = useMemo(() => {
    if (prefs.view === 'working' || hasSearchQuery) {
      return []
    }
    return prefs.view === 'bots'
      ? botView.activeGroups.map(({ bot }) => bot.botKey)
      : projectTree.projects
          .filter(
            (project) =>
              project.sessions.length > 0 &&
              (effectiveDevice === 'all' || project.hostId === effectiveDevice)
          )
          .map(({ projectKey }) => projectKey)
  }, [botView.activeGroups, effectiveDevice, hasSearchQuery, prefs.view, projectTree.projects])
  const canCollapseAll = collapseKeys.length > 0
  const allCollapsed =
    canCollapseAll &&
    collapseKeys.every((key) =>
      isBotsView ? !expandedBotKeys.has(key) : prefs.folds.collapsedProjectKeys[key] === true
    )
  const setAllFolds = isBotsView ? setBotsOpen : setProjectsCollapsed
  const onToggleCollapseAll = useCallback(() => {
    if (canCollapseAll) {
      hidePeekImmediate()
      setAllFolds(collapseKeys, isBotsView ? allCollapsed : !allCollapsed)
    }
  }, [allCollapsed, canCollapseAll, collapseKeys, hidePeekImmediate, isBotsView, setAllFolds])

  const { handleSettleRow } = actions
  const handleSelectWorkingBackground = useCallback(
    ({ bot, source }: MinimalSidebarWorkingBackground) => {
      hidePeekImmediate()
      if (source.kind === 'unassigned_item') {
        openMinimalSidebarAttributedItem(bot.bot, source.item.uid, onOpenTarget)
        return
      }
      const w = source.kind === 'failed_worker' ? source.worker : null
      const wt = w?.worktreeId.trim()
      const host = (w && hostOfIdentity(w.worktreeIdentity)) ?? bot.hostId
      if (wt && activateAndRevealWorkspace(wt, { executionHostId: host, revealInSidebar: false })) {
        onOpenTarget()
      } else {
        openMinimalSidebarTarget({ kind: 'bot_home', bot: bot.bot }, onOpenTarget)
      }
    },
    [hidePeekImmediate, onOpenTarget]
  )

  const handleReorderManualOrder = useCallback(
    (request: Omit<MinimalSidebarReorderRequest, 'query'>) => {
      if (prefs.view === 'working') {
        return
      }
      const scoped = new Set(scopedMinimalSidebarOrderKeys(request.group, projectTree, botView))
      reorderMinimalSidebarManualOrder({
        ...request,
        query,
        visibleKeys: request.visibleKeys.filter((key) => scoped.has(key))
      })
    },
    [botView, prefs.view, projectTree, query]
  )
  const handleDragSettleRow = useCallback(
    (row: MinimalSidebarRow) =>
      hasSearchQuery || prefs.view === 'working' ? Promise.resolve(false) : handleSettleRow(row),
    [handleSettleRow, hasSearchQuery, prefs.view]
  )

  return {
    ...publicView,
    liveCache,
    prefs,
    query,
    hasSearchQuery,
    devices: data.devices,
    hiddenDevices: data.hiddenDevices,
    now: data.now,
    splitRatio: prefs.splitRatio,
    canCollapseAll,
    allCollapsed,
    onToggleCollapseAll,
    handleSelectWorkingBackground,
    expandedBotKeys,
    visibleRowIds: rowIds,
    peekControls,
    ...modals,
    ...actions,
    handleReorderManualOrder,
    handleDragSettleRow,
    menuActions
  }
}
