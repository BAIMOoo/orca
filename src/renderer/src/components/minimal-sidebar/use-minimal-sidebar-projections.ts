import { useMemo } from 'react'
import { KEPT_ITEM_LISTS } from '@/components/bots/items/use-bot-items'
import { buildBotViewGroups, summarizeStatusCounts } from './minimal-sidebar-model'
import {
  collectMinimalSidebarVisibleRowIds,
  resolveDefaultOpenBotKey,
  resolveMinimalSidebarExpandedBotKeys,
  resolveMinimalSidebarItemSubscribedBotKeys,
  resolveMinimalSidebarSubscribedBotKeys
} from './minimal-sidebar-bot-groups'
import { sumBotGroupStatusCounts } from './minimal-sidebar-bot-subscriptions-plan'
import { buildProjectTreeView } from './minimal-sidebar-project-tree'
import type { MinimalSidebarData } from './use-minimal-sidebar-data'
import type {
  MinimalSidebarPrefs,
  MinimalSidebarSettlementMaps,
  MinimalStatusCounts
} from './minimal-sidebar-types'

const EMPTY_STRING_SET: ReadonlySet<string> = new Set()

export function useMinimalSidebarProjections(input: {
  readonly data: MinimalSidebarData
  readonly prefs: MinimalSidebarPrefs
  readonly settlement: MinimalSidebarSettlementMaps
  readonly query: string
  readonly hasSearchQuery: boolean
  readonly activeFilterCollapsedKeys: ReadonlySet<string>
}) {
  const { data, prefs, settlement, query, hasSearchQuery, activeFilterCollapsedKeys } = input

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
        botProjectBindingsByBotKey: data.botProjectBindingsByBotKey,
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
      data.botProjectBindingsByBotKey,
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
        settlement,
        unassignedItemsByBotKey: data.unassignedItemsByBotKey
      }),
    [data.bots, scopedBotRows, effectiveDevice, data.now, settlement, data.unassignedItemsByBotKey]
  )
  const botView = useMemo(
    () =>
      buildBotViewGroups(data.bots, scopedBotRows, {
        activeDevice: effectiveDevice,
        query,
        now: data.now,
        settlement,
        unassignedItemsByBotKey: data.unassignedItemsByBotKey
      }),
    [
      data.bots,
      scopedBotRows,
      effectiveDevice,
      query,
      data.now,
      settlement,
      data.unassignedItemsByBotKey
    ]
  )

  const scopedSessionCounts = useMemo(
    () => summarizeStatusCounts(projectTree.allScopedActiveRows, settlement),
    [projectTree.allScopedActiveRows, settlement]
  )
  const scopedBotCounts = useMemo(
    () => sumBotGroupStatusCounts(baselineBotView.groups),
    [baselineBotView.groups]
  )
  const scopedCounts = useMemo<MinimalStatusCounts>(() => {
    const manualOnly = projectTree.allScopedActiveRows.filter((row) => !row.isFusedBot)
    const manual = summarizeStatusCounts(manualOnly, settlement)
    const needsYou = manual.needsYou + scopedBotCounts.needsYou
    const failed = manual.failed + scopedBotCounts.failed
    const working = manual.working + scopedBotCounts.working
    const doneUnread = manual.doneUnread + scopedBotCounts.doneUnread
    return { needsYou, failed, working, doneUnread, urgent: needsYou + failed + doneUnread }
  }, [projectTree.allScopedActiveRows, scopedBotCounts, settlement])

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
    prefs.folds.inactiveBots || (hasSearchQuery && botView.inactiveGroups.length > 0)

  const isFilterAutoExpandActive = prefs.view === 'bots' && hasSearchQuery
  const effectiveFilterCollapsedKeys = isFilterAutoExpandActive
    ? activeFilterCollapsedKeys
    : EMPTY_STRING_SET

  const itemsSubscribedBotKeys = useMemo(
    () => resolveMinimalSidebarItemSubscribedBotKeys(botsInDeviceScope),
    [botsInDeviceScope]
  )
  const forceSubscribedBotKeys = useMemo<ReadonlySet<string>>(() => {
    if (prefs.view === 'status' && prefs.fuseProjectBots) {
      return new Set(data.boundProjectKeysByBotKey.keys())
    }
    if (prefs.view === 'bots' && (prefs.folds.settledBotChats || hasSearchQuery)) {
      return resolveMinimalSidebarItemSubscribedBotKeys(botsInDeviceScope, KEPT_ITEM_LISTS)
    }
    return EMPTY_STRING_SET
  }, [
    botsInDeviceScope,
    data.boundProjectKeysByBotKey,
    hasSearchQuery,
    prefs.folds.settledBotChats,
    prefs.fuseProjectBots,
    prefs.view
  ])

  const userOpenBotKeys = useMemo(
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
  const chatSubscribedBotKeys = useMemo(
    () =>
      resolveMinimalSidebarSubscribedBotKeys({
        botsInDeviceScope,
        inactiveBotKeys,
        inactiveDrawerOpen: prefs.folds.inactiveBots,
        folds: prefs.folds,
        defaultOpenBotKey,
        filterCollapsedBotKeys: effectiveFilterCollapsedKeys,
        forceSubscribedBotKeys
      }),
    [
      botsInDeviceScope,
      inactiveBotKeys,
      prefs.folds,
      defaultOpenBotKey,
      effectiveFilterCollapsedKeys,
      forceSubscribedBotKeys
    ]
  )
  const expandedBotKeys = useMemo(
    () =>
      resolveMinimalSidebarExpandedBotKeys({
        subscribedBotKeys: userOpenBotKeys,
        groups: botView.groups,
        view: prefs.view,
        query,
        filterCollapsedBotKeys: effectiveFilterCollapsedKeys
      }),
    [userOpenBotKeys, botView.groups, prefs.view, query, effectiveFilterCollapsedKeys]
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

  return {
    effectiveDevice,
    botsInDeviceScope,
    scopedBotRows,
    projectTree,
    botView,
    scopedSessionCounts,
    scopedBotCounts,
    scopedCounts,
    inactiveBotKeys,
    defaultOpenBotKey,
    archiveDrawerOpen,
    settledBotChatsOpen,
    inactiveDrawerOpen,
    isFilterAutoExpandActive,
    itemsSubscribedBotKeys,
    chatSubscribedBotKeys,
    expandedBotKeys,
    visibleRowIds
  }
}
