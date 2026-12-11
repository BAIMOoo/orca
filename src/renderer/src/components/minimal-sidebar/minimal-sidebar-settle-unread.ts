import { useAppStore } from '@/store/index'
import { isBotItemsReadCurrent } from '@/components/bots/items/use-bot-items'
import { botRefKey, callBotRpc } from '@/lib/bot-hosts'
import { markBotItemsSeen, readBotItemsSeen } from '@/lib/bot-items-seen'
import {
  botItemMarkKey,
  botItemOthersLast,
  readBotItemMark,
  readBotItemMarkPatch,
  type BotItemActivityMarks
} from '@/components/activity/inbox/activity-inbox-bot-item-marks'
import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type { Bot } from '../../../../shared/bot-types'
import {
  botItemEventId,
  parseBotItemEventId,
  type BotItem
} from '../../../../shared/bots/bot-items'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { isMinimalBotItemUnread } from './minimal-sidebar-row-classification'
import { hasOtherUnacknowledgedWorkspacePanes } from './minimal-sidebar-workspace-unread-check'
import type { MinimalSidebarLiveBotCache } from './MinimalSidebarBotSubscriptions'
import type {
  MinimalSidebarAttributedItem,
  MinimalSidebarStatus,
  MinimalSidebarTarget
} from './minimal-sidebar-types'

export type MinimalSidebarMarkReadOptions = {
  readonly status: MinimalSidebarStatus
  readonly unread?: boolean
  readonly attributedItems?: readonly MinimalSidebarAttributedItem[]
  readonly liveCache?: MinimalSidebarLiveBotCache
}

export function markDoneBotItemsRead(
  bot: Bot,
  items: readonly BotItem[],
  liveCache?: MinimalSidebarLiveBotCache
): void {
  const doneItems = items.filter((item) => item.status === 'done')
  if (doneItems.length === 0) {
    return
  }
  const store = useAppStore.getState()
  const patch: Record<string, ReturnType<typeof readBotItemMarkPatch>> = {}
  for (const item of doneItems) {
    const key = botItemMarkKey(bot, item)
    patch[key] = readBotItemMarkPatch(store.botItemActivityMarks[key], item)
  }
  store.applyBotItemActivityMarks(patch)

  const botKey = botRefKey(bot)
  const snapshot = liveCache?.getSnapshot()
  if (!snapshot?.liveItemBotKeys.has(botKey)) {
    return
  }
  const source = snapshot.itemsByBotKey.get(botKey)?.source
  // Check live read freshness synchronously (avoiding 1-frame effect lag) and require all closed pages loaded.
  if (!source || Boolean(source.nextClosedCursor) || !isBotItemsReadCurrent(bot, source)) {
    return
  }
  const trackedItems = source.items.filter(
    (item) => item.status === 'needs_you' || item.status === 'done'
  )
  if (trackedItems.length === 0) {
    return
  }
  const storeMarks = useAppStore.getState().botItemActivityMarks
  const effectiveMarks: Record<string, BotItemActivityMarks[string]> = { ...storeMarks }
  for (const [markKey, nextMark] of Object.entries(patch)) {
    if (nextMark === null) {
      delete effectiveMarks[markKey]
    } else {
      effectiveMarks[markKey] = nextMark
    }
  }
  const botSeenCursor = readBotItemsSeen(bot)
  const allRead = trackedItems.every((item) => {
    const mark = readBotItemMark(effectiveMarks, bot, item)
    return !isMinimalBotItemUnread(item, {
      seenEventId: source.seenEventId,
      botSeenCursor,
      mark
    })
  })
  if (!allRead) {
    return
  }
  const hostSeenCursor = Math.max(
    botSeenCursor,
    source.seenEventId !== undefined ? (parseBotItemEventId(source.seenEventId) ?? 0) : 0
  )
  const upTo = Math.max(...trackedItems.map(botItemOthersLast))
  if (upTo > hostSeenCursor) {
    void markBotItemsSeen(bot, botItemEventId(upTo))
  }
}

