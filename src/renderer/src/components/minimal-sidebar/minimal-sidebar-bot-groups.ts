import { KEPT_ITEM_LISTS } from '@/components/bots/items/use-bot-items'
import type {
  MinimalSidebarBotGroup,
  MinimalSidebarBotSummary,
  MinimalSidebarDeviceScope,
  MinimalSidebarFolds,
  MinimalSidebarRow,
  MinimalSidebarStatus,
  MinimalSidebarStatusBuckets,
  MinimalSidebarView,
  MinimalStatusCounts
} from './minimal-sidebar-types'
import {
  maxMinimalStatus,
  statusPriority,
  summarizeStatusCounts,
  urgentToneFromCounts
} from './minimal-sidebar-model'

export const INACTIVE_BOT_THRESHOLD_MS = 24 * 60 * 60 * 1000

function compareByActivityDesc(left: MinimalSidebarRow, right: MinimalSidebarRow): number {
  return right.lastActivityAt - left.lastActivityAt || left.id.localeCompare(right.id)
}

export function isMinimalBotGroupActive(
  group: Pick<MinimalSidebarBotGroup, 'bot' | 'rows' | 'dotStatus' | 'lastActivityAt'>,
  now: number
): boolean {
  const paused = Boolean(group.bot.paused ?? group.bot.bot.paused)
  if (paused) {
    return false
  }
  if (group.dotStatus !== 'idle') {
    return true
  }
  if (group.bot.active || group.rows.some((row) => row.selected)) {
    return true
  }
  if (group.bot.offline) {
    return false
  }
  return group.lastActivityAt > 0 && now - group.lastActivityAt <= INACTIVE_BOT_THRESHOLD_MS
}

export function buildBotViewGroups(
  bots: readonly MinimalSidebarBotSummary[],
  scopedAllRows: readonly MinimalSidebarRow[],
  filteredRows: readonly MinimalSidebarRow[],
  options: {
    readonly activeDevice: MinimalSidebarDeviceScope
    readonly onlyAttention: boolean
    readonly query: string
    readonly showTempWorktrees: boolean
    readonly now?: number
    readonly settledRows?: Readonly<Record<string, number>>
  }
): {
  readonly groups: readonly MinimalSidebarBotGroup[]
  readonly activeGroups: readonly MinimalSidebarBotGroup[]
  readonly inactiveGroups: readonly MinimalSidebarBotGroup[]
  readonly standaloneRows: readonly MinimalSidebarRow[]
} {
  const queryTrimmed = options.query.trim().toLowerCase()
  const showWorktrees = queryTrimmed.length > 0 || options.showTempWorktrees
  const now = options.now ?? Date.now()
  const groups: MinimalSidebarBotGroup[] = []

  for (const bot of bots) {
    if (options.activeDevice !== 'all' && bot.hostId !== options.activeDevice) {
      continue
    }
    const botScopedRows = scopedAllRows.filter((row) => row.botKey === bot.botKey)
    const rawCounts = summarizeStatusCounts(botScopedRows, { settledRows: options.settledRows })
    let lastActivityAt = bot.lastActivityAt ?? bot.bot.createdAt ?? 0
    for (const row of botScopedRows) {
      if (row.lastActivityAt > lastActivityAt) {
        lastActivityAt = row.lastActivityAt
      }
    }

    const visibleRows = filteredRows
      .filter(
        (row) =>
          row.botKey === bot.botKey &&
          (showWorktrees ||
            !row.isTemporaryWorktree ||
            row.status === 'failed' ||
            row.status === 'needs_you')
      )
      .toSorted(
        (left, right) =>
          statusPriority(right.status) - statusPriority(left.status) ||
          compareByActivityDesc(left, right)
      )

    const isPaused = Boolean(bot.paused ?? bot.bot.paused)
    const needsYou = isPaused ? 0 : Math.max(rawCounts.needsYou, bot.listedNeedsOwner)
    const doneUnread = isPaused
      ? 0
      : rawCounts.doneUnread > 0 || !bot.fallbackUnread
        ? rawCounts.doneUnread
        : 1
    const counts: MinimalStatusCounts = isPaused
      ? { failed: 0, needsYou: 0, doneUnread: 0, working: 0, urgent: 0 }
      : {
          failed: rawCounts.failed,
          needsYou,
          doneUnread,
          working: rawCounts.working,
          urgent: rawCounts.failed + needsYou + doneUnread
        }
    const countStatus: MinimalSidebarStatus = isPaused
      ? 'idle'
      : counts.failed > 0
        ? 'failed'
        : counts.needsYou > 0
          ? 'needs_you'
          : counts.doneUnread > 0
            ? 'done_unread'
            : counts.working > 0
              ? 'working'
              : 'idle'
    const dotStatus = isPaused ? 'idle' : maxMinimalStatus(bot.fallbackStatus, countStatus)
    const nameMatchesQuery =
      queryTrimmed.length > 0 && bot.name.toLowerCase().includes(queryTrimmed)
    if (
      (!queryTrimmed && !options.onlyAttention) ||
      visibleRows.length > 0 ||
      (!options.onlyAttention && nameMatchesQuery)
    ) {
      groups.push({
        bot,
        rows: visibleRows,
        counts,
        dotStatus,
        countTone: urgentToneFromCounts(counts),
        priority: statusPriority(dotStatus),
        lastActivityAt
      })
    }
  }

  groups.sort(
    (left, right) =>
      right.priority - left.priority || left.bot.sidebarIndex - right.bot.sidebarIndex
  )

  const activeGroups: MinimalSidebarBotGroup[] = []
  const inactiveGroups: MinimalSidebarBotGroup[] = []
  for (const group of groups) {
    if (isMinimalBotGroupActive(group, now)) {
      activeGroups.push(group)
    } else {
      inactiveGroups.push(group)
    }
  }

  const standaloneRows = filteredRows
    .filter(
      (row) =>
        row.botKey === null &&
        (showWorktrees || row.status === 'failed' || row.status === 'needs_you')
    )
    .toSorted(
      (left, right) =>
        statusPriority(right.status) - statusPriority(left.status) ||
        compareByActivityDesc(left, right)
    )

  return { groups, activeGroups, inactiveGroups, standaloneRows }
}

