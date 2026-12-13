import type { BotItemActivityMarks } from '@/components/activity/inbox/activity-inbox-bot-item-marks'
import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import { agentVerdictDisplayMark } from '../../../../shared/agent-status/lifecycle/agent-main-agent-verdict'
import {
  botChatTurnVerdictSuppressesUnread,
  type BotChatTreeChat
} from '../../../../shared/bots/bot-chat-tree'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import {
  attributeBotItemsToChats,
  isBotHomeSelected,
  isChatSelected
} from './minimal-sidebar-row-classification'
import {
  botChatFaultVerdictAt,
  isLocalRootEntryCurrentForBotChat,
  mapBotChatToMinimalStatus,
  maxMinimalStatus
} from './minimal-sidebar-model'
import {
  stripLiveBotChatState,
  type MinimalSidebarBotItemsEntry
} from './MinimalSidebarBotSubscriptions'
import type {
  MinimalSidebarAttributedItem,
  MinimalSidebarBotSummary,
  MinimalSidebarRow,
  MinimalSidebarStatus
} from './minimal-sidebar-types'

export {
  assembleWorkspaceSessionRows,
  type MinimalSidebarWorkspaceTabSnapshot
} from './minimal-sidebar-session-rows'

export type MinimalSidebarActiveSelection = {
  readonly activeWorktreeId: string | null
  readonly activeWorkspaceExecutionHostId: ExecutionHostId | null
  readonly selectedTabId: string | null
  readonly activeSessionId: string | null
  readonly activeSessionWorkspaceId: string | null
  readonly activeSessionHostId: ExecutionHostId | null
}

export type MinimalSidebarRowLabels = {
  readonly localDevice: string
  readonly homeChat: string
  readonly untitledChat: string
  readonly botHomeSummary: string
}

function foldAttributedItemStatus(
  baseStatus: MinimalSidebarStatus,
  items: readonly MinimalSidebarAttributedItem[]
): {
  readonly status: MinimalSidebarStatus
  readonly unread: boolean
  readonly lastActivityAt: number
  readonly question?: string
} {
  let status = baseStatus
  let unread = false
  let lastActivityAt = 0
  let question: string | undefined
  for (const item of items) {
    status = maxMinimalStatus(status, item.status)
    if (item.unread) {
      unread = true
    }
    if (item.lastActivityAt > lastActivityAt) {
      lastActivityAt = item.lastActivityAt
    }
    if (!question && item.status === 'needs_you' && item.question) {
      question = item.question
    }
  }
  return { status, unread, lastActivityAt, ...(question ? { question } : {}) }
}

function lookupChatRootEntry(
  chat: BotChatTreeChat,
  agentEntryByPaneKey?: ReadonlyMap<string, AgentStatusEntry>
): AgentStatusEntry | undefined {
  if (!agentEntryByPaneKey || agentEntryByPaneKey.size === 0) {
    return undefined
  }
  return (
    (chat.turnDone?.paneKey ? agentEntryByPaneKey.get(chat.turnDone.paneKey) : undefined) ??
    (chat.liveSessionId ? agentEntryByPaneKey.get(chatPaneKey(chat.liveSessionId)) : undefined) ??
    agentEntryByPaneKey.get(chatPaneKey(chat.chatId))
  )
}

/**
 * Assembles Bot conversation rows ONLY (Home Chat + Topic Chats).
 * Every BotItem is attributed to its owning conversation via `item.chat.id`; unloaded/gone items stay at Bot level (B16).
 * Zero sibling `item` rows are ever emitted (Invariant 4).
 */
