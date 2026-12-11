import type {
  MinimalSidebarBotGroup,
  MinimalSidebarBotSummary,
  MinimalSidebarDeviceScope,
  MinimalSidebarRow,
  MinimalSidebarSettlementMaps,
  MinimalSidebarStatus,
  MinimalStatusCounts
} from './minimal-sidebar-types'
import {
  applyRowSettlementState,
  compareMinimalStatus,
  highestStatusFromCounts,
  isMinimalRowSettled,
  maxMinimalStatus,
  statusPriority,
  summarizeStatusCounts,
  urgentToneFromCounts
} from './minimal-sidebar-model'
import { matchesMinimalSidebarQuery } from './minimal-sidebar-search'

export {
  collectMinimalSidebarVisibleRowIds,
  resolveMinimalSidebarExpandedBotKeys,
  resolveMinimalSidebarItemSubscribedBotKeys,
  resolveMinimalSidebarSubscribedBotKeys
} from './minimal-sidebar-bot-subscriptions-plan'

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

function isRowLiveHomeChat(row: MinimalSidebarRow): boolean {
  return (
    row.isHomeChat === true ||
    row.kind === 'bot_home' ||
    (row.kind === 'chat' &&
      row.origin === 'home' &&
      row.target.kind === 'chat' &&
      !row.target.chat.closed)
  )
}

function isRowClosedTopicChat(row: MinimalSidebarRow): boolean {
  return !isRowLiveHomeChat(row) && row.target.kind === 'chat' && row.target.chat.closed
}

export function buildBotViewGroups(
  bots: readonly MinimalSidebarBotSummary[],
  scopedBotRows: readonly MinimalSidebarRow[],
  options: {
    readonly activeDevice: MinimalSidebarDeviceScope
    readonly query: string
    readonly now?: number
    readonly settlement?: MinimalSidebarSettlementMaps
  }
): {
  readonly groups: readonly MinimalSidebarBotGroup[]
  readonly activeGroups: readonly MinimalSidebarBotGroup[]
  readonly inactiveGroups: readonly MinimalSidebarBotGroup[]
  readonly settledTopicChats: readonly MinimalSidebarRow[]
} {
  const queryTrimmed = options.query.trim().toLowerCase()
  const now = options.now ?? Date.now()
  const groups: MinimalSidebarBotGroup[] = []
  const settledTopicChats: MinimalSidebarRow[] = []

  for (const bot of bots) {
    if (options.activeDevice !== 'all' && bot.hostId !== options.activeDevice) {
      continue
    }
    const isPaused = Boolean(bot.paused ?? bot.bot.paused)
    const botConversationRows = scopedBotRows.filter(
      (row) => row.botKey === bot.botKey && (row.kind === 'chat' || row.kind === 'bot_home')
    )
    let lastActivityAt = bot.lastActivityAt ?? bot.bot.createdAt ?? 0
    for (const row of botConversationRows) {
      if (row.lastActivityAt > lastActivityAt) {
        lastActivityAt = row.lastActivityAt
      }
    }

    let homeRow: MinimalSidebarRow | null = null
    const activeTopicRows: MinimalSidebarRow[] = []
    const activeForCounts: MinimalSidebarRow[] = []

    for (const rawRow of botConversationRows) {
      const row = applyRowSettlementState(rawRow, options.settlement)
      if (isRowLiveHomeChat(row)) {
        homeRow = { ...row, isHomeChat: true, isTopicChat: false }
        activeForCounts.push(homeRow)
        continue
      }
      const settledOrClosed =
        isRowClosedTopicChat(rawRow) ||
        row.settledState === 'settled' ||
        isMinimalRowSettled(rawRow, options.settlement?.settledRows)
      if (settledOrClosed) {
        const closedAt = rawRow.target.kind === 'chat' ? rawRow.target.chat.closedAt : undefined
        const settledEntry: MinimalSidebarRow = {
          ...row,
          isHomeChat: false,
          isTopicChat: true,
          status: 'idle',
          unread: false,
          settledState: 'settled',
          settledAt: row.settledAt ?? closedAt ?? row.lastActivityAt
        }
        if (matchesMinimalSidebarQuery(settledEntry, queryTrimmed)) {
          settledTopicChats.push(settledEntry)
        }
        continue
      }
      const topicRow: MinimalSidebarRow = { ...row, isHomeChat: false, isTopicChat: true }
      activeForCounts.push(topicRow)
      activeTopicRows.push(topicRow)
    }

    const nameMatchesQuery =
      queryTrimmed.length > 0 && bot.name.toLowerCase().includes(queryTrimmed)
    const visibleHome =
      homeRow &&
      (!queryTrimmed || nameMatchesQuery || matchesMinimalSidebarQuery(homeRow, queryTrimmed))
        ? homeRow
        : null
    const visibleTopics = (
      queryTrimmed && !nameMatchesQuery
        ? activeTopicRows.filter((row) => matchesMinimalSidebarQuery(row, queryTrimmed))
        : activeTopicRows
    ).toSorted(
      (left, right) =>
        compareMinimalStatus(left.status, right.status) || compareByActivityDesc(left, right)
    )
    const orderedRows: MinimalSidebarRow[] = [
      ...(visibleHome ? [visibleHome] : []),
      ...visibleTopics
    ]

    const rawCounts = summarizeStatusCounts(activeForCounts, options.settlement)
    const needsYou = isPaused ? 0 : Math.max(rawCounts.needsYou, bot.listedNeedsOwner)
    const doneUnread = isPaused
      ? 0
      : rawCounts.doneUnread > 0 || !bot.fallbackUnread
        ? rawCounts.doneUnread
        : 1
    const counts: MinimalStatusCounts = isPaused
      ? { needsYou: 0, failed: 0, working: 0, doneUnread: 0, urgent: 0 }
      : {
          needsYou,
          failed: rawCounts.failed,
          working: rawCounts.working,
          doneUnread,
          urgent: needsYou + rawCounts.failed + doneUnread
        }
    const countStatus: MinimalSidebarStatus = isPaused ? 'idle' : highestStatusFromCounts(counts)
    const dotStatus = isPaused ? 'idle' : maxMinimalStatus(bot.fallbackStatus, countStatus)

    if (!queryTrimmed || nameMatchesQuery || orderedRows.length > 0) {
      groups.push({
        bot,
        homeRow: visibleHome,
        topicRows: visibleTopics,
        rows: orderedRows,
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
  settledTopicChats.sort(
    (left, right) =>
      (right.settledAt ?? right.lastActivityAt) - (left.settledAt ?? left.lastActivityAt) ||
      left.id.localeCompare(right.id)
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

  return { groups, activeGroups, inactiveGroups, settledTopicChats }
}

export function resolveDefaultOpenBotKey(groups: readonly MinimalSidebarBotGroup[]): string | null {
  return groups.find((group) => group.bot.active)?.bot.botKey ?? groups[0]?.bot.botKey ?? null
}
