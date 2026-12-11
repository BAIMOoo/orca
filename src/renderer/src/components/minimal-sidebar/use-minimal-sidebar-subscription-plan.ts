import { useMemo } from 'react'
import {
  resolveMinimalSidebarExpandedBotKeys,
  resolveMinimalSidebarItemSubscribedBotKeys,
  resolveMinimalSidebarSubscribedBotKeys
} from './minimal-sidebar-bot-groups'
import {
  resolveMinimalSidebarForceSubscribedBotKeys,
  resolveMinimalSidebarSubscriptionBots
} from './minimal-sidebar-bot-subscriptions-plan'
import type { MinimalSidebarProjectDescriptor } from './minimal-sidebar-project-catalog'
import type {
  MinimalSidebarBotGroup,
  MinimalSidebarBotSummary,
  MinimalSidebarDeviceScope,
  MinimalSidebarPrefs
} from './minimal-sidebar-types'

export function useMinimalSidebarSubscriptionPlan(input: {
  readonly allBots: readonly MinimalSidebarBotSummary[]
  readonly botsInDeviceScope: readonly MinimalSidebarBotSummary[]
  readonly effectiveDevice: MinimalSidebarDeviceScope
  readonly prefs: MinimalSidebarPrefs
  readonly hasSearchQuery: boolean
  readonly query: string
  readonly catalog: readonly MinimalSidebarProjectDescriptor[]
  readonly boundProjectKeysByBotKey: ReadonlyMap<string, readonly string[]>
  readonly botGroups: readonly MinimalSidebarBotGroup[]
  readonly inactiveBotKeys: ReadonlySet<string>
  readonly defaultOpenBotKey: string | null
  readonly effectiveFilterCollapsedKeys: ReadonlySet<string>
}) {
  const {
    allBots,
    botsInDeviceScope,
    effectiveDevice,
    prefs,
    hasSearchQuery,
    query,
    catalog,
    boundProjectKeysByBotKey,
    botGroups,
    inactiveBotKeys,
    defaultOpenBotKey,
    effectiveFilterCollapsedKeys
  } = input

  const subscriptionBots = useMemo(
    () =>
      resolveMinimalSidebarSubscriptionBots({
        allBots,
        botsInDeviceScope,
        activeDevice: effectiveDevice,
        view: prefs.view,
        fuseProjectBots: prefs.fuseProjectBots,
        catalog,
        boundProjectKeysByBotKey
      }),
    [
      allBots,
      botsInDeviceScope,
      effectiveDevice,
      prefs.view,
      prefs.fuseProjectBots,
      catalog,
      boundProjectKeysByBotKey
    ]
  )

  const itemsSubscribedBotKeys = useMemo(
    () => resolveMinimalSidebarItemSubscribedBotKeys(subscriptionBots),
    [subscriptionBots]
  )

  const forcePlan = useMemo(
    () =>
      resolveMinimalSidebarForceSubscribedBotKeys({
        view: prefs.view,
        fuseProjectBots: prefs.fuseProjectBots,
        settledBotChatsOpen: prefs.folds.settledBotChats,
        hasSearchQuery,
        botsInDeviceScope,
        subscriptionBots,
        boundProjectKeysByBotKey
      }),
    [
      prefs.view,
      prefs.fuseProjectBots,
      prefs.folds.settledBotChats,
      hasSearchQuery,
      botsInDeviceScope,
      subscriptionBots,
      boundProjectKeysByBotKey
    ]
  )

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
        botsInDeviceScope: subscriptionBots,
        inactiveBotKeys,
        inactiveDrawerOpen: prefs.folds.inactiveBots,
        folds: prefs.folds,
        defaultOpenBotKey,
        filterCollapsedBotKeys: effectiveFilterCollapsedKeys,
        forceSubscribedBotKeys: forcePlan.keys,
        allowPausedForceSubscribe: forcePlan.allowPaused
      }),
    [
      subscriptionBots,
      inactiveBotKeys,
      prefs.folds,
      defaultOpenBotKey,
      effectiveFilterCollapsedKeys,
      forcePlan
    ]
  )

  const expandedBotKeys = useMemo(
    () =>
      resolveMinimalSidebarExpandedBotKeys({
        subscribedBotKeys: userOpenBotKeys,
        groups: botGroups,
        view: prefs.view,
        query,
        filterCollapsedBotKeys: effectiveFilterCollapsedKeys
      }),
    [userOpenBotKeys, botGroups, prefs.view, query, effectiveFilterCollapsedKeys]
  )

  return {
    subscriptionBots,
    itemsSubscribedBotKeys,
    chatSubscribedBotKeys,
    expandedBotKeys
  }
}
