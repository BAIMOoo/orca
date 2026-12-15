import {
  isBotItemCleared,
  isBotItemUnread,
  readBotItemMark,
  type BotItemActivityMarks
} from '@/components/activity/inbox/activity-inbox-bot-item-marks'
import type { DashboardAgentRow } from '@/components/dashboard/rows/dashboard-agent-row'
import { agentVerdictDisplayMark } from '../../../../shared/agent-status/lifecycle/agent-main-agent-verdict'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotItemActivityMark } from '../../../../shared/bots/bot-item-activity-marks'
import { isBotItemUnseen } from '../../../../shared/bots/bot-item-groups'
import { parseBotItemEventId, type BotItem } from '../../../../shared/bots/bot-items'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { MinimalSidebarActiveSelection } from './minimal-sidebar-rows'
import type {
  MinimalSidebarAgentPaneRef,
  MinimalSidebarAttributedItem,
  MinimalSidebarRow,
  MinimalSidebarStatus
} from './minimal-sidebar-types'

/** Canonical settlement key that stays identical across folded Bot Home, loaded Home chat, and open/closed sessions. */
export function isMinimalSidebarHomeChat(
  row: Pick<MinimalSidebarRow, 'kind' | 'origin' | 'target' | 'isHomeChat'>
): boolean {
  return (
    row.kind === 'bot_home' ||
    (row.isHomeChat ??
      (row.kind === 'chat' &&
        row.target.kind === 'chat' &&
        !row.target.chat.closed &&
        (row.origin ?? row.target.chat.origin) === 'home'))
  )
}

export function minimalSidebarRowSettlementKey(
  row: Pick<
    MinimalSidebarRow,
    'id' | 'settlementKey' | 'kind' | 'botKey' | 'origin' | 'target' | 'isHomeChat'
  >
): string {
  if (row.botKey && isMinimalSidebarHomeChat(row)) {
    return `bot-home:${row.botKey}`
  }
  return row.settlementKey ?? row.id
}

export function findMinimalSidebarHomeChat(
  chats: readonly BotChatTreeChat[] | undefined
): BotChatTreeChat | undefined {
  return chats?.find((chat) => chat.origin === 'home' && !chat.closed && !chat.homeOf)
}

export function isMinimalBotItemUnread(
  item: BotItem,
  options: {
    readonly seenEventId?: string
    readonly botSeenCursor?: number
    readonly mark?: BotItemActivityMark
  }
): boolean {
  if (isBotItemCleared(options.mark, item)) {
    return false
  }
  const seenFromRead =
    options.seenEventId !== undefined ? (parseBotItemEventId(options.seenEventId) ?? 0) : 0
  const seenCursor = Math.max(seenFromRead, options.botSeenCursor ?? 0)
  if (options.mark !== undefined) {
    return isBotItemUnread(item, seenCursor, options.mark)
  }
  if (options.seenEventId !== undefined && seenCursor === seenFromRead) {
    return isBotItemUnseen(item, options.seenEventId)
  }
  return isBotItemUnread(item, seenCursor, undefined)
}

function pendingAgentRowPriority(row: DashboardAgentRow): number {
  if (row.state === 'blocked' || row.state === 'waiting') {
    return 3
  }
  const verdict = agentVerdictDisplayMark(row.entry)
  return verdict === 'failed' ? 2 : 0
}

export function pickPendingAgentPane(
  rows: readonly DashboardAgentRow[]
): MinimalSidebarAgentPaneRef | undefined {
  let bestRow: DashboardAgentRow | null = null
  let bestPriority = 0
  for (const row of rows) {
    const priority = pendingAgentRowPriority(row)
    if (priority > bestPriority) {
      bestPriority = priority
      bestRow = row
    }
  }
  if (!bestRow) {
    return undefined
  }
  return {
    tabId: bestRow.tab.id,
    paneKey: bestRow.activationPaneKey ?? bestRow.paneKey
  }
}

export function summarizeBotItem(item: BotItem): { summary: string; question?: string } {
  const questionGist = item.question?.gist?.trim() || item.question?.text?.trim()
  if (questionGist) {
    return { summary: questionGist, question: questionGist }
  }
  const waitText = item.wait?.text?.trim()
  if (waitText) {
    return { summary: waitText }
  }
  return { summary: item.description?.trim() || item.chat.title || '' }
}

const HOME_BUCKET_KEY = '__home__'

/**
 * Attributes BotItems to their owning conversation (Home Chat or Topic Chat) by `item.chat.id`.
 * Items for unloaded Topics or `chat.gone === true` go to `unassignedItems` (Bot-level) so they NEVER stain Home Chat (B16).
 * Never produces standalone sibling rows (Invariant 4).
 */
