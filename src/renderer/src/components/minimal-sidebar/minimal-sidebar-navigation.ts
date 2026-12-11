import { openBotHomeTab } from '@/lib/bot-catalog'
import { openBotFromSidebar } from '@/components/bots/BotRow'
import { openBotSession, openWorkspaceChatRow } from '@/components/bots/bot-session-open'
import { openBotItem } from '@/components/bots/items/bot-item-open'
import { activateWorktreeAgentPane } from '@/components/sidebar/workspace-card/activity/use-worktree-agent-activation'
import { activateAiVaultStructuredSession } from '@/lib/agent-session/open/activate-ai-vault-structured-session'
import { launchAgentInNewTabWithOutcome } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab'
import { readAgentLaunchPreferencesForWorktree } from '@/runtime/agent-launch-settings/use-host-agent-launch-preferences'
import { useAppStore } from '@/store/index'
import { isTuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent-config'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import type { Bot } from '../../../../shared/bot-types'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import type { MinimalSidebarProject, MinimalSidebarTarget } from './minimal-sidebar-types'

export {
  clearMinimalSidebarTargetUnread,
  type MinimalSidebarMarkReadOptions
} from './minimal-sidebar-settle-unread'

/**
 * Opens an existing sidebar target WITHOUT ever triggering empty-workspace auto-seeding
 * (`activateWorktreeFromSidebar` / `reseedEmptiedWorkspace` is strictly forbidden — Invariant 1).
 */
export function openMinimalSidebarTarget(
  target: MinimalSidebarTarget,
  onAfterOpen: () => void,
  onOpened?: () => void,
  onCancelled?: () => void
): void {
  switch (target.kind) {
    case 'session': {
      activateWorktreeAgentPane(target.worktreeId, target.tabId, target.paneKey, target.hostId, {
        revealInSidebar: false
      })
      onOpened?.()
      onAfterOpen()
      return
    }
    case 'closed_session': {
      void activateAiVaultStructuredSession({
        structuredSession: {
          workspaceId: target.workspaceId,
          sessionId: target.sessionId
        },
        ...(target.agent ? { agent: target.agent } : {}),
        executionHostId: target.hostId
      }).then(
        (opened) => {
          if (opened) {
            onOpened?.()
            onAfterOpen()
          } else {
            onCancelled?.()
          }
        },
        () => {
          onCancelled?.()
        }
      )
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
            } else {
              onCancelled?.()
            }
          },
          () => {
            onCancelled?.()
          }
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
          } else {
            onCancelled?.()
          }
        },
        () => {
          onCancelled?.()
        }
      )
    }
  }
}

export function resolveDefaultProjectChatAgent(worktreeId: string): TuiAgent {
  const state = useAppStore.getState()
  const prefs = readAgentLaunchPreferencesForWorktree(state, worktreeId)
  const preferred = prefs.defaultTuiAgent ?? state.settings?.defaultTuiAgent
  return preferred && isTuiAgent(preferred) ? preferred : 'claude'
}

/** One-click new chat directly inside a Project's primary directory (zero modal, no extra worktree). */
export function launchNewProjectSession(
  project: Pick<MinimalSidebarProject, 'primaryWorktreeId' | 'hostId'>,
  onAfterOpen?: () => void
): void {
  const agent = resolveDefaultProjectChatAgent(project.primaryWorktreeId)
  const outcome = launchAgentInNewTabWithOutcome({
    requestId: createNonSecureContextUuid(),
    agent,
    worktreeId: project.primaryWorktreeId,
    requestedSurface: 'chat',
    selectedExecutionHostId: project.hostId,
    workspaceExecutionHostId: project.hostId
  })
  if (outcome && !('refused' in outcome)) {
    onAfterOpen?.()
  }
}

export function openMinimalSidebarAttributedItem(
  bot: Bot,
  uid: string,
  onAfterOpen?: () => void
): void {
  openBotFromSidebar(bot, () => {
    openBotItem(bot, uid)
    onAfterOpen?.()
  })
}