export function assembleBotConversationRows(input: {
  readonly bots: readonly MinimalSidebarBotSummary[]
  readonly homeByBotKey: ReadonlyMap<string, FolderWorkspace>
  readonly itemsByBotKey: ReadonlyMap<string, MinimalSidebarBotItemsEntry>
  readonly liveItemBotKeys: ReadonlySet<string>
  readonly botSeenCursorByBotKey: ReadonlyMap<string, number>
  readonly botItemActivityMarks: BotItemActivityMarks
  readonly chatsByBotKey: ReadonlyMap<string, readonly BotChatTreeChat[]>
  readonly liveChatBotKeys: ReadonlySet<string>
  readonly agentEntryByPaneKey?: ReadonlyMap<string, AgentStatusEntry>
  readonly unassignedItemsOut?: Map<string, readonly MinimalSidebarAttributedItem[]>
  readonly active: MinimalSidebarActiveSelection
  readonly labels: MinimalSidebarRowLabels
  readonly now: number
}): readonly MinimalSidebarRow[] {
  const rows: MinimalSidebarRow[] = []

  for (const botSummary of input.bots) {
    const { bot, botKey, hostId, hostLabel } = botSummary
    const home = input.homeByBotKey.get(botKey)
    const homePath = home?.folderPath ?? ''
    const homeActivityAt = botSummary.lastActivityAt ?? home?.lastActivityAt ?? bot.createdAt ?? 0
    const isBotPaused = Boolean(botSummary.paused ?? bot.paused)
    const isItemsLiveSubscribed = !isBotPaused && input.liveItemBotKeys.has(botKey)
    const isChatTreeLiveSubscribed = !isBotPaused && input.liveChatBotKeys.has(botKey)
    const loadedChats = input.chatsByBotKey.get(botKey)
    const itemEntry = input.itemsByBotKey.get(botKey)

    const { homeItems, byChatId, unassignedItems } = attributeBotItemsToChats({
      bot,
      items: itemEntry?.items ?? [],
      seenEventId: itemEntry?.seenEventId,
      botSeenCursor: input.botSeenCursorByBotKey.get(botKey),
      botItemActivityMarks: input.botItemActivityMarks,
      loadedChats,
      isBotPaused,
      isItemsLiveSubscribed,
      now: input.now
    })
    if (input.unassignedItemsOut && unassignedItems.length > 0) {
      input.unassignedItemsOut.set(botKey, unassignedItems)
    }

    const homeItemFold = foldAttributedItemStatus('idle', homeItems)
    // Keep Home Chat scoped strictly to its own status + Home-attributed items; never forge unassigned Bot-level listedNeedsOwner onto Home (A4).
    const baseHomeStatus: MinimalSidebarStatus =
      isBotPaused || botSummary.offline ? 'idle' : botSummary.homeStatus
    const homeStatus =
      isBotPaused || botSummary.offline
        ? 'idle'
        : maxMinimalStatus(baseHomeStatus, homeItemFold.status)
    const liveHomeUnread =
      !isBotPaused &&
      !botSummary.offline &&
      ((baseHomeStatus === 'done_unread' && botSummary.fallbackUnread) ||
        homeItemFold.unread ||
        homeStatus === 'needs_you' ||
        homeStatus === 'failed')
    const liveHomeStatus = homeStatus === 'done_unread' && !liveHomeUnread ? 'idle' : homeStatus

    const buildBotHomeRow = (): MinimalSidebarRow => ({
      id: `bot-home:${botKey}`,
      settlementKey: `bot-home:${botKey}`,
      kind: 'bot_home',
      origin: 'home',
      isHomeChat: true,
      isTopicChat: false,
      botKey,
      botId: bot.id,
      botName: bot.name,
      ...(homeItems.length > 0 ? { attributedItems: homeItems } : {}),
      hostId,
      hostLabel,
      title: input.labels.homeChat,
      summary: homeItemFold.question || home?.comment.trim() || input.labels.botHomeSummary,
      ...(homeItemFold.question ? { question: homeItemFold.question } : {}),
      status: liveHomeStatus,
      unread: liveHomeUnread,
      lastActivityAt: Math.max(homeActivityAt, homeItemFold.lastActivityAt),
      repoName: '',
      branch: '',
      path: homePath,
      selected: isBotHomeSelected(bot, input.active),
      target: { kind: 'bot_home', bot }
    })

    if (loadedChats && loadedChats.length > 0) {
      const liveHomeChat = loadedChats.find((chat) => chat.origin === 'home' && !chat.closed)
      for (const rawChat of loadedChats) {
        const chat = isChatTreeLiveSubscribed ? rawChat : stripLiveBotChatState(rawChat)
        const isLiveHome = rawChat === liveHomeChat
        const isTopic = !isLiveHome
        const attachedItems = isLiveHome ? homeItems : (byChatId.get(chat.chatId) ?? [])
        const itemFold = foldAttributedItemStatus('idle', attachedItems)
        const rawRootEntry = isChatTreeLiveSubscribed
          ? lookupChatRootEntry(chat, input.agentEntryByPaneKey)
          : undefined
        const rootEntry = isLocalRootEntryCurrentForBotChat(chat, rawRootEntry)
          ? rawRootEntry
          : undefined
        const rootVerdict = rootEntry ? agentVerdictDisplayMark(rootEntry) : null
        const endedWithoutCompletion = Boolean(
          (rootEntry &&
            rootEntry.state === 'done' &&
            (rootVerdict === 'interrupted' || rootVerdict === 'unconfirmed')) ||
          (!rootEntry &&
            (isChatTreeLiveSubscribed || isTopic) &&
            botChatTurnVerdictSuppressesUnread(chat.turnVerdict))
        )
        const chatFaultAt = isChatTreeLiveSubscribed ? botChatFaultVerdictAt(chat) : 0
        const rawChatStatus: MinimalSidebarStatus = isChatTreeLiveSubscribed
          ? mapBotChatToMinimalStatus(chat, rootEntry, input.now)
          : isLiveHome
            ? liveHomeStatus
            : 'idle'
        const baseStatus: MinimalSidebarStatus = isBotPaused
          ? 'idle'
          : maxMinimalStatus(rawChatStatus, itemFold.status)
        const chatUnread =
          !endedWithoutCompletion &&
          (isChatTreeLiveSubscribed
            ? chat.unread || (Boolean(chat.unseen) && Boolean(chat.turnDone))
            : isLiveHome && liveHomeUnread)
        const unread = !isBotPaused && (chatUnread || itemFold.unread)
        const status =
          isLiveHome && unread ? maxMinimalStatus(baseStatus, 'done_unread') : baseStatus
        const title =
          chat.title.trim() || (isLiveHome ? input.labels.homeChat : input.labels.untitledChat)
        const contextLabel = chat.originLabel?.trim() || undefined
        rows.push({
          id: `chat:${botKey}:${chat.chatId}`,
          ...(isLiveHome ? { settlementKey: `bot-home:${botKey}` } : {}),
          kind: 'chat',
          origin: chat.origin,
          isHomeChat: isLiveHome,
          isTopicChat: isTopic,
          ...(contextLabel ? { contextLabel } : {}),
          botKey,
          botId: bot.id,
          botName: bot.name,
          ...(attachedItems.length > 0 ? { attributedItems: attachedItems } : {}),
          hostId,
          hostLabel,
          title,
          summary: itemFold.question || chat.preview?.trim() || chat.originLabel || '',
          ...(itemFold.question ? { question: itemFold.question } : {}),
          status,
          ...(endedWithoutCompletion ? { endedWithoutCompletion: true } : {}),
          unread,
          lastActivityAt: Math.max(
            chat.lastActiveAt || 0,
            chatFaultAt,
            isLiveHome ? homeActivityAt : 0,
            itemFold.lastActivityAt
          ),
          repoName: '',
          branch: '',
          path: homePath,
          selected: isChatSelected(bot, chat, input.active),
          target: { kind: 'chat', bot, chat }
        })
      }
      if (!liveHomeChat) {
        rows.push(buildBotHomeRow())
      }
    } else {
      rows.push(buildBotHomeRow())
    }
  }

  return rows
}
