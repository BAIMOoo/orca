import { KEPT_ITEM_LISTS } from '@/components/bots/items/use-bot-items'
import { toRuntimeExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { MinimalSidebarProjectDescriptor } from './minimal-sidebar-project-catalog'
import type {
  MinimalSidebarBotGroup,
  MinimalSidebarBotSummary,
  MinimalSidebarDeviceScope,
  MinimalSidebarFolds,
  MinimalSidebarProject,
  MinimalSidebarRow,
  MinimalSidebarSettledBotChatMeta,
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
 * Resolves the roster of Bots eligible for subscriptions (B8):
 * includes `botsInDeviceScope` plus, when `Sessions` has Directory Bot Fusion enabled on a single device,
 * any cross-host Bot (e.g. a local Bot) bound to a Project living on that device.
 */
export function resolveMinimalSidebarSubscriptionBots(input: {
  readonly allBots: readonly MinimalSidebarBotSummary[]
  readonly botsInDeviceScope: readonly MinimalSidebarBotSummary[]
  readonly activeDevice: MinimalSidebarDeviceScope
  readonly view: MinimalSidebarView
  readonly fuseProjectBots: boolean
  readonly catalog: readonly MinimalSidebarProjectDescriptor[]
  readonly boundProjectKeysByBotKey: ReadonlyMap<string, readonly string[]>
}): readonly MinimalSidebarBotSummary[] {
  if (input.view !== 'status' || !input.fuseProjectBots || input.activeDevice === 'all') {
    return input.botsInDeviceScope
  }
  const scopedProjectKeys = new Set(
    input.catalog
      .filter((project) => project.hostId === input.activeDevice)
      .map((project) => project.projectKey)
  )
  const seen = new Set(input.botsInDeviceScope.map((bot) => bot.botKey))
  const extras: MinimalSidebarBotSummary[] = []
  for (const bot of input.allBots) {
    if (seen.has(bot.botKey) || bot.offline || (bot.paused ?? bot.bot.paused)) {
      continue
    }
    const boundKeys = input.boundProjectKeysByBotKey.get(bot.botKey) ?? []
    const bindsScopedProject = boundKeys.some((key) => scopedProjectKeys.has(key))
    const handsPairedOnDevice = (bot.bot.handedPairedWorkspaces ?? []).some(
      (handed) => toRuntimeExecutionHostId(handed.environmentId) === input.activeDevice
    )
    if (bindsScopedProject || handsPairedOnDevice) {
      seen.add(bot.botKey)
      extras.push(bot)
    }
  }
  return extras.length > 0 ? [...input.botsInDeviceScope, ...extras] : input.botsInDeviceScope
}

/** Selects Bots that must force-mount chat trees for Mode C fusion or global Settled chats drawer (B8/B18). */
export function resolveMinimalSidebarForceSubscribedBotKeys(input: {
  readonly view: MinimalSidebarView
  readonly fuseProjectBots: boolean
  readonly settledBotChatsOpen: boolean
  readonly hasSearchQuery: boolean
  readonly botsInDeviceScope: readonly MinimalSidebarBotSummary[]
  readonly subscriptionBots: readonly MinimalSidebarBotSummary[]
  readonly boundProjectKeysByBotKey: ReadonlyMap<string, readonly string[]>
}): { readonly keys: ReadonlySet<string>; readonly allowPaused: boolean } {
  if (input.view === 'status' && input.fuseProjectBots) {
    const keys = new Set<string>(input.boundProjectKeysByBotKey.keys())
    for (const bot of input.subscriptionBots) {
      if ((bot.bot.handedPairedWorkspaces?.length ?? 0) > 0) {
        keys.add(bot.botKey)
      }
    }
    return { keys, allowPaused: false }
  }
  if (input.view === 'bots' && (input.settledBotChatsOpen || input.hasSearchQuery)) {
    return {
      keys: resolveMinimalSidebarSettledDrawerForceBotKeys(input.botsInDeviceScope),
      allowPaused: true
    }
  }
  return { keys: new Set(), allowPaused: false }
}

/** Selects ALL online Bots in scope (no 20-cap, including paused Bots) when expanding global Settled chats / searching (B18). */
export function resolveMinimalSidebarSettledDrawerForceBotKeys(
  botsInDeviceScope: readonly MinimalSidebarBotSummary[]
): ReadonlySet<string> {
  const keys = new Set<string>()
  for (const bot of botsInDeviceScope) {
    if (!bot.offline) {
      keys.add(bot.botKey)
    }
  }
  return keys
}

/** Synthesizes a Settled Topic row from persisted lightweight metadata when a Bot's tree is not loaded (B18). */
export function buildPersistedSettledBotChatRow(
  meta: MinimalSidebarSettledBotChatMeta,
  bot: MinimalSidebarBotSummary
): MinimalSidebarRow {
  const rowId = `chat:${meta.botKey}:${meta.chatId}`
  return {
    id: rowId,
    settlementKey: rowId,
    kind: 'chat',
    origin: meta.origin ?? 'side',
    isHomeChat: false,
    isTopicChat: true,
    ...(meta.originLabel ? { contextLabel: meta.originLabel } : {}),
    botKey: meta.botKey,
    botId: bot.bot.id,
    botName: bot.name,
    hostId: bot.hostId,
    hostLabel: bot.hostLabel,
    title: meta.title,
    summary: meta.originLabel ?? '',
    status: 'idle',
    settledState: 'settled',
    settledAt: meta.settledAt,
    unread: false,
    lastActivityAt: meta.settledAt,
    repoName: '',
    branch: '',
    path: meta.path ?? bot.homePath ?? '',
    selected: false,
    target: {
      kind: 'chat',
      bot: bot.bot,
      chat: {
        chatId: meta.chatId,
        title: meta.title,
        origin: meta.origin ?? 'side',
        ...(meta.originLabel ? { originLabel: meta.originLabel } : {}),
        live: 'idle',
        lastActiveAt: meta.settledAt,
        unread: false,
        closed: true,
        closedAt: meta.settledAt,
        running: [],
        runningTotal: 0,
        finished: [],
        finishedTotal: 0,
        failedTotal: 0
      }
    }
  }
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
  readonly allowPausedForceSubscribe?: boolean
}): ReadonlySet<string> {
  const keys = new Set<string>()
  for (const bot of input.botsInDeviceScope) {
    if (bot.offline || input.filterCollapsedBotKeys?.has(bot.botKey)) {
      continue
    }
    if (
      input.forceSubscribedBotKeys?.has(bot.botKey) &&
      (input.allowPausedForceSubscribe || !(bot.paused ?? bot.bot.paused))
    ) {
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
