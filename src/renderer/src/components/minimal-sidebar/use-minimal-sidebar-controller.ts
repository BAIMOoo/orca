import { useCallback, useEffect, useMemo, useState, type RefObject } from 'react'
import { useAppStore } from '@/store/index'
import { selectWorkspaceListOpen } from '@/components/app-rail/app-rail-layout'
import {
  buildBotViewGroups,
  buildStatusViewBuckets,
  collectResurfacedSettlementKeys,
  filterMinimalSidebarRows,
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
import { canHandleMinimalSidebarSlashShortcut } from './minimal-sidebar-search'
import { createMinimalSidebarLiveBotCache } from './MinimalSidebarBotSubscriptions'
import { useMinimalSidebarActions } from './use-minimal-sidebar-actions'
import { useMinimalSidebarData } from './use-minimal-sidebar-data'
import { useMinimalSidebarPeek } from './use-minimal-sidebar-peek'

const EMPTY_STRING_SET: ReadonlySet<string> = new Set()

export function useMinimalSidebarController(
  onOpenTarget: () => void,
  rootRef: RefObject<HTMLDivElement | null>,
  searchInputRef: RefObject<HTMLInputElement | null>
) {
  const workspaceListOpen = useAppStore(selectWorkspaceListOpen)
  const prefs = useMinimalSidebarPrefs()
  const [query, setQuery] = useState('')
  const [liveCache] = useState(createMinimalSidebarLiveBotCache)
  const filterCollapseKey = `${query.trim()}\u0000${prefs.onlyAttention ? '1' : '0'}`
  const [filterCollapsed, setFilterCollapsed] = useState<{
    readonly filterKey: string
    readonly botKeys: readonly string[]
  }>(() => ({ filterKey: '', botKeys: [] }))

  const activeFilterCollapsedKeys = useMemo<ReadonlySet<string>>(
    () =>
      filterCollapsed.filterKey === filterCollapseKey && filterCollapsed.botKeys.length > 0
        ? new Set(filterCollapsed.botKeys)
        : EMPTY_STRING_SET,
    [filterCollapsed, filterCollapseKey]
  )

  const setFilterBotCollapsed = useCallback(
    (botKey: string, collapsed: boolean) => {
      setFilterCollapsed((current) => {
        const prev = current.filterKey === filterCollapseKey ? current.botKeys : []
        const next = collapsed
          ? prev.includes(botKey)
            ? prev
            : [...prev, botKey]
          : prev.filter((key) => key !== botKey)
        return { filterKey: filterCollapseKey, botKeys: next }
      })
    },
    [filterCollapseKey]
  )

  const settlement = useMemo(
    () => ({ unsettledRows: prefs.unsettledRows, settledRows: prefs.settledRows }),
    [prefs.unsettledRows, prefs.settledRows]
  )
  const { bots, rows, devices, now } = useMinimalSidebarData(liveCache, settlement)

  const resurfacedRows = useMemo(
    () => collectResurfacedSettlementKeys(rows, prefs.settledRows),
    [rows, prefs.settledRows]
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
    return devices.some((device) => device.id === prefs.activeDevice) ? prefs.activeDevice : 'all'
  }, [devices, prefs.activeDevice])

  const botsInDeviceScope = useMemo(
    () => (effectiveDevice === 'all' ? bots : bots.filter((bot) => bot.hostId === effectiveDevice)),
    [bots, effectiveDevice]
  )
  const scopedAllRows = useMemo(
    () => (effectiveDevice === 'all' ? rows : rows.filter((row) => row.hostId === effectiveDevice)),
    [rows, effectiveDevice]
  )
  const scopedCounts = useMemo(
    () => summarizeStatusCounts(scopedAllRows, settlement),
    [scopedAllRows, settlement]
  )

  const hasSearchQuery = query.trim().length > 0
  const filteredRows = useMemo(
    () =>
      filterMinimalSidebarRows(rows, {
        activeDevice: effectiveDevice,
        onlyAttention: prefs.onlyAttention,
        query,
        ...settlement
      }),
    [rows, effectiveDevice, prefs.onlyAttention, query, settlement]
  )
  const statusBuckets = useMemo(
    () =>
      buildStatusViewBuckets(filteredRows, {
        query,
        showTempWorktrees: prefs.showTempWorktrees,
        ...settlement
      }),
    [filteredRows, query, prefs.showTempWorktrees, settlement]
  )

  // Stable across search & onlyAttention toggles so typing never churns RPC subscriptions.
  const baselineBotView = useMemo(
    () =>
      buildBotViewGroups(bots, scopedAllRows, scopedAllRows, {
        activeDevice: effectiveDevice,
        onlyAttention: false,
        query: '',
        showTempWorktrees: false,
        now,
        settledRows: prefs.settledRows
      }),
    [bots, scopedAllRows, effectiveDevice, now, prefs.settledRows]
  )
  const botView = useMemo(
    () =>
      buildBotViewGroups(bots, scopedAllRows, filteredRows, {
        activeDevice: effectiveDevice,
        onlyAttention: prefs.onlyAttention,
        query,
        showTempWorktrees: prefs.showTempWorktrees,
        now,
        settledRows: prefs.settledRows
      }),
    [
      bots,
      scopedAllRows,
      filteredRows,
      effectiveDevice,
      prefs.onlyAttention,
      query,
      prefs.showTempWorktrees,
      now,
      prefs.settledRows
    ]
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
    !prefs.onlyAttention &&
    (prefs.folds.archive || (hasSearchQuery && statusBuckets.archive.length > 0))
  const inactiveDrawerOpen =
    !prefs.onlyAttention &&
    botView.inactiveGroups.length > 0 &&
    (prefs.folds.inactiveBots || hasSearchQuery)

  const isFilterAutoExpandActive = prefs.view === 'bots' && (hasSearchQuery || prefs.onlyAttention)
  const effectiveFilterCollapsedKeys = isFilterAutoExpandActive
    ? activeFilterCollapsedKeys
    : EMPTY_STRING_SET

  const itemsSubscribedBotKeys = useMemo(
    () => resolveMinimalSidebarItemSubscribedBotKeys(botsInDeviceScope),
    [botsInDeviceScope]
  )
  const chatSubscribedBotKeys = useMemo(
    () =>
      resolveMinimalSidebarSubscribedBotKeys({
        botsInDeviceScope,
        inactiveBotKeys,
        inactiveDrawerOpen: prefs.folds.inactiveBots,
        folds: prefs.folds,
        defaultOpenBotKey,
        filterCollapsedBotKeys: effectiveFilterCollapsedKeys
      }),
    [
      botsInDeviceScope,
      inactiveBotKeys,
      prefs.folds,
      defaultOpenBotKey,
      effectiveFilterCollapsedKeys
    ]
  )
  const expandedBotKeys = useMemo(
    () =>
      resolveMinimalSidebarExpandedBotKeys({
        subscribedBotKeys: chatSubscribedBotKeys,
        groups: botView.groups,
        view: prefs.view,
        query,
        onlyAttention: prefs.onlyAttention,
        filterCollapsedBotKeys: effectiveFilterCollapsedKeys
      }),
    [
      chatSubscribedBotKeys,
      botView.groups,
      prefs.view,
      query,
      prefs.onlyAttention,
      effectiveFilterCollapsedKeys
    ]
  )

  const visibleRowIds = useMemo(
    () =>
      collectMinimalSidebarVisibleRowIds({
        view: prefs.view,
        folds: prefs.folds,
        onlyAttention: prefs.onlyAttention,
        query,
        statusBuckets,
        archiveDrawerOpen,
        activeGroups: botView.activeGroups,
        inactiveGroups: botView.inactiveGroups,
        inactiveDrawerOpen,
        standaloneRows: botView.standaloneRows,
        expandedBotKeys
      }),
    [
      prefs.view,
      prefs.folds,
      prefs.onlyAttention,
      query,
      statusBuckets,
      archiveDrawerOpen,
      botView.activeGroups,
      botView.inactiveGroups,
      inactiveDrawerOpen,
      botView.standaloneRows,
      expandedBotKeys
    ]
  )

  const peekContextKey = `${prefs.view}\u0000${effectiveDevice}\u0000${query}\u0000${prefs.onlyAttention ? '1' : '0'}\u0000${prefs.showTempWorktrees ? '1' : '0'}`
  const peekControls = useMinimalSidebarPeek(rootRef, { contextKey: peekContextKey, visibleRowIds })

  useEffect(() => {
    if (!workspaceListOpen) {
      return
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (canHandleMinimalSidebarSlashShortcut(event, rootRef.current, workspaceListOpen)) {
        event.preventDefault()
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [rootRef, searchInputRef, workspaceListOpen])

  const actions = useMinimalSidebarActions({
    onOpenTarget,
    hidePeekImmediate: peekControls.hidePeekImmediate,
    liveCache,
    scopedAllRows,
    inactiveBotKeys,
    inactiveBotsFoldOpen: prefs.folds.inactiveBots,
    defaultOpenBotKey,
    isFilterAutoExpandActive,
    setFilterBotCollapsed,
    setQuery
  })

  return {
    liveCache,
    prefs,
    query,
    hasSearchQuery,
    botsInDeviceScope,
    devices,
    now,
    effectiveDevice,
    scopedCounts,
    statusBuckets,
    botView,
    archiveDrawerOpen,
    inactiveDrawerOpen,
    itemsSubscribedBotKeys,
    chatSubscribedBotKeys,
    expandedBotKeys,
    peekControls,
    ...actions
  }
}