function clearHomeWorkspaceUnreadIfSafe(
  bot: Bot,
  liveCache: MinimalSidebarLiveBotCache | undefined,
  homeSessionId: string | null | undefined,
  homePaneKey: string | undefined
): void {
  const botKey = botRefKey(bot)
  const snapshot = liveCache?.getSnapshot()
  const isChatTreeLiveSubscribed =
    !bot.paused &&
    Boolean(snapshot?.liveChatBotKeys.has(botKey)) &&
    Boolean(snapshot?.freshChatBotKeys.has(botKey))
  const cachedChats = snapshot?.chatsByBotKey.get(botKey)
  if (!isChatTreeLiveSubscribed || !cachedChats) {
    return
  }
  const hasOtherUnreadChats = cachedChats.some(
    (candidate) =>
      candidate.chatId !== homeSessionId &&
      candidate.chatId !== bot.chatSessionId &&
      (candidate.unread || Boolean(candidate.unseen))
  )
  if (hasOtherUnreadChats) {
    return
  }
  const selfPaneKeys = new Set<string>(
    [
      homePaneKey,
      homeSessionId ? chatPaneKey(homeSessionId) : undefined,
      bot.chatSessionId ? chatPaneKey(bot.chatSessionId) : undefined
    ].filter((key): key is string => Boolean(key))
  )
  const store = useAppStore.getState()
  const homeWorkspaceId = folderWorkspaceKey(bot.folderWorkspaceId)
  if (!hasOtherUnacknowledgedWorkspacePanes(store, homeWorkspaceId, bot.hostId, selfPaneKeys)) {
    store.setWorkspaceUnreadByUser(homeWorkspaceId, false, bot.hostId)
  }
}

function settleBotChatUnread(
  target: Extract<MinimalSidebarTarget, { kind: 'chat' }>,
  options: MinimalSidebarMarkReadOptions
): void {
  if (options.attributedItems && options.attributedItems.length > 0) {
    markDoneBotItemsRead(
      target.bot,
      options.attributedItems.map((entry) => entry.item),
      options.liveCache
    )
  }
  const shouldMark =
    options.status === 'done_unread' ||
    Boolean(target.chat.unseen) ||
    target.chat.unread ||
    Boolean(options.unread)
  if (!shouldMark) {
    return
  }
  const botKey = botRefKey(target.bot)
  const paneKey =
    target.chat.turnDone?.paneKey ??
    (!target.chat.run && target.chat.chatId ? chatPaneKey(target.chat.chatId) : undefined)
  if (paneKey) {
    useAppStore.getState().acknowledgeAgents([paneKey], undefined, 'explicit')
  }
  options.liveCache?.markChatSeenOptimistic(botKey, target.chat.chatId)
  void callBotRpc(target.bot, 'bots.chats.seen', {
    sessionIds: [target.chat.chatId]
  }).catch(() => undefined)
  if (target.chat.origin === 'home' && !target.chat.closed) {
    clearHomeWorkspaceUnreadIfSafe(target.bot, options.liveCache, target.chat.chatId, paneKey)
  }
}

function settleBotHomeUnread(
  target: Extract<MinimalSidebarTarget, { kind: 'bot_home' }>,
  options: MinimalSidebarMarkReadOptions
): void {
  if (options.attributedItems && options.attributedItems.length > 0) {
    markDoneBotItemsRead(
      target.bot,
      options.attributedItems.map((entry) => entry.item),
      options.liveCache
    )
  }
  if (options.status !== 'done_unread' && !options.unread) {
    return
  }
  const botKey = botRefKey(target.bot)
  const cachedChats = options.liveCache?.getSnapshot().chatsByBotKey.get(botKey)
  const homeChat = cachedChats?.find((chat) => chat.origin === 'home' && !chat.closed)
  const homeSessionId = homeChat?.chatId ?? target.bot.chatSessionId
  const homePaneKey =
    homeChat?.turnDone?.paneKey ?? (homeSessionId ? chatPaneKey(homeSessionId) : undefined)
  if (homePaneKey) {
    useAppStore.getState().acknowledgeAgents([homePaneKey], undefined, 'explicit')
  }
  if (homeSessionId) {
    options.liveCache?.markChatSeenOptimistic(botKey, homeSessionId)
    void callBotRpc(target.bot, 'bots.chats.seen', {
      sessionIds: [homeSessionId]
    }).catch(() => undefined)
  }
  clearHomeWorkspaceUnreadIfSafe(target.bot, options.liveCache, homeSessionId, homePaneKey)
}

export function clearMinimalSidebarTargetUnread(
  target: MinimalSidebarTarget,
  options?: MinimalSidebarMarkReadOptions
): void {
  if (
    !options ||
    options.status === 'needs_you' ||
    options.status === 'failed' ||
    options.status === 'working'
  ) {
    return
  }
  switch (target.kind) {
    case 'chat': {
      settleBotChatUnread(target, options)
      break
    }
    case 'bot_home': {
      settleBotHomeUnread(target, options)
      break
    }
    case 'session': {
      // Acknowledge ONLY this session's pane — never invoke workspace-wide setWorkspaceUnreadByUser so sibling sessions keep their unread state (A2).
      useAppStore.getState().acknowledgeAgents([target.paneKey], undefined, 'explicit')
      break
    }
    case 'closed_session':
      break
  }
}
