import type {
  MinimalSidebarAttributedItem,
  MinimalSidebarBotGroup,
  MinimalSidebarBotSummary,
  MinimalSidebarDeviceScope,
  MinimalSidebarManualOrder,
  MinimalSidebarRow,
  MinimalSidebarSettledBotChatMeta,
  MinimalSidebarSettlementMaps,
  MinimalSidebarStatus,
  MinimalStatusCounts
} from './minimal-sidebar-types'
import {
  applyRowSettlementState,
  highestStatusFromCounts,
  minimalSidebarRowSettlementKey,
  statusPriority,
  summarizeStatusCounts,
  urgentToneFromCounts
} from './minimal-sidebar-model'
import {
  projectPersistedSettledBotChats,
  resolveMinimalSidebarTopicSettlement
} from './minimal-sidebar-bot-settled-rows'
import {
  collectPersistedBotFailureCredits,
  computeRemainingBotFallbackFailed,
  resolveSettledTopicFailureCredit,
  type MinimalSidebarSettledFailureCredit
} from './minimal-sidebar-settlement'
import { matchesMinimalSidebarQuery } from './minimal-sidebar-search'
import { isMinimalSidebarHomeChat } from './minimal-sidebar-row-classification'
import { orderMinimalSidebarEntries, orderMinimalSidebarRows } from './minimal-sidebar-manual-order'

export {
  collectMinimalSidebarVisibleRowIds,
  resolveMinimalSidebarExpandedBotKeys,
  resolveMinimalSidebarItemSubscribedBotKeys,
  resolveMinimalSidebarSubscribedBotKeys
} from './minimal-sidebar-bot-subscriptions-plan'

