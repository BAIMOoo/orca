import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useAppStore } from '@/store/index'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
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
import type { MinimalSidebarRow } from './minimal-sidebar-types'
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
    if (data.freshChatBotKeys.size === 0) {
      return []
    }
    const stale: string[] = []
    for (const [key, meta] of Object.entries(prefs.settledBotChats)) {
      if (!data.freshChatBotKeys.has(meta.botKey)) {
        continue
      }
      const liveChats = data.liveChatsByBotKey.get(meta.botKey)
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

  const peekContextKey = `${prefs.view}\u0000${view.effectiveDevice}\u0000${query}`
  const peekControls = useMinimalSidebarPeek(rootRef, {
    contextKey: peekContextKey,
    visibleRowIds: view.visibleRowIds
  })

  const actions = useMinimalSidebarActions({
    onOpenTarget,
    hidePeekImmediate: peekControls.hidePeekImmediate,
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
  const { projectTree, botView, effectiveDevice } = view
  const handleReorderManualOrder = useCallback(
    (request: Omit<MinimalSidebarReorderRequest, 'query'>) => {
      const scoped = new Set(
        scopedMinimalSidebarOrderKeys(request.group, projectTree, botView, effectiveDevice)
      )
      reorderMinimalSidebarManualOrder({
        ...request,
        query,
        visibleKeys: request.visibleKeys.filter((key) => scoped.has(key))
      })
    },
    [botView, effectiveDevice, projectTree, query]
  )
  const { handleSettleRow } = actions
  const handleDragSettleRow = useCallback(
    (row: MinimalSidebarRow) => (hasSearchQuery ? Promise.resolve(false) : handleSettleRow(row)),
    [handleSettleRow, hasSearchQuery]
  )

  return {
    liveCache,
    prefs,
    query,
    hasSearchQuery,
    botsInDeviceScope: view.botsInDeviceScope,
    subscriptionBots: view.subscriptionBots,
    devices: data.devices,
    hiddenDevices: data.hiddenDevices,
    now: data.now,
    effectiveDevice: view.effectiveDevice,
    scopedSessionCounts: view.scopedSessionCounts,
    scopedBotCounts: view.scopedBotCounts,
    scopedCounts: view.scopedCounts,
    readyToSettleCount: view.readyToSettleCount,
    projectTree: view.projectTree,
    botView: view.botView,
    archiveDrawerOpen: view.archiveDrawerOpen,
    settledBotChatsOpen: view.settledBotChatsOpen,
    inactiveDrawerOpen: view.inactiveDrawerOpen,
    itemsSubscribedBotKeys: view.itemsSubscribedBotKeys,
    chatSubscribedBotKeys: view.chatSubscribedBotKeys,
    expandedBotKeys: view.expandedBotKeys,
    peekControls,
    ...modals,
    ...actions,
    handleReorderManualOrder,
    handleDragSettleRow,
    menuActions
  }
}
