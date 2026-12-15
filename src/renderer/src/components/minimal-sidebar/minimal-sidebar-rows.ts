import { itemCompletionEvidence } from './minimal-sidebar-read-ledger'
import {
  botChatCompletionEvidence,
  botChatWorkerFailureAt,
  foldAttributedItemStatus,
  homeActivitySource,
  lookupChatRootEntry
} from './minimal-sidebar-bot-row-activity'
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
  findMinimalSidebarHomeChat,
  isBotHomeSelected,
  isChatSelected
} from './minimal-sidebar-row-classification'
import {
  botChatFaultVerdictAt,
  isLocalRootEntryCurrentForBotChat,
  mapAgentEntryToMinimalStatus,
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
  readonly agentEntriesByBotKey?: ReadonlyMap<string, ReadonlyMap<string, AgentStatusEntry>>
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
    const inactive = isBotPaused || botSummary.offline
    const isItemsLiveSubscribed = !inactive && input.liveItemBotKeys.has(botKey)
    const isChatTreeLiveSubscribed = !inactive && input.liveChatBotKeys.has(botKey)
    const loadedChats = input.chatsByBotKey.get(botKey)
    const itemEntry = input.itemsByBotKey.get(botKey)

    const { homeItems, byChatId, unassignedItems } = attributeBotItemsToChats({
      bot,
      items: itemEntry?.items ?? [],
      seenEventId: itemEntry?.seenEventId,
      botSeenCursor: input.botSeenCursorByBotKey.get(botKey),
      botItemActivityMarks: input.botItemActivityMarks,
      loadedChats,
      isBotPaused: inactive,
      includeReadCompletions: isItemsLiveSubscribed,
      isItemsLiveSubscribed,
      now: input.now
    })
    if (input.unassignedItemsOut && unassignedItems.length > 0) {
      input.unassignedItemsOut.set(botKey, unassignedItems)
    }

    const homeItemFold = foldAttributedItemStatus('idle', homeItems)
    const baseHomeStatus = inactive ? 'idle' : botSummary.homeStatus
    const homeStatus = maxMinimalStatus(baseHomeStatus, homeItemFold.status)
    const liveHomeUnread =
      !inactive &&
      ((baseHomeStatus === 'done_unread' && botSummary.homeNativeUnread === true) ||
        homeItemFold.unread ||
        homeStatus === 'needs_you' ||
        homeStatus === 'failed')
    const liveHomeStatus = homeStatus === 'done_unread' && !liveHomeUnread ? 'idle' : homeStatus
    const homeItemEvidence = isItemsLiveSubscribed ? itemCompletionEvidence(homeItems) : []
    const homeEvidence = botSummary.homeCompletion
      ? [botSummary.homeCompletion, ...homeItemEvidence]
      : homeItemEvidence
    const coldHomeSource = homeActivitySource(
      homeStatus,
      botSummary.pairedAsk ? 'idle' : baseHomeStatus,
      homeItemFold.status,
      botSummary.pairedAsk
    )
    const homeDisplayItems = homeItems.filter(
      (item) => item.status !== 'idle' || item.itemStatus !== 'done'
    )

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
      ...(homeDisplayItems.length > 0 ? { attributedItems: homeDisplayItems } : {}),
      hostId,
      hostLabel,
      title: input.labels.homeChat,
      summary: homeItemFold.question || home?.comment.trim() || input.labels.botHomeSummary,
      ...(homeItemFold.question ? { question: homeItemFold.question } : {}),
      status: liveHomeStatus,
      ...(coldHomeSource ? { activitySource: coldHomeSource } : {}),
      ...(botSummary.homePaneKey ? { completionPaneKey: botSummary.homePaneKey } : {}),
      turnInProgress: Boolean(botSummary.homePaneKey && baseHomeStatus === 'working'),
      ...(homeEvidence.length || (botSummary.homePaneKey && baseHomeStatus !== 'idle')
        ? { completionEvidence: homeEvidence }
        : {}),
      ...(botSummary.homeEndedWithoutCompletion ? { endedWithoutCompletion: true } : {}),
      ...(inactive ? { suppressReadLedger: true } : {}),
      unread: liveHomeUnread,
      lastActivityAt: Math.max(homeActivityAt, homeItemFold.lastActivityAt),
      repoName: '',
      branch: '',
      path: homePath,
      selected: isBotHomeSelected(bot, input.active),
      target: { kind: 'bot_home', bot }
    })

    if (loadedChats && loadedChats.length > 0) {
      const liveHomeChat = findMinimalSidebarHomeChat(loadedChats)
      for (const rawChat of loadedChats) {
        const chat = isChatTreeLiveSubscribed ? rawChat : stripLiveBotChatState(rawChat)
        const isLiveHome = rawChat === liveHomeChat
        const isTopic = !isLiveHome
        const attachedItems = isLiveHome ? homeItems : (byChatId.get(chat.chatId) ?? [])
        const itemFold = foldAttributedItemStatus('idle', attachedItems)
        const rawRootEntry = isChatTreeLiveSubscribed
          ? lookupChatRootEntry(
              chat,
              input.agentEntriesByBotKey?.get(botKey) ?? input.agentEntryByPaneKey
            )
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
            botChatTurnVerdictSuppressesUnread(chat.turnVerdict)) ||
          rawRootEntry?.sessionBoundary ||
          (isLiveHome && !isChatTreeLiveSubscribed && botSummary.homeEndedWithoutCompletion)
        )
        const chatFaultAt = isChatTreeLiveSubscribed ? botChatFaultVerdictAt(chat) : 0
        const workerFailureAt =
          isChatTreeLiveSubscribed && !isLiveHome ? botChatWorkerFailureAt(chat) : 0
        const rawChatStatus: MinimalSidebarStatus = isChatTreeLiveSubscribed
          ? mapBotChatToMinimalStatus(chat, rootEntry, input.now)
          : isLiveHome
            ? liveHomeStatus
            : 'idle'
        const pairedAsk = isLiveHome && !inactive && botSummary.pairedAsk
        const baseStatus = inactive
          ? 'idle'
          : pairedAsk
            ? 'needs_you'
            : maxMinimalStatus(rawChatStatus, itemFold.status)
        const chatUnread =
          !endedWithoutCompletion &&
          (isChatTreeLiveSubscribed
            ? chat.unread || (Boolean(chat.unseen) && Boolean(chat.turnDone))
            : isLiveHome && liveHomeUnread)
        const unread = !inactive && (chatUnread || itemFold.unread)
        const status = baseStatus
        const itemEvidence = isItemsLiveSubscribed ? itemCompletionEvidence(attachedItems) : []
        const turn = endedWithoutCompletion
          ? undefined
          : isChatTreeLiveSubscribed
            ? botChatCompletionEvidence(chat, rootEntry)
            : isLiveHome
              ? botSummary.homeCompletion
              : undefined
        const completionEvidence = turn ? [turn, ...itemEvidence] : itemEvidence
        const sessionId = chat.liveSessionId || chat.chatId
        const paneKey = chat.run?.paneKey || (sessionId ? chatPaneKey(sessionId) : undefined)
        const ownStatus =
          chat.live === 'replying'
            ? 'working'
            : chat.live === 'needs-you'
              ? 'needs_you'
              : mapAgentEntryToMinimalStatus(rootEntry, false, input.now)
        const activitySource =
          isLiveHome && !inactive
            ? isChatTreeLiveSubscribed
              ? homeActivitySource(
                  status,
                  chatFaultAt ? 'failed' : ownStatus,
                  itemFold.status,
                  pairedAsk,
                  chat
                )
              : coldHomeSource
            : undefined
        const displayItems = attachedItems.filter(
          (item) => item.status !== 'idle' || item.itemStatus !== 'done'
        )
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
          ...(displayItems.length > 0 ? { attributedItems: displayItems } : {}),
          hostId,
          hostLabel,
          title,
          summary: itemFold.question || chat.preview?.trim() || chat.originLabel || '',
          ...(itemFold.question ? { question: itemFold.question } : {}),
          status,
          ...(activitySource ? { activitySource } : {}),
          ...(inactive ? { suppressReadLedger: true } : {}),
          ...(paneKey ? { completionPaneKey: paneKey } : {}),
          turnInProgress: isChatTreeLiveSubscribed
            ? chat.live === 'replying' || rootEntry?.state === 'working'
            : isLiveHome && Boolean(botSummary.homePaneKey && baseHomeStatus === 'working'),
          ...(isChatTreeLiveSubscribed || completionEvidence.length ? { completionEvidence } : {}),
          activityEventAt:
            Math.max(
              chatFaultAt,
              workerFailureAt,
              turn?.at ?? 0,
              rootEntry?.mainAgent?.stateStartedAt ?? 0
            ) || undefined,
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