export const INACTIVE_BOT_THRESHOLD_MS = 24 * 60 * 60 * 1000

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
  scopedBotRows: readonly MinimalSidebarRow[],
  options: {
    readonly activeDevice: MinimalSidebarDeviceScope
    readonly query: string
    readonly now?: number
    readonly settlement?: MinimalSidebarSettlementMaps
    readonly unassignedItemsByBotKey?: ReadonlyMap<string, readonly MinimalSidebarAttributedItem[]>
    readonly persistedSettledBotChats?: Readonly<Record<string, MinimalSidebarSettledBotChatMeta>>
    readonly freshChatBotKeys?: ReadonlySet<string>
    readonly manualOrder?: MinimalSidebarManualOrder
  }
): {
  readonly groups: readonly MinimalSidebarBotGroup[]
  readonly activeGroups: readonly MinimalSidebarBotGroup[]
  readonly inactiveGroups: readonly MinimalSidebarBotGroup[]
  readonly settledTopicChats: readonly MinimalSidebarRow[]
  readonly allScopedActiveRows: readonly MinimalSidebarRow[]
} {
  const queryTrimmed = options.query.trim().toLowerCase()
  const now = options.now ?? Date.now()
  const groups: MinimalSidebarBotGroup[] = []
  const settledTopicChats: MinimalSidebarRow[] = []
  const seenSettledChatKeys = new Set<string>()
  const liveActiveChatKeys = new Set<string>()
  const botByKey = new Map<string, MinimalSidebarBotSummary>()
  const rowsByBot = new Map<string, MinimalSidebarRow[]>()
  for (const row of scopedBotRows) {
    if (row.botKey && (row.kind === 'chat' || row.kind === 'bot_home')) {
      const rows = rowsByBot.get(row.botKey) ?? []
      rows.push(row)
      rowsByBot.set(row.botKey, rows)
    }
  }
  const allScopedActiveRows: MinimalSidebarRow[] = []

  for (const bot of bots) {
    if (
      botByKey.has(bot.botKey) ||
      (options.activeDevice !== 'all' && bot.hostId !== options.activeDevice)
    ) {
      continue
    }
    botByKey.set(bot.botKey, bot)
    const isPaused = Boolean(bot.paused ?? bot.bot.paused)
    const botConversationRows = rowsByBot.get(bot.botKey) ?? []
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
    const seenChatKeys = new Set<string>()

    for (const rawRow of botConversationRows) {
      const key = minimalSidebarRowSettlementKey(rawRow)
      if (seenChatKeys.has(key)) {
        continue
      }
      seenChatKeys.add(key)
      const row = applyRowSettlementState(rawRow, options.settlement)
      if (isMinimalSidebarHomeChat(row)) {
        homeRow = { ...row, isHomeChat: true, isTopicChat: false }
        continue
      }
      const unsettledAt = options.settlement?.unsettledRows?.[key]
      const settledAt = options.settlement?.settledRows?.[key]
      const topic = resolveMinimalSidebarTopicSettlement(rawRow, settledAt, unsettledAt)
      const tabClosed = row.target.kind === 'chat' && row.target.chat.tab === false
      const inProgress = row.status === 'working' || row.status === 'needs_you'
      if (!inProgress && (tabClosed || topic.settled || row.settledState === 'settled')) {
        const persistedMeta = !isFreshBot ? options.persistedSettledBotChats?.[key] : undefined
        const entrySettledAt = row.settledAt ?? topic.closedAt ?? row.lastActivityAt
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
        ...(topic.restored && row.status === 'idle' ? { settledState: 'viewed' } : {})
      }
      activeTopicRows.push(topicRow)
    }
    const activeForCounts = homeRow ? [homeRow, ...activeTopicRows] : activeTopicRows
    allScopedActiveRows.push(...activeForCounts)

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
    const visibleTopics = orderMinimalSidebarRows(
      queryTrimmed && !nameMatchesQuery
        ? activeTopicRows.filter((row) => matchesMinimalSidebarQuery(row, queryTrimmed))
        : activeTopicRows,
      options.manualOrder?.topicsByBot[bot.botKey] ?? []
    )
    const orderedRows: MinimalSidebarRow[] = [
      ...(visibleHome ? [visibleHome] : []),
      ...visibleTopics
    ]

    const rawCounts = summarizeStatusCounts(activeForCounts, options.settlement, {
      projected: true
    })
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
    const hasFallbackDoneUnread =
      homeRow?.target.kind !== 'chat' &&
      (bot.fallbackUnread || bot.fallbackStatus === 'done_unread')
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
        ...(settledFailureCredits.length > 0 ? { settledFailureCredits } : {}),
        counts,
        dotStatus,
        countTone: urgentToneFromCounts(counts),
        priority: statusPriority(dotStatus),
        lastActivityAt
      })
    }
  }

  settledTopicChats.push(
    ...projectPersistedSettledBotChats(
      botByKey,
      options,
      liveActiveChatKeys,
      seenSettledChatKeys,
      queryTrimmed
    )
  )
  const orderedGroups = orderMinimalSidebarEntries(
    groups,
    (group) => ({ key: group.bot.botKey }),
    (left, right) =>
      left.bot.sidebarIndex - right.bot.sidebarIndex ||
      left.bot.botKey.localeCompare(right.bot.botKey),
    options.manualOrder?.bots ?? [],
    'last'
  )
  settledTopicChats.sort(
    (left, right) =>
      (right.settledAt ?? right.lastActivityAt) - (left.settledAt ?? left.lastActivityAt) ||
      left.id.localeCompare(right.id)
  )

  const activeGroups: MinimalSidebarBotGroup[] = []
  const inactiveGroups: MinimalSidebarBotGroup[] = []
  for (const group of orderedGroups) {
    const destination = isMinimalBotGroupActive(group, now) ? activeGroups : inactiveGroups
    destination.push(group)
  }
  return {
    groups: orderedGroups,
    activeGroups,
    inactiveGroups,
    settledTopicChats,
    allScopedActiveRows
  }
}

export function resolveDefaultOpenBotKey(groups: readonly MinimalSidebarBotGroup[]): string | null {
  return groups.find((group) => group.bot.active)?.bot.botKey ?? groups[0]?.bot.botKey ?? null
}
