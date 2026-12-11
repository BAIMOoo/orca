import type {
  MinimalSidebarAttributedItem,
  MinimalSidebarBotGroup,
  MinimalSidebarBotSummary,
  MinimalSidebarDeviceScope,
  MinimalSidebarRow,
  MinimalSidebarSettledBotChatMeta,
  MinimalSidebarSettlementMaps,
  MinimalSidebarStatus,
  MinimalStatusCounts
} from './minimal-sidebar-types'
import {
  applyRowSettlementState,
  compareMinimalStatus,
  highestStatusFromCounts,
  isMinimalRowSettled,
  minimalSidebarRowSettlementKey,
  statusPriority,
  summarizeStatusCounts,
  urgentToneFromCounts
} from './minimal-sidebar-model'
import { buildPersistedSettledBotChatRow } from './minimal-sidebar-bot-subscriptions-plan'
import {
  collectPersistedBotFailureCredits,
  computeRemainingBotFallbackFailed,
  resolveSettledTopicFailureCredit,
  type MinimalSidebarSettledFailureCredit
} from './minimal-sidebar-settlement'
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
    readonly unassignedItemsByBotKey?: ReadonlyMap<string, readonly MinimalSidebarAttributedItem[]>
    readonly persistedSettledBotChats?: Readonly<Record<string, MinimalSidebarSettledBotChatMeta>>
    readonly freshChatBotKeys?: ReadonlySet<string>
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
  const seenSettledChatKeys = new Set<string>()
  const liveActiveChatKeys = new Set<string>()
  const botByKey = new Map<string, MinimalSidebarBotSummary>()

  for (const bot of bots) {
    if (options.activeDevice !== 'all' && bot.hostId !== options.activeDevice) {
      continue
    }
    botByKey.set(bot.botKey, bot)
    const isPaused = Boolean(bot.paused ?? bot.bot.paused)
    const botConversationRows = scopedBotRows.filter(
      (row) => row.botKey === bot.botKey && (row.kind === 'chat' || row.kind === 'bot_home')
    )
    const unassignedItems = isPaused ? [] : (options.unassignedItemsByBotKey?.get(bot.botKey) ?? [])
    let lastActivityAt = bot.lastActivityAt ?? bot.bot.createdAt ?? 0
    for (const row of botConversationRows) {
      if (row.lastActivityAt > lastActivityAt) {
        lastActivityAt = row.lastActivityAt
      }
    }
    for (const item of unassignedItems) {
      if (item.lastActivityAt > lastActivityAt) {
        lastActivityAt = item.lastActivityAt
      }
    }

    let homeRow: MinimalSidebarRow | null = null
    const isFreshBot = Boolean(options.freshChatBotKeys?.has(bot.botKey))
    const settledFailureCredits: MinimalSidebarSettledFailureCredit[] = []
    const activeTopicRows: MinimalSidebarRow[] = []
    const activeForCounts: MinimalSidebarRow[] = []

    for (const rawRow of botConversationRows) {
      const row = applyRowSettlementState(rawRow, options.settlement)
      if (isRowLiveHomeChat(row)) {
        homeRow = { ...row, isHomeChat: true, isTopicChat: false }
        activeForCounts.push(homeRow)
        continue
      }
      const key = minimalSidebarRowSettlementKey(rawRow)
      const closedAt = rawRow.target.kind === 'chat' ? rawRow.target.chat.closedAt : undefined
      const unsettledAt = options.settlement?.unsettledRows?.[key]
      const settledAt = options.settlement?.settledRows?.[key]
      // Honor explicit user restore of a closed Topic so "Move back to main list" moves it out of Settled (B19).
      const restoredAfterClose =
        isRowClosedTopicChat(rawRow) &&
        unsettledAt !== undefined &&
        unsettledAt > (closedAt ?? rawRow.lastActivityAt) &&
        (settledAt === undefined || unsettledAt > settledAt)
      const settledOrClosed =
        (isRowClosedTopicChat(rawRow) && !restoredAfterClose) ||
        row.settledState === 'settled' ||
        isMinimalRowSettled(rawRow, options.settlement?.settledRows)
      if (settledOrClosed) {
        const persistedMeta = !isFreshBot ? options.persistedSettledBotChats?.[key] : undefined
        const entrySettledAt = row.settledAt ?? closedAt ?? row.lastActivityAt
        const resolved = resolveSettledTopicFailureCredit({
          rawRow,
          botHostId: bot.hostId,
          settledAt: settledAt ?? persistedMeta?.settledAt ?? entrySettledAt,
          persistedMeta
        })
        if (resolved.credit) {
          settledFailureCredits.push(resolved.credit)
        }
        const settledEntry: MinimalSidebarRow = {
          ...row,
          isHomeChat: false,
          isTopicChat: true,
          status: 'idle',
          unread: false,
          settledState: 'settled',
          settledAt: entrySettledAt,
          ...(resolved.count > 0 ? { settledFailedCount: resolved.count } : {}),
          ...(resolved.workerIds.length > 0 ? { settledFailedWorkerIds: resolved.workerIds } : {})
        }
        seenSettledChatKeys.add(key)
        if (matchesMinimalSidebarQuery(settledEntry, queryTrimmed)) {
          settledTopicChats.push(settledEntry)
        }
        continue
      }
      liveActiveChatKeys.add(key)
      const topicRow: MinimalSidebarRow = {
        ...row,
        isHomeChat: false,
        isTopicChat: true,
        ...(restoredAfterClose && row.status === 'idle' ? { settledState: 'viewed' } : {})
      }
      activeForCounts.push(topicRow)
      activeTopicRows.push(topicRow)
    }

    if (!isFreshBot) {
      settledFailureCredits.push(
        ...collectPersistedBotFailureCredits({
          botKey: bot.botKey,
          persistedSettledBotChats: options.persistedSettledBotChats,
          seenSettledChatKeys,
          liveActiveChatKeys,
          settlement: options.settlement
        })
      )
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
    ).toSorted((l, r) => compareMinimalStatus(l.status, r.status) || compareByActivityDesc(l, r))
    const orderedRows: MinimalSidebarRow[] = [
      ...(visibleHome ? [visibleHome] : []),
      ...visibleTopics
    ]

    const rawCounts = summarizeStatusCounts(activeForCounts, options.settlement)
    let unassignedNeedsYou = 0
    let unassignedWorking = 0
    let unassignedDoneUnread = 0
    for (const item of unassignedItems) {
      unassignedNeedsYou += Number(item.status === 'needs_you')
      unassignedWorking += Number(item.status === 'working')
      unassignedDoneUnread += Number(item.status === 'done_unread')
    }
    // Fold known collapsed worker states into Bot group counts so Bot/Device/Header share one 5-state rollup (B17).
    const fallbackNeedsYou =
      bot.fallbackStatus === 'needs_you' ? Math.max(1, bot.fallbackWorkerCounts?.needsYou ?? 0) : 0
    const fallbackFailed = computeRemainingBotFallbackFailed(bot, settledFailureCredits)
    const fallbackWorking =
      bot.fallbackStatus === 'working' || (bot.fallbackWorkerCounts?.working ?? 0) > 0
        ? Math.max(1, bot.fallbackWorkerCounts?.working ?? 0)
        : 0
    const needsYou = isPaused
      ? 0
      : Math.max(rawCounts.needsYou + unassignedNeedsYou, bot.listedNeedsOwner, fallbackNeedsYou)
    const failed = isPaused ? 0 : Math.max(rawCounts.failed, fallbackFailed)
    const working = isPaused ? 0 : Math.max(rawCounts.working + unassignedWorking, fallbackWorking)
    const doneUnreadBase = rawCounts.doneUnread + unassignedDoneUnread
    const hasFallbackDoneUnread = bot.fallbackUnread || bot.fallbackStatus === 'done_unread'
    const doneUnread = isPaused
      ? 0
      : doneUnreadBase > 0 || !hasFallbackDoneUnread
        ? doneUnreadBase
        : 1
    const counts: MinimalStatusCounts = isPaused
      ? { needsYou: 0, failed: 0, working: 0, doneUnread: 0, urgent: 0 }
      : { needsYou, failed, working, doneUnread, urgent: needsYou + failed + doneUnread }
    // Derive dotStatus strictly from counts so settling a failed Topic never leaves a stale red Bot dot (B17).
    const dotStatus: MinimalSidebarStatus = isPaused ? 'idle' : highestStatusFromCounts(counts)

    if (!queryTrimmed || nameMatchesQuery || orderedRows.length > 0) {
      groups.push({
        bot,
        homeRow: visibleHome,
        topicRows: visibleTopics,
        rows: orderedRows,
        ...(unassignedItems.length > 0 ? { unassignedItems } : {}),
        counts,
        dotStatus,
        countTone: urgentToneFromCounts(counts),
        priority: statusPriority(dotStatus),
        lastActivityAt
      })
    }
  }

  if (options.persistedSettledBotChats) {
    for (const [key, meta] of Object.entries(options.persistedSettledBotChats)) {
      if (
        seenSettledChatKeys.has(key) ||
        liveActiveChatKeys.has(key) ||
        options.freshChatBotKeys?.has(meta.botKey)
      ) {
        continue
      }
      const bot = botByKey.get(meta.botKey)
      if (!bot) {
        continue
      }
      const unsettledAt = options.settlement?.unsettledRows?.[key]
      const settledAt = options.settlement?.settledRows?.[key] ?? meta.settledAt
      if (unsettledAt !== undefined && unsettledAt > settledAt) {
        continue
      }
      const persistedRow = buildPersistedSettledBotChatRow(meta, bot)
      if (matchesMinimalSidebarQuery(persistedRow, queryTrimmed)) {
        seenSettledChatKeys.add(key)
        settledTopicChats.push(persistedRow)
      }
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

  const activeGroups = groups.filter((group) => isMinimalBotGroupActive(group, now))
  const inactiveGroups = groups.filter((group) => !isMinimalBotGroupActive(group, now))
  return { groups, activeGroups, inactiveGroups, settledTopicChats }
}

export function resolveDefaultOpenBotKey(groups: readonly MinimalSidebarBotGroup[]): string | null {
  return groups.find((group) => group.bot.active)?.bot.botKey ?? groups[0]?.bot.botKey ?? null
}
