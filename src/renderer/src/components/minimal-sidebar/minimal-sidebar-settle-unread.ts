import { useAppStore } from '@/store/index'
import { botRefKey, callBotRpc } from '@/lib/bot-hosts'
import { markBotItemsSeen, readBotItemsSeen } from '@/lib/bot-items-seen'
import {
  botItemMarkKey,
  botItemOthersLast,
  readBotItemMark,
  readBotItemMarkPatch,
  type BotItemActivityMarks
} from '@/components/activity/inbox/activity-inbox-bot-item-marks'
import { botItemEventId, parseBotItemEventId } from '../../../../shared/bots/bot-items'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { isMinimalBotItemUnread } from './minimal-sidebar-row-classification'
import type { MinimalSidebarLiveBotCache } from './MinimalSidebarBotSubscriptions'
import type { MinimalSidebarStatus, MinimalSidebarTarget } from './minimal-sidebar-types'

export type MinimalSidebarMarkReadOptions = {
  readonly status: MinimalSidebarStatus
  readonly unread?: boolean
  readonly liveCache?: MinimalSidebarLiveBotCache
}

function markDoneItemRead(
  target: Extract<MinimalSidebarTarget, { kind: 'item' }>,
  liveCache?: MinimalSidebarLiveBotCache
): void {
  const store = useAppStore.getState()
  const key = botItemMarkKey(target.bot, target.item)
  const nextMark = readBotItemMarkPatch(store.botItemActivityMarks[key], target.item)
  store.applyBotItemActivityMarks({ [key]: nextMark })

  const botKey = botRefKey(target.bot)
  const snapshot = liveCache?.getSnapshot()
  if (!snapshot?.liveItemBotKeys.has(botKey)) {
    return
  }
  const entry = snapshot.itemsByBotKey.get(botKey)
  // Only advance the whole-bot seen cursor when the read is fresh and covers every closed page.
  if (!entry || entry.current !== true || Boolean(entry.nextClosedCursor)) {
    return
  }
  const trackedItems = entry.items.filter(
    (item) => item.status === 'needs_you' || item.status === 'done'
  )
  if (trackedItems.length === 0) {
    return
  }
  const storeMarks = useAppStore.getState().botItemActivityMarks
  const effectiveMarks: BotItemActivityMarks =
    nextMark === null
      ? Object.fromEntries(Object.entries(storeMarks).filter(([markKey]) => markKey !== key))
      : { ...storeMarks, [key]: nextMark }
  const botSeenCursor = readBotItemsSeen(target.bot)
  const allRead = trackedItems.every((item) => {
    const mark = readBotItemMark(effectiveMarks, target.bot, item)
    return !isMinimalBotItemUnread(item, {
      seenEventId: entry.seenEventId,
      botSeenCursor,
      mark
    })
  })
  if (!allRead) {
    return
  }
  const hostSeenCursor = Math.max(
    botSeenCursor,
    entry.seenEventId !== undefined ? (parseBotItemEventId(entry.seenEventId) ?? 0) : 0
  )
  const upTo = Math.max(...trackedItems.map(botItemOthersLast))
  if (upTo > hostSeenCursor) {
    void markBotItemsSeen(target.bot, botItemEventId(upTo))
  }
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
    case 'item': {
      if (target.item.status === 'done') {
        markDoneItemRead(target, options.liveCache)
      }
      return
    }
    case 'chat': {
      const shouldMark =
        options.status === 'done_unread' ||
        Boolean(target.chat.unseen) ||
        target.chat.unread ||
        Boolean(options.unread)
      if (!shouldMark) {
        return
      }
      const botKey = botRefKey(target.bot)
      const store = useAppStore.getState()
      const cachedChats = options.liveCache?.getSnapshot().chatsByBotKey.get(botKey)
      const hasOtherUnreadChats = Boolean(
        cachedChats?.some(
          (candidate) =>
            candidate.chatId !== target.chat.chatId &&
            (candidate.unread || Boolean(candidate.unseen))
        )
      )
      if (target.chat.turnDone?.paneKey) {
        store.acknowledgeAgents([target.chat.turnDone.paneKey], undefined, 'explicit')
      }
      options.liveCache?.markChatSeenOptimistic(botKey, target.chat.chatId)
      void callBotRpc(target.bot, 'bots.chats.seen', {
        sessionIds: [target.chat.chatId]
      }).catch(() => undefined)
      // Avoid blanket workspace clear when another topic chat under the same bot still has unread turns.
      if (target.chat.origin === 'home' && !hasOtherUnreadChats) {
        store.setWorkspaceUnreadByUser(
          folderWorkspaceKey(target.bot.folderWorkspaceId),
          false,
          target.bot.hostId
        )
      }
      return
    }
    case 'bot_home': {
      if (options.status !== 'done_unread' && !options.unread) {
        return
      }
      const botKey = botRefKey(target.bot)
      const store = useAppStore.getState()
      const cachedChats = options.liveCache?.getSnapshot().chatsByBotKey.get(botKey)
      const homeChat = cachedChats?.find((chat) => chat.origin === 'home' && !chat.closed)
      const hasOtherUnreadChats = Boolean(
        cachedChats?.some(
          (candidate) =>
            candidate !== homeChat &&
            candidate.chatId !== target.bot.chatSessionId &&
            (candidate.unread || Boolean(candidate.unseen))
        )
      )
      if (homeChat?.turnDone?.paneKey) {
        store.acknowledgeAgents([homeChat.turnDone.paneKey], undefined, 'explicit')
      }
      if (!hasOtherUnreadChats) {
        store.setWorkspaceUnreadByUser(
          folderWorkspaceKey(target.bot.folderWorkspaceId),
          false,
          target.bot.hostId
        )
      }
      const homeSessionId = homeChat?.chatId ?? target.bot.chatSessionId
      if (homeSessionId) {
        options.liveCache?.markChatSeenOptimistic(botKey, homeSessionId)
        void callBotRpc(target.bot, 'bots.chats.seen', {
          sessionIds: [homeSessionId]
        }).catch(() => undefined)
      }
      return
    }
    case 'worktree': {
      if (options.status !== 'done_unread' && !options.unread) {
        return
      }
      useAppStore.getState().setWorkspaceUnreadByUser(target.worktreeId, false, target.hostId)
    }
  }
}
