import { countMinimalSidebarBotGroup } from './minimal-sidebar-bot-group-counts'
import type {
  MinimalSidebarAttributedItem,
  MinimalSidebarBotGroup,
  MinimalSidebarBotSummary,
  MinimalSidebarDeviceScope,
  MinimalSidebarManualOrder,
  MinimalSidebarRow,
  MinimalSidebarSettledBotChatMeta,
  MinimalSidebarSettlementMaps,
  MinimalSidebarStatus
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
  if (
    group.bot.active ||
    group.rows.some(
      (row) =>
        row.selected || Object.values(row.readVersions ?? {}).some((event) => event.manuallyRead)
    )
  ) {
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
  const resurfacedTopicKeys = new Set(options.settlement?.resurfacedBotTopicKeys)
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
      const persistedMeta = options.persistedSettledBotChats?.[key]
      const archiveBaseline =
        persistedMeta?.archiveBaseline ?? options.settlement?.settledRowBaselines?.[key]
      const topic = resolveMinimalSidebarTopicSettlement(
        row,
        settledAt ?? persistedMeta?.settledAt,
        unsettledAt,
        archiveBaseline,
        resurfacedTopicKeys.has(key)
      )
      if (topic.settled || row.settledState === 'settled') {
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
          canMarkRead: false,
          canMarkUnread: false,
          settledState: 'settled',
          settledAt: entrySettledAt,
          archiveBaseline: archiveBaseline ?? {
            activityEventAt: rawRow.activityEventAt,
            versions: row.readVersions ?? options.settlement?.readLedger?.[key]?.versions
          },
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
        isTopicChat: true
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
    const { counts, unassignedDoneUnread } = countMinimalSidebarBotGroup(
      bot,
      rawCounts,
      unassignedItems,
      settledFailureCredits,
      isPaused
    )
    // Derive dotStatus strictly from counts so settling a failed Topic never leaves a stale red Bot dot (B17).
    const dotStatus: MinimalSidebarStatus = isPaused
      ? 'idle'
      : highestStatusFromCounts({ ...counts, doneUnread: counts.doneUnread + unassignedDoneUnread })

    if (!queryTrimmed || nameMatchesQuery || orderedRows.length > 0) {
      groups.push({
        bot,
        homeRow: visibleHome,
        allConversationRows: activeForCounts,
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