export function resolveDefaultOpenBotKey(groups: readonly MinimalSidebarBotGroup[]): string | null {
  return groups.find((group) => group.bot.active)?.bot.botKey ?? groups[0]?.bot.botKey ?? null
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
}): ReadonlySet<string> {
  const keys = new Set<string>()
  for (const bot of input.botsInDeviceScope) {
    if (input.filterCollapsedBotKeys?.has(bot.botKey)) {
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
  readonly onlyAttention: boolean
  readonly filterCollapsedBotKeys?: ReadonlySet<string>
}): ReadonlySet<string> {
  const keys = new Set(input.subscribedBotKeys)
  const autoExpandMatches =
    input.view === 'bots' && (input.query.trim().length > 0 || input.onlyAttention)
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
  readonly onlyAttention: boolean
  readonly query: string
  readonly statusBuckets: MinimalSidebarStatusBuckets
  readonly archiveDrawerOpen: boolean
  readonly activeGroups: readonly MinimalSidebarBotGroup[]
  readonly inactiveGroups: readonly MinimalSidebarBotGroup[]
  readonly inactiveDrawerOpen: boolean
  readonly standaloneRows: readonly MinimalSidebarRow[]
  readonly expandedBotKeys: ReadonlySet<string>
}): ReadonlySet<string> {
  const ids = new Set<string>()
  if (input.view === 'status') {
    if (input.folds.needs) {
      input.statusBuckets.attention.forEach((row) => ids.add(row.id))
    }
    if (input.folds.done) {
      input.statusBuckets.doneUnread.forEach((row) => ids.add(row.id))
    }
    if (!input.onlyAttention && (input.folds.working || input.query.trim().length > 0)) {
      input.statusBuckets.working.forEach((row) => ids.add(row.id))
    }
    if (input.archiveDrawerOpen) {
      input.statusBuckets.archive.forEach((row) => ids.add(row.id))
    }
    return ids
  }
  for (const group of input.activeGroups) {
    ids.add(`bot-group:${group.bot.botKey}`)
    if (input.expandedBotKeys.has(group.bot.botKey)) {
      group.rows.forEach((row) => ids.add(row.id))
    }
  }
  if (input.inactiveDrawerOpen) {
    for (const group of input.inactiveGroups) {
      ids.add(`bot-group:${group.bot.botKey}`)
      if (input.expandedBotKeys.has(group.bot.botKey)) {
        group.rows.forEach((row) => ids.add(row.id))
      }
    }
  }
  input.standaloneRows.forEach((row) => ids.add(row.id))
  return ids
}
