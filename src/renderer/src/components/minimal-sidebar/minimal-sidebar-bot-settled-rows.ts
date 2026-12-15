import type {
  MinimalSidebarArchiveBaseline,
  MinimalSidebarBotSummary,
  MinimalSidebarSettledBotChatMeta,
  MinimalSidebarSettlementMaps,
  MinimalSidebarRow
} from './minimal-sidebar-types'
import { hasMinimalSidebarArchiveActivity } from './minimal-sidebar-settlement'
import { matchesMinimalSidebarQuery } from './minimal-sidebar-search'
import { buildPersistedSettledBotChatRow } from './minimal-sidebar-bot-subscriptions-plan'

export function resolveMinimalSidebarTopicSettlement(
  row: MinimalSidebarRow,
  settledAt: number | undefined,
  unsettledAt: number | undefined,
  baseline?: MinimalSidebarArchiveBaseline,
  keepActive = false
) {
  const chat = row.target.kind === 'chat' ? row.target.chat : undefined
  const closedAt = chat?.closedAt ?? settledAt
  const restored =
    unsettledAt !== undefined &&
    unsettledAt > (closedAt ?? chat?.lastActiveAt ?? row.lastActivityAt)
  const resurfaced = hasMinimalSidebarArchiveActivity(row, closedAt, baseline)
  const archived = chat?.closed === true || chat?.tab === false || settledAt !== undefined
  return {
    closedAt,
    settled: archived && !(keepActive && settledAt === undefined) && !restored && !resurfaced
  }
}

export function projectPersistedSettledBotChats(
  botByKey: ReadonlyMap<string, MinimalSidebarBotSummary>,
  options: {
    readonly persistedSettledBotChats?: Readonly<Record<string, MinimalSidebarSettledBotChatMeta>>
    readonly freshChatBotKeys?: ReadonlySet<string>
    readonly settlement?: MinimalSidebarSettlementMaps
  },
  liveActiveChatKeys: ReadonlySet<string>,
  seenSettledChatKeys: ReadonlySet<string>,
  query: string
): MinimalSidebarRow[] {
  const rows: MinimalSidebarRow[] = []
  for (const [key, meta] of Object.entries(options.persistedSettledBotChats ?? {})) {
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
    const row = buildPersistedSettledBotChatRow(meta, bot)
    if (matchesMinimalSidebarQuery(row, query)) {
      rows.push(row)
    }
  }
  return rows
}
