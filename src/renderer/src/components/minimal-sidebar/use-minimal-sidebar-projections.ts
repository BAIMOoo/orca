import { useEffect, useMemo } from 'react'
import { buildBotViewGroups, summarizeStatusCounts } from './minimal-sidebar-model'
import {
  collectMinimalSidebarVisibleRowIds,
  resolveDefaultOpenBotKey
} from './minimal-sidebar-bot-groups'
import {
  resolveMinimalSidebarSettledDrawerForceBotKeys,
  sumBotGroupStatusCounts
} from './minimal-sidebar-bot-subscriptions-plan'
import {
  collectMinimalSidebarOrderInventory,
  scopeMinimalSidebarBotView,
  withMinimalSidebarPersonalSessions
} from './minimal-sidebar-dual-views'
import { registerMinimalSidebarManualOrder } from './minimal-sidebar-prefs'
import { buildProjectTreeView } from './minimal-sidebar-project-tree'
import { countMinimalSidebarReadyToSettle } from './minimal-sidebar-settlement'
import { buildMinimalSidebarWorkingView } from './minimal-sidebar-working-view'
import type { MinimalSidebarData } from './use-minimal-sidebar-data'
import { useMinimalSidebarSubscriptionPlan } from './use-minimal-sidebar-subscription-plan'
import { useMinimalSidebarHeldCloseRows } from './use-minimal-sidebar-closed-sessions'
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
  const { sessionRows, botRows } = useMinimalSidebarHeldCloseRows(
    data.sessionRows,
    data.botRows,
    data.liveChatBotKeys
  )

  const { effectiveDevice } = data

  const botsInDeviceScope = useMemo(
    () =>
      effectiveDevice === 'all'
        ? data.bots
        : data.bots.filter((bot) => bot.hostId === effectiveDevice),
    [data.bots, effectiveDevice]
  )
  const scopedBotRows = useMemo(
    () =>
      effectiveDevice === 'all' ? botRows : botRows.filter((row) => row.hostId === effectiveDevice),
    [botRows, effectiveDevice]
  )

  const allBotView = useMemo(
    () =>
      buildBotViewGroups(data.bots, botRows, {
        activeDevice: 'all',
        query: '',
        now: data.now,
        settlement,
        unassignedItemsByBotKey: data.unassignedItemsByBotKey,
        persistedSettledBotChats: prefs.settledBotChats,
        freshChatBotKeys: data.freshChatBotKeys,
        manualOrder: prefs.manualOrder
      }),
    [
      data.bots,
      botRows,
      data.now,
      settlement,
      data.unassignedItemsByBotKey,
      prefs.settledBotChats,
      data.freshChatBotKeys,
      prefs.manualOrder
    ]
  )
  const baselineBotView = useMemo(
    () => scopeMinimalSidebarBotView(allBotView, effectiveDevice),
    [allBotView, effectiveDevice]
  )

  const treeInput = useMemo(
    () => ({
      catalog: data.catalog,
      sessionRows,
      botRows,
      bots: data.bots,
      boundProjectKeysByBotKey: data.boundProjectKeysByBotKey,
      botProjectBindingsByBotKey: data.botProjectBindingsByBotKey,
      closedSessions: data.closedSessions,
      allOpenSessionKeys: data.allOpenSessionKeys,
      excludedWorktreeIdentities: data.botWorkerWorktreeIdentities,
      hostLabels: data.hostLabels,
      deviceAliases: prefs.deviceAliases,
      localDeviceLabel: data.localDeviceLabel,
      now: data.now,
      settlement,
      manualOrder: prefs.manualOrder
    }),
    [
      data.catalog,
      sessionRows,
      botRows,
      data.bots,
      data.boundProjectKeysByBotKey,
      data.botProjectBindingsByBotKey,
      data.closedSessions,
      data.allOpenSessionKeys,
      data.botWorkerWorktreeIdentities,
      data.hostLabels,
      prefs.deviceAliases,
      data.localDeviceLabel,
      data.now,
      settlement,
      prefs.manualOrder
    ]
  )
  const allProjectTree = useMemo(
    () =>
      buildProjectTreeView({
        ...treeInput,
        activeDevice: 'all',
        query: '',
        projectedBots: allBotView
      }),
    [treeInput, allBotView]
  )
  const projectTree = useMemo(
    () =>
      effectiveDevice === 'all' && !hasSearchQuery
        ? allProjectTree
        : buildProjectTreeView({
            ...treeInput,
            activeDevice: effectiveDevice,
            query,
            projectedBots: baselineBotView
          }),
    [allProjectTree, treeInput, effectiveDevice, query, hasSearchQuery, baselineBotView]
  )

  useEffect(() => {
    registerMinimalSidebarManualOrder(
      collectMinimalSidebarOrderInventory(allProjectTree, allBotView)
    )
  }, [allBotView, allProjectTree])

  const botView = useMemo(() => {
    const visibleBotView = hasSearchQuery
      ? buildBotViewGroups(data.bots, scopedBotRows, {
          activeDevice: effectiveDevice,
          query,
          now: data.now,
          settlement,
          unassignedItemsByBotKey: data.unassignedItemsByBotKey,
          persistedSettledBotChats: prefs.settledBotChats,
          freshChatBotKeys: data.freshChatBotKeys,
          manualOrder: prefs.manualOrder
        })
      : baselineBotView
    return withMinimalSidebarPersonalSessions(visibleBotView, projectTree, query, prefs.manualOrder)
  }, [
    data.bots,
    scopedBotRows,
    effectiveDevice,
    query,
    hasSearchQuery,
    data.now,
    settlement,
    data.unassignedItemsByBotKey,
    prefs.settledBotChats,
    data.freshChatBotKeys,
    prefs.manualOrder,
    baselineBotView,
    projectTree
  ])

  // allScopedActiveRows is built before the project tree applies its query.
  const workingView = useMemo(
    () => buildMinimalSidebarWorkingView({ projectTree, baselineBotView, query }),
    [projectTree, baselineBotView, query]
  )

  const scopedSessionCounts = useMemo(
    () => summarizeStatusCounts(projectTree.allScopedActiveRows, settlement, { projected: true }),
    [projectTree.allScopedActiveRows, settlement]
  )
  const scopedBotCounts = useMemo(
    () => sumBotGroupStatusCounts(baselineBotView.groups),
    [baselineBotView.groups]
  )
  const readyToSettleCount = useMemo(
    () => countMinimalSidebarReadyToSettle(projectTree.allScopedActiveRows),
    [projectTree.allScopedActiveRows]
  )
  const scopedCounts = useMemo<MinimalStatusCounts>(() => {
    const manual = summarizeStatusCounts(projectTree.personalProjectSessions, settlement)
    const needsYou = manual.needsYou + scopedBotCounts.needsYou
    const failed = manual.failed + scopedBotCounts.failed
    const working = manual.working + scopedBotCounts.working
    const doneUnread = readyToSettleCount
    return { needsYou, failed, working, doneUnread, urgent: needsYou + failed + doneUnread }
  }, [projectTree.personalProjectSessions, scopedBotCounts, settlement, readyToSettleCount])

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
    prefs.folds.settledBotChats || (hasSearchQuery && botView.settledRows.length > 0)
  const inactiveDrawerOpen =
    prefs.folds.inactiveBots || (hasSearchQuery && botView.inactiveGroups.length > 0)

  const isFilterAutoExpandActive = prefs.view === 'bots' && hasSearchQuery
  const { itemsSubscribedBotKeys, expandedBotKeys } = useMinimalSidebarSubscriptionPlan({
    allBots: data.bots,
    botsInDeviceScope,
    effectiveDevice,
    prefs: { ...prefs, fuseProjectBots: false },
    hasSearchQuery,
    query,
    catalog: data.catalog,
    boundProjectKeysByBotKey: data.boundProjectKeysByBotKey,
    botGroups: botView.groups,
    inactiveBotKeys,
    defaultOpenBotKey,
    effectiveFilterCollapsedKeys: isFilterAutoExpandActive
      ? activeFilterCollapsedKeys
      : EMPTY_STRING_SET
  })
  const chatSubscribedBotKeys = useMemo(
    () => resolveMinimalSidebarSettledDrawerForceBotKeys(data.bots),
    [data.bots]
  )

  const visibleRowIds = useMemo(() => {
    if (prefs.view === 'working') {
      return new Set(workingView.sections.flatMap(({ entries }) => entries.map(({ id }) => id)))
    }
    const ids = new Set(
      collectMinimalSidebarVisibleRowIds({
        view: prefs.view,
        folds: prefs.folds,
        query,
        projects: projectTree.projects,
        settledSessions: projectTree.settledRows,
        archiveDrawerOpen,
        activeGroups: botView.activeGroups,
        settledTopicChats: botView.settledRows,
        settledBotChatsOpen,
        inactiveGroups: botView.inactiveGroups,
        inactiveDrawerOpen,
        expandedBotKeys
      })
    )
    const fallback = prefs.view === 'status' ? 'unboundBotSessions' : 'personalProjectSessions'
    if (hasSearchQuery || prefs.folds[fallback]) {
      const rows =
        prefs.view === 'status' ? projectTree.unboundBotSessions : botView.personalProjectSessions
      for (const row of rows) {
        ids.add(row.id)
      }
    }
    return ids
  }, [
    prefs.view,
    prefs.folds,
    hasSearchQuery,
    query,
    projectTree,
    archiveDrawerOpen,
    botView,
    settledBotChatsOpen,
    inactiveDrawerOpen,
    expandedBotKeys,
    workingView
  ])

  return {
    effectiveDevice,
    botsInDeviceScope,
    subscriptionBots: data.bots,
    scopedBotRows,
    projectTree,
    botView,
    workingView,
    scopedSessionCounts,
    scopedBotCounts,
    scopedCounts,
    readyToSettleCount,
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
