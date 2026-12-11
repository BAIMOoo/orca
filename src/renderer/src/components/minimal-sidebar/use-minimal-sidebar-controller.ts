import { useEffect, useMemo, useState, type RefObject } from 'react'
import {
  buildBotViewGroups,
  collectResurfacedSettlementKeys,
  summarizeStatusCounts
} from './minimal-sidebar-model'
import {
  collectMinimalSidebarVisibleRowIds,
  resolveDefaultOpenBotKey,
  resolveMinimalSidebarExpandedBotKeys,
  resolveMinimalSidebarItemSubscribedBotKeys,
  resolveMinimalSidebarSubscribedBotKeys
} from './minimal-sidebar-bot-groups'
import { resurfaceMinimalSidebarRows, useMinimalSidebarPrefs } from './minimal-sidebar-prefs'
import { buildProjectTreeView } from './minimal-sidebar-project-tree'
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

const EMPTY_STRING_SET: ReadonlySet<string> = new Set()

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
    deviceAliases: prefs.deviceAliases,
    hiddenHostIds: prefs.hiddenHostIds,
    unhiddenHostIds: prefs.unhiddenHostIds,
    storedClosedSessions: prefs.closedSessions,
    loadAiVaultClosed: prefs.folds.archive || hasSearchQuery,
    deletedSessionKeysRef,
    deletedSessionKeys
  })

  const allLiveRows = useMemo(
    () => [...data.sessionRows, ...data.botRows],
    [data.sessionRows, data.botRows]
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

  const effectiveDevice = useMemo(() => {
    if (prefs.activeDevice === 'all') {
      return 'all' as const
    }
    return data.devices.some((device) => device.id === prefs.activeDevice)
      ? prefs.activeDevice
      : 'all'
  }, [data.devices, prefs.activeDevice])

  const botsInDeviceScope = useMemo(
    () =>
      effectiveDevice === 'all'
        ? data.bots
        : data.bots.filter((bot) => bot.hostId === effectiveDevice),
    [data.bots, effectiveDevice]
  )
  const scopedBotRows = useMemo(
    () =>
      effectiveDevice === 'all'
        ? data.botRows
        : data.botRows.filter((row) => row.hostId === effectiveDevice),
    [data.botRows, effectiveDevice]
  )

  const projectTree = useMemo(
    () =>
      buildProjectTreeView({
        catalog: data.catalog,
        sessionRows: data.sessionRows,
        botRows: data.botRows,
        bots: data.bots,
        boundProjectKeysByBotKey: data.boundProjectKeysByBotKey,
        closedSessions: data.closedSessions,
        hostLabels: data.hostLabels,
        deviceAliases: prefs.deviceAliases,
        localDeviceLabel: data.localDeviceLabel,
        activeDevice: effectiveDevice,
        fuseProjectBots: prefs.fuseProjectBots,
        query,
        now: data.now,
        settlement
      }),
    [
      data.catalog,
      data.sessionRows,
      data.botRows,
      data.bots,
      data.boundProjectKeysByBotKey,
      data.closedSessions,
      data.hostLabels,
      prefs.deviceAliases,
      data.localDeviceLabel,
      effectiveDevice,
      prefs.fuseProjectBots,
      query,
      data.now,
      settlement
    ]
  )

  const baselineBotView = useMemo(
    () =>
      buildBotViewGroups(data.bots, scopedBotRows, {
        activeDevice: effectiveDevice,
        query: '',
        now: data.now,
        settlement
      }),
    [data.bots, scopedBotRows, effectiveDevice, data.now, settlement]
  )
  const botView = useMemo(
    () =>
      buildBotViewGroups(data.bots, scopedBotRows, {
        activeDevice: effectiveDevice,
        query,
        now: data.now,
        settlement
      }),
    [data.bots, scopedBotRows, effectiveDevice, query, data.now, settlement]
  )

  const scopedSessionCounts = useMemo(
    () => summarizeStatusCounts(projectTree.allScopedActiveRows, settlement),
    [projectTree.allScopedActiveRows, settlement]
  )
  const scopedBotCounts = useMemo(
    () => summarizeStatusCounts(scopedBotRows, settlement),
    [scopedBotRows, settlement]
  )
  const scopedCounts = useMemo(
    () => summarizeStatusCounts([...projectTree.allScopedActiveRows, ...scopedBotRows], settlement),
    [projectTree.allScopedActiveRows, scopedBotRows, settlement]
  )

  const inactiveBotKeys = useMemo<ReadonlySet<string>>(
    () => new Set(baselineBotView.inactiveGroups.map((group) => group.bot.botKey)),
    [baselineBotView.inactiveGroups]
  )
  const defaultOpenBotKey = useMemo(
    () => resolveDefaultOpenBotKey(baselineBotView.activeGroups),
    [baselineBotView.activeGroups]
  )

  const archiveDrawerOpen =
    prefs.folds.archive || (hasSearchQuery && projectTree.settledRows.length > 0)
  const settledBotChatsOpen =
    prefs.folds.settledBotChats || (hasSearchQuery && botView.settledTopicChats.length > 0)
  const inactiveDrawerOpen =
    botView.inactiveGroups.length > 0 && (prefs.folds.inactiveBots || hasSearchQuery)

  const isFilterAutoExpandActive = prefs.view === 'bots' && hasSearchQuery
  const effectiveFilterCollapsedKeys = isFilterAutoExpandActive
    ? activeFilterCollapsedKeys
    : EMPTY_STRING_SET

  const itemsSubscribedBotKeys = useMemo(
    () => resolveMinimalSidebarItemSubscribedBotKeys(botsInDeviceScope),
    [botsInDeviceScope]
  )
  const fusedBotKeys = useMemo<ReadonlySet<string>>(() => {
    if (!prefs.fuseProjectBots || prefs.view !== 'status') {
      return EMPTY_STRING_SET
    }
    return new Set(data.boundProjectKeysByBotKey.keys())
  }, [data.boundProjectKeysByBotKey, prefs.fuseProjectBots, prefs.view])

  const chatSubscribedBotKeys = useMemo(
    () =>
      resolveMinimalSidebarSubscribedBotKeys({
        botsInDeviceScope,
        inactiveBotKeys,
        inactiveDrawerOpen: prefs.folds.inactiveBots,
        folds: prefs.folds,
        defaultOpenBotKey,
        filterCollapsedBotKeys: effectiveFilterCollapsedKeys,
        forceSubscribedBotKeys: fusedBotKeys
      }),
    [
      botsInDeviceScope,
      inactiveBotKeys,
      prefs.folds,
      defaultOpenBotKey,
      effectiveFilterCollapsedKeys,
      fusedBotKeys
    ]
  )
  const expandedBotKeys = useMemo(
    () =>
      resolveMinimalSidebarExpandedBotKeys({
        subscribedBotKeys: chatSubscribedBotKeys,
        groups: botView.groups,
        view: prefs.view,
        query,
        filterCollapsedBotKeys: effectiveFilterCollapsedKeys
      }),
    [chatSubscribedBotKeys, botView.groups, prefs.view, query, effectiveFilterCollapsedKeys]
  )

  const visibleRowIds = useMemo(
    () =>
      collectMinimalSidebarVisibleRowIds({
        view: prefs.view,
        folds: prefs.folds,
        query,
        projects: projectTree.projects,
        settledSessions: projectTree.settledRows,
        archiveDrawerOpen,
        activeGroups: botView.activeGroups,
        settledTopicChats: botView.settledTopicChats,
        settledBotChatsOpen,
        inactiveGroups: botView.inactiveGroups,
        inactiveDrawerOpen,
        expandedBotKeys
      }),
    [
      prefs.view,
      prefs.folds,
      query,
      projectTree,
      archiveDrawerOpen,
      botView,
      settledBotChatsOpen,
      inactiveDrawerOpen,
      expandedBotKeys
    ]
  )

  const peekContextKey = `${prefs.view}\u0000${effectiveDevice}\u0000${query}\u0000${prefs.fuseProjectBots ? '1' : '0'}`
  const peekControls = useMinimalSidebarPeek(rootRef, { contextKey: peekContextKey, visibleRowIds })

  const actions = useMinimalSidebarActions({
    onOpenTarget,
    hidePeekImmediate: peekControls.hidePeekImmediate,
    liveCache,
    scopedBotRows,
    inactiveBotKeys,
    inactiveBotsFoldOpen: prefs.folds.inactiveBots,
    defaultOpenBotKey,
    isFilterAutoExpandActive,
    setFilterBotCollapsed,
    setQuery
  })

  const menuActions = useMinimalSidebarMenuActions({
    liveCache,
    hidePeekImmediate: peekControls.hidePeekImmediate,
    onMarkSessionDeleted: handleMarkSessionDeleted,
    onOpenNewBotDialog: () => modals.setNewBotOpen(true),
    onOpenHiddenDevicesDialog: () => modals.setHiddenDevicesOpen(true),
    onShareBot: (bot) => modals.setSharingBot(bot)
  })

  return {
    liveCache,
    prefs,
    query,
    hasSearchQuery,
    botsInDeviceScope,
    devices: data.devices,
    hiddenDevices: data.hiddenDevices,
    now: data.now,
    effectiveDevice,
    scopedSessionCounts,
    scopedBotCounts,
    scopedCounts,
    projectTree,
    botView,
    archiveDrawerOpen,
    settledBotChatsOpen,
    inactiveDrawerOpen,
    itemsSubscribedBotKeys,
    chatSubscribedBotKeys,
    expandedBotKeys,
    peekControls,
    ...modals,
    ...actions,
    menuActions
  }
}
