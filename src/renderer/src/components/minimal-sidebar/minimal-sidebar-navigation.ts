import { openBotHomeTab } from '@/lib/bot-catalog'
import { openBotFromSidebar, openBotHomePanelFromSidebar } from '@/components/bots/BotRow'
import { openBotItem } from '@/components/bots/items/bot-item-open'
import { openBotSession, openWorkspaceChatRow } from '@/components/bots/bot-session-open'
import { activateWorktreeAgentPane } from '@/components/sidebar/workspace-card/activity/use-worktree-agent-activation'
import { activateWorktreeFromSidebar } from '@/lib/workspace/activation/sidebar-worktree-activation'
import type { MinimalSidebarTarget } from './minimal-sidebar-types'

export {
  clearMinimalSidebarTargetUnread,
  type MinimalSidebarMarkReadOptions
} from './minimal-sidebar-settle-unread'

export function openMinimalSidebarTarget(
  target: MinimalSidebarTarget,
  onAfterOpen: () => void,
  onOpened?: () => void
): void {
  switch (target.kind) {
    case 'item': {
      openBotHomePanelFromSidebar(target.bot, () => {
        openBotItem(target.bot, target.uid)
        onOpened?.()
        onAfterOpen()
      })
      return
    }
    case 'chat': {
      if (target.chat.closed || target.chat.run) {
        // Admit target Bot Home on every host (local or remote) so history/run lookup targets the right host.
        openBotFromSidebar(target.bot, () => {
          openWorkspaceChatRow(target.bot, target.chat)
          onOpened?.()
          onAfterOpen()
        })
        return
      }
      if (target.chat.origin === 'home') {
        void openBotHomeTab(target.bot).then(
          (opened) => {
            if (opened) {
              onOpened?.()
              onAfterOpen()
            }
          },
          () => undefined
        )
        return
      }
      openBotSession(target.bot, target.chat.chatId)
      onOpened?.()
      onAfterOpen()
      return
    }
    case 'bot_home': {
      void openBotHomeTab(target.bot).then(
        (opened) => {
          if (opened) {
            onOpened?.()
            onAfterOpen()
          }
        },
        () => undefined
      )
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
      onOpened?.()
      onAfterOpen()
    }
  }
}
