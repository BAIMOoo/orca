import { useAppStore } from '@/store/index'
import { openBotHomeTab } from '@/lib/bot-catalog'
import { botRefKey, callBotRpc } from '@/lib/bot-hosts'
import { markBotItemsSeen, readBotItemsSeen } from '@/lib/bot-items-seen'
import {
  botItemMarkKey,
  botItemOthersLast,
  readBotItemMark,
  readBotItemMarkPatch,
  type BotItemActivityMarks
} from '@/components/activity/inbox/activity-inbox-bot-item-marks'
import { openBotFromSidebar, openBotHomePanelFromSidebar } from '@/components/bots/BotRow'
import { openBotItem } from '@/components/bots/items/bot-item-open'
import { openBotSession, openWorkspaceChatRow } from '@/components/bots/bot-session-open'
import { activateWorktreeAgentPane } from '@/components/sidebar/workspace-card/activity/use-worktree-agent-activation'
import { activateWorktreeFromSidebar } from '@/lib/workspace/activation/sidebar-worktree-activation'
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
  if (!entry) {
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
      options.liveCache?.markChatSeenOptimistic(botRefKey(target.bot), target.chat.chatId)
      void callBotRpc(target.bot, 'bots.chats.seen', {
        sessionIds: [target.chat.chatId]
      }).catch(() => undefined)
      if (target.chat.origin === 'home') {
        useAppStore
          .getState()
          .setWorkspaceUnreadByUser(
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
      useAppStore
        .getState()
        .setWorkspaceUnreadByUser(
          folderWorkspaceKey(target.bot.folderWorkspaceId),
          false,
          target.bot.hostId
        )
      if (target.bot.chatSessionId) {
        options.liveCache?.markChatSeenOptimistic(botRefKey(target.bot), target.bot.chatSessionId)
        void callBotRpc(target.bot, 'bots.chats.seen', {
          sessionIds: [target.bot.chatSessionId]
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

export function openMinimalSidebarTarget(
  target: MinimalSidebarTarget,
  onAfterOpen: () => void
): void {
  switch (target.kind) {
    case 'item': {
      openBotHomePanelFromSidebar(target.bot, () => {
        openBotItem(target.bot, target.uid)
        onAfterOpen()
      })
      return
    }
    case 'chat': {
      if (target.chat.closed || target.chat.run) {
        // Admit target Bot Home on every host (local or remote) so history/run lookup targets the right host.
        openBotFromSidebar(target.bot, () => {
          openWorkspaceChatRow(target.bot, target.chat)
          onAfterOpen()
        })
        return
      }
      if (target.chat.origin === 'home') {
        void openBotHomeTab(target.bot)
      } else {
        openBotSession(target.bot, target.chat.chatId)
      }
      onAfterOpen()
      return
    }
    case 'bot_home': {
      if (target.preferLastActiveTab) {
        openBotFromSidebar(target.bot, onAfterOpen)
        return
      }
      void openBotHomeTab(target.bot)
      onAfterOpen()
      return
    }
    case 'worktree': {
      if (target.agentPane) {
        activateWorktreeAgentPane(
          target.worktreeId,
          target.agentPane.tabId,
          target.agentPane.paneKey,
          target.hostId,
          { revealInSidebar: false }
        )
      } else {
        void activateWorktreeFromSidebar(target.worktreeId, target.hostId)
      }
      onAfterOpen()
    }
  }
}
