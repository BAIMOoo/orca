import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useAppStore } from '@/store/index'
import {
  collectResurfacedSettlementKeys,
  minimalSidebarRowSettlementKey
} from './minimal-sidebar-model'
import {
  buildSettledBotChatMetaEntry,
  recordMinimalSidebarSettledBotChats,
  resurfaceMinimalSidebarRows,
  syncMinimalSidebarOpenSettledKeys,
  useMinimalSidebarPrefs
} from './minimal-sidebar-prefs'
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
    activeDevice: prefs.activeDevice,
    deviceAliases: prefs.deviceAliases,
    hiddenHostIds: prefs.hiddenHostIds,
    unhiddenHostIds: prefs.unhiddenHostIds,
    storedClosedSessions: prefs.closedSessions,
    loadAiVaultClosed: prefs.folds.archive || hasSearchQuery,
    deletedSessionKeysRef,
    deletedSessionKeys
  })

  const hydrationSucceeded = useAppStore((s) => s.hydrationSucceeded)
  const hasLoadedWorkspaces = data.catalog.length > 0 || data.bots.length > 0
  const prevOpenRowSettlementKeysRef = useRef<ReadonlySet<string>>(new Set())

  const allLiveRows = useMemo(
    () => [...data.sessionRows, ...data.botRows],
    [data.sessionRows, data.botRows]
  )
  const openRowSettlementKeys = useMemo<ReadonlySet<string>>(
    () => new Set(allLiveRows.map((row) => minimalSidebarRowSettlementKey(row))),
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
    const prevOpen = prevOpenRowSettlementKeysRef.current
    prevOpenRowSettlementKeysRef.current = openRowSettlementKeys
    if (prefs.openSettledKeys.length === 0) {
      return
    }
    // Never wipe persisted openSettledKeys during an unhydrated/empty cold-start frame before tabs hydrate (B27).
    if (hydrationSucceeded && hasLoadedWorkspaces) {
      syncMinimalSidebarOpenSettledKeys(openRowSettlementKeys)
      return
    }
    const explicitlyClosedKeys: string[] = []
    for (const key of prevOpen) {
      if (!openRowSettlementKeys.has(key)) {
        explicitlyClosedKeys.push(key)
      }
    }
    if (explicitlyClosedKeys.length > 0) {
      syncMinimalSidebarOpenSettledKeys(openRowSettlementKeys, new Set(explicitlyClosedKeys))
    }
  }, [hasLoadedWorkspaces, hydrationSucceeded, openRowSettlementKeys, prefs.openSettledKeys.length])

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

  const peekContextKey = `${prefs.view}\u0000${view.effectiveDevice}\u0000${query}\u0000${prefs.fuseProjectBots ? '1' : '0'}`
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
    menuActions
  }
}
