import { KEPT_ITEM_LISTS } from '@/components/bots/items/use-bot-items'
import type {
  MinimalSidebarBotGroup,
  MinimalSidebarBotSummary,
  MinimalSidebarFolds,
  MinimalSidebarProject,
  MinimalSidebarRow,
  MinimalSidebarView,
  MinimalStatusCounts
} from './minimal-sidebar-types'

export function sumBotGroupStatusCounts(
  groups: readonly MinimalSidebarBotGroup[]
): MinimalStatusCounts {
  let needsYou = 0
  let failed = 0
  let working = 0
  let doneUnread = 0
  for (const group of groups) {
    needsYou += group.counts.needsYou
    failed += group.counts.failed
    working += group.counts.working
    doneUnread += group.counts.doneUnread
  }
  return { needsYou, failed, working, doneUnread, urgent: needsYou + failed + doneUnread }
}

/**
 * Selects up to `maxCount` online, non-paused bots in device scope for lightweight `['items']` subscriptions.
 * Bots with `listedNeedsOwner > 0` take priority inside the cap; independent of fold state and search query.
 */
export function resolveMinimalSidebarItemSubscribedBotKeys(
  botsInDeviceScope: readonly MinimalSidebarBotSummary[],
  maxCount = KEPT_ITEM_LISTS
): ReadonlySet<string> {
  const eligible = botsInDeviceScope
    .filter((bot) => !bot.offline && !(bot.paused ?? bot.bot.paused))
    .toSorted(
      (left, right) =>
        Number(right.listedNeedsOwner > 0) - Number(left.listedNeedsOwner > 0) ||
        left.sidebarIndex - right.sidebarIndex
    )
  const keys = new Set<string>()
  for (const bot of eligible) {
    if (keys.size >= maxCount) {
      break
    }
    keys.add(bot.botKey)
  }
  return keys
}

/**
 * Computes which bots may mount heavy chat-tree subscribers.
 * Inactive bots inside a collapsed "Inactive bots" drawer are excluded to prevent RPC storms.
 */
export function resolveMinimalSidebarSubscribedBotKeys(input: {
  readonly botsInDeviceScope: readonly MinimalSidebarBotSummary[]
  readonly inactiveBotKeys: ReadonlySet<string>
  readonly inactiveDrawerOpen: boolean
  readonly folds: MinimalSidebarFolds
  readonly defaultOpenBotKey: string | null
  readonly filterCollapsedBotKeys?: ReadonlySet<string>
  readonly forceSubscribedBotKeys?: ReadonlySet<string>
}): ReadonlySet<string> {
  const keys = new Set<string>()
  for (const bot of input.botsInDeviceScope) {
    if (bot.offline || input.filterCollapsedBotKeys?.has(bot.botKey)) {
      continue
    }
    if (input.forceSubscribedBotKeys?.has(bot.botKey) && !(bot.paused ?? bot.bot.paused)) {
      keys.add(bot.botKey)
      continue
    }
    const isCollapsedInactive = input.inactiveBotKeys.has(bot.botKey) && !input.inactiveDrawerOpen
    if (isCollapsedInactive) {
      continue
    }
    const explicitOpen = input.folds.hasExplicitBotFolds
      ? input.folds.openBotKeys[bot.botKey] === true
      : bot.botKey === input.defaultOpenBotKey
    if (explicitOpen) {
      keys.add(bot.botKey)
    }
  }
  return keys
}

export function resolveMinimalSidebarExpandedBotKeys(input: {
  readonly subscribedBotKeys: ReadonlySet<string>
  readonly groups: readonly MinimalSidebarBotGroup[]
  readonly view: MinimalSidebarView
  readonly query: string
  readonly filterCollapsedBotKeys?: ReadonlySet<string>
}): ReadonlySet<string> {
  const keys = new Set(input.subscribedBotKeys)
  const autoExpandMatches = input.view === 'bots' && input.query.trim().length > 0
  if (autoExpandMatches) {
    for (const group of input.groups) {
      if (input.filterCollapsedBotKeys?.has(group.bot.botKey)) {
        keys.delete(group.bot.botKey)
      } else if (group.rows.length > 0) {
        keys.add(group.bot.botKey)
      }
    }
  }
  return keys
}

export function collectMinimalSidebarVisibleRowIds(input: {
  readonly view: MinimalSidebarView
  readonly folds: MinimalSidebarFolds
  readonly query: string
  readonly projects: readonly MinimalSidebarProject[]
  readonly settledSessions: readonly MinimalSidebarRow[]
  readonly archiveDrawerOpen: boolean
  readonly activeGroups: readonly MinimalSidebarBotGroup[]
  readonly settledTopicChats: readonly MinimalSidebarRow[]
  readonly settledBotChatsOpen: boolean
  readonly inactiveGroups: readonly MinimalSidebarBotGroup[]
  readonly inactiveDrawerOpen: boolean
  readonly expandedBotKeys: ReadonlySet<string>
}): ReadonlySet<string> {
  const ids = new Set<string>()
  const hasQuery = input.query.trim().length > 0
  if (input.view === 'status') {
    for (const project of input.projects) {
      const open = hasQuery || !input.folds.collapsedProjectKeys[project.projectKey]
      if (open) {
        project.sessions.forEach((row) => ids.add(row.id))
      }
    }
    if (input.archiveDrawerOpen) {
      input.settledSessions.forEach((row) => ids.add(row.id))
    }
    return ids
  }
  for (const group of input.activeGroups) {
    ids.add(`bot-group:${group.bot.botKey}`)
    if (input.expandedBotKeys.has(group.bot.botKey)) {
      group.rows.forEach((row) => ids.add(row.id))
    }
  }
  if (input.settledBotChatsOpen) {
    input.settledTopicChats.forEach((row) => ids.add(row.id))
  }
  if (input.inactiveDrawerOpen) {
    for (const group of input.inactiveGroups) {
      ids.add(`bot-group:${group.bot.botKey}`)
      if (input.expandedBotKeys.has(group.bot.botKey)) {
        group.rows.forEach((row) => ids.add(row.id))
      }
    }
  }
  return ids
}
