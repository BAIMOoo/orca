import { openBotHomeTab } from '@/lib/bot-catalog'
import { openBotHomePanelFromSidebar } from '@/components/bots/BotRow'
import { openBotItem } from '@/components/bots/items/bot-item-open'
import { openBotSession, openWorkspaceChatRow } from '@/components/bots/bot-session-open'
import { activateWorktreeFromSidebar } from '@/lib/workspace/activation/sidebar-worktree-activation'
import type { MinimalSidebarTarget } from './minimal-sidebar-types'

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
      if (target.chat.run || target.chat.closed) {
        openWorkspaceChatRow(target.bot, target.chat)
      } else if (target.chat.origin === 'home') {
        void openBotHomeTab(target.bot)
      } else {
        openBotSession(target.bot, target.chat.chatId)
      }
      onAfterOpen()
      return
    }
    case 'bot_home': {
      void openBotHomeTab(target.bot)
      onAfterOpen()
      return
    }
    case 'worktree': {
      void activateWorktreeFromSidebar(target.worktreeId, target.hostId)
      onAfterOpen()
    }
  }
}