export function attributeBotItemsToChats(input: {
  readonly bot: Bot
  readonly items: readonly BotItem[]
  readonly seenEventId?: string
  readonly botSeenCursor?: number
  readonly botItemActivityMarks: BotItemActivityMarks
  readonly loadedChats?: readonly BotChatTreeChat[]
  readonly isBotPaused: boolean
  readonly includeReadCompletions?: boolean
  readonly isItemsLiveSubscribed: boolean
  readonly now: number
}): {
  readonly homeItems: readonly MinimalSidebarAttributedItem[]
  readonly byChatId: ReadonlyMap<string, readonly MinimalSidebarAttributedItem[]>
  readonly unassignedItems: readonly MinimalSidebarAttributedItem[]
  readonly hasLoadedNeedsYou: boolean
} {
  const homeItems: MinimalSidebarAttributedItem[] = []
  const byChatId = new Map<string, MinimalSidebarAttributedItem[]>()
  const unassignedItems: MinimalSidebarAttributedItem[] = []
  let hasLoadedNeedsYou = false

  const chatIdByRef = new Map<string, string>()
  for (const chat of input.loadedChats ?? []) {
    if (chat.origin === 'home' && !chat.closed) {
      chatIdByRef.set(chat.chatId, HOME_BUCKET_KEY)
      if (chat.liveSessionId) {
        chatIdByRef.set(chat.liveSessionId, HOME_BUCKET_KEY)
      }
    } else {
      chatIdByRef.set(chat.chatId, chat.chatId)
      if (chat.liveSessionId) {
        chatIdByRef.set(chat.liveSessionId, chat.chatId)
      }
    }
  }

  for (const item of input.items) {
    if (item.status === 'canceled') {
      continue
    }
    if (item.snoozedUntil !== null && item.snoozedUntil > input.now) {
      continue
    }
    const mark = readBotItemMark(input.botItemActivityMarks, input.bot, item)
    const unread = input.isBotPaused
      ? false
      : isMinimalBotItemUnread(item, {
          seenEventId: input.seenEventId,
          botSeenCursor: input.botSeenCursor,
          mark
        })
    let status: MinimalSidebarStatus = 'idle'
    if (!input.isBotPaused) {
      if (item.status === 'needs_you') {
        status = 'needs_you'
      } else if (item.status === 'working') {
        status = 'working'
      } else if (item.status === 'done' && unread) {
        status = 'done_unread'
      }
    }
    if (!input.isItemsLiveSubscribed && (status === 'needs_you' || status === 'working')) {
      status = 'idle'
    }
    if (item.status === 'done' && status === 'idle' && !input.includeReadCompletions) {
      continue
    }
    if (status === 'needs_you') {
      hasLoadedNeedsYou = true
    }
    const { summary, question } = summarizeBotItem(item)
    const attributed: MinimalSidebarAttributedItem = {
      uid: item.uid,
      number: item.number,
      title: item.title || `#${item.number}`,
      itemStatus: item.status,
      status,
      summary,
      ...(question ? { question } : {}),
      unread: status === 'needs_you' || status === 'done_unread',
      lastActivityAt: item.lastActivityAt || item.updatedAt || item.createdAt,
      item
    }

    const includeInGroup = item.status !== 'done' || status !== 'idle'
    if (item.chat.gone === true) {
      if (includeInGroup) {
        unassignedItems.push(attributed)
      }
      continue
    }
    const mappedTarget =
      item.chat.kind === 'home' || !item.chat.id
        ? HOME_BUCKET_KEY
        : (chatIdByRef.get(item.chat.id) ?? null)

    if (mappedTarget === HOME_BUCKET_KEY) {
      homeItems.push(attributed)
    } else if (mappedTarget !== null) {
      const list = byChatId.get(mappedTarget)
      if (list) {
        list.push(attributed)
      } else {
        byChatId.set(mappedTarget, [attributed])
      }
    } else if (includeInGroup) {
      // Unloaded Topic T stays at Bot level until T's chat tree loads; never stain Home Chat (B16).
      unassignedItems.push(attributed)
    }
  }

  return { homeItems, byChatId, unassignedItems, hasLoadedNeedsYou }
}

export function isBotHomeSelected(bot: Bot, active: MinimalSidebarActiveSelection): boolean {
  const homeId = folderWorkspaceKey(bot.folderWorkspaceId)
  return (
    active.activeWorktreeId === homeId &&
    (active.activeWorkspaceExecutionHostId === null ||
      active.activeWorkspaceExecutionHostId === bot.hostId)
  )
}

export function isChatSelected(
  bot: Bot,
  chat: BotChatTreeChat,
  active: MinimalSidebarActiveSelection
): boolean {
  const homeId = folderWorkspaceKey(bot.folderWorkspaceId)
  if (
    active.activeSessionId &&
    active.activeSessionWorkspaceId === homeId &&
    active.activeSessionHostId === bot.hostId
  ) {
    return active.activeSessionId === chat.chatId || active.activeSessionId === chat.liveSessionId
  }
  return chat.origin === 'home' && !chat.closed && isBotHomeSelected(bot, active)
}

export function isSessionSelected(
  args: {
    readonly worktreeId: string
    readonly hostId: ExecutionHostId
    readonly tabId: string
    readonly sessionId: string | null
  },
  active: MinimalSidebarActiveSelection
): boolean {
  if (
    active.activeWorkspaceExecutionHostId !== null &&
    active.activeWorkspaceExecutionHostId !== args.hostId
  ) {
    return false
  }
  if (args.sessionId && active.activeSessionId === args.sessionId) {
    return active.activeSessionWorkspaceId === args.worktreeId
  }
  return active.activeWorktreeId === args.worktreeId && active.selectedTabId === args.tabId
}
