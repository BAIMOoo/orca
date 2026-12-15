import { openBotHomeTab } from '@/lib/bot-catalog'
import { openBotFromSidebar } from '@/components/bots/BotRow'
import { openBotChatTab, openWorkspaceChatRow } from '@/components/bots/bot-session-open'
import { openBotItem } from '@/components/bots/items/bot-item-open'
import { callBotRpc } from '@/lib/bot-hosts'
import { activateWorktreeAgentPane } from '@/components/sidebar/workspace-card/activity/use-worktree-agent-activation'
import { activateTabAndFocusPane } from '@/lib/workspace/tabs/activate-tab-and-focus-pane'
import { activateTerminalTabOnOwner } from '@/lib/workspace/tabs/terminal-tab-owner-activation'
import { isExecutionHostForWorktree } from '@/lib/workspace/ownership/qualified-worktree-execution-owner'
import { getPtyExecutionHost } from '../../../../shared/terminal/pty/lifecycle/terminal-execution-host'
import { parsePaneKey } from '../../../../shared/workspace-layout/stable-pane-id'
import { activateAndRevealWorkspace } from '@/lib/workspace/activation/worktree-activation'
import { launchAgentInNewTabWithOutcome } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab'
import { readAgentLaunchPreferencesForWorktree } from '@/runtime/agent-launch-settings/use-host-agent-launch-preferences'
import { useAppStore } from '@/store/index'
import { isTuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent-config'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import type { Bot } from '../../../../shared/bot-types'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { openMinimalSidebarClosedSession } from './minimal-sidebar-closed-session-resume'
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
      if (target.isStructuredChat) {
        activateWorktreeAgentPane(target.worktreeId, target.tabId, target.paneKey, target.hostId, {
          revealInSidebar: false
        })
      } else if (!openTerminalSession(target)) {
        onCancelled?.()
        return
      }
      onOpened?.()
      onAfterOpen()
      return
    }
    case 'closed_session': {
      openMinimalSidebarClosedSession(target, onAfterOpen, onOpened, onCancelled)
      return
    }
    case 'chat': {
      if (target.chat.run) {
        openBotFromSidebar(target.bot, () => {
          openWorkspaceChatRow(target.bot, target.chat)
          onOpened?.()
          onAfterOpen()
        })
        return
      }
      if (target.chat.origin === 'home' && !target.chat.closed) {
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
      // Open both live and closed Bot Topics via `openBotChatTab` so closed Topics reopen as live tabs (B19) and failed opens roll back viewed protection (B13).
      void openBotChatTab(target.bot, target.chat.chatId).then(
        (opened) => {
          if (opened) {
            void callBotRpc(target.bot, 'bots.chats.seen', {
              sessionIds: [target.chat.chatId]
            }).catch(() => undefined)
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

function openTerminalSession(target: Extract<MinimalSidebarTarget, { kind: 'session' }>): boolean {
  const state = useAppStore.getState()
  const terminal = state.unifiedTabsByWorktree[target.worktreeId]?.find(
    (tab) => tab.id === target.tabId && tab.contentType === 'terminal'
  )
  const pane = parsePaneKey(target.paneKey)
  if (!terminal || (pane && pane.tabId !== terminal.entityId)) {
    return false
  }
  const tabId = terminal.entityId
  const leafId = pane?.leafId ?? null
  const pty =
    (leafId ? state.terminalLayoutsByTabId[tabId]?.ptyIdsByLeafId?.[leafId] : undefined) ??
    state.ptyIdsByTabId[tabId]?.[0]
  const ptyHost = getPtyExecutionHost(pty)
  if (
    (ptyHost && !isExecutionHostForWorktree(state, target.worktreeId, target.hostId, ptyHost)) ||
    !activateAndRevealWorkspace(target.worktreeId, {
      executionHostId: target.hostId,
      revealInSidebar: false
    })
  ) {
    return false
  }
  activateTabAndFocusPane(tabId, leafId, {
    flashFocusedPane: true,
    scrollToBottomIfOutputSinceLastView: true
  })
  activateTerminalTabOnOwner(target.worktreeId, tabId, leafId)
  return true
}

export function resolveDefaultProjectChatAgent(worktreeId: string): TuiAgent {
  const state = useAppStore.getState()
  const prefs = readAgentLaunchPreferencesForWorktree(state, worktreeId)
  const preferred = prefs.defaultTuiAgent ?? state.settings?.defaultTuiAgent
  return preferred && isTuiAgent(preferred) ? preferred : 'claude'
}

/** One-click new chat directly inside a Project's primary directory (zero modal, switches focus cleanly — B4). */
export function launchNewProjectSession(
  project: Pick<MinimalSidebarProject, 'primaryWorktreeId' | 'hostId'>,
  onAfterOpen?: () => void
): void {
  const agent = resolveDefaultProjectChatAgent(project.primaryWorktreeId)
  const activateTargetWorkspace = (): boolean =>
    activateAndRevealWorkspace(project.primaryWorktreeId, {
      executionHostId: project.hostId,
      providesInitialSurface: true,
      revealInSidebar: false
    }) !== false
  const outcome = launchAgentInNewTabWithOutcome({
    requestId: createNonSecureContextUuid(),
    agent,
    worktreeId: project.primaryWorktreeId,
    requestedSurface: 'chat',
    selectedExecutionHostId: project.hostId,
    workspaceExecutionHostId: project.hostId,
    beforeSurfaceOpen: () => activateTargetWorkspace()
  })
  if (outcome && !('refused' in outcome)) {
    const state = useAppStore.getState()
    if (
      state.activeWorktreeId !== project.primaryWorktreeId ||
      state.activeView !== 'terminal' ||
      (state.activeWorkspaceExecutionHostId !== null &&
        state.activeWorkspaceExecutionHostId !== project.hostId)
    ) {
      activateTargetWorkspace()
    }
    if (outcome.surface.kind === 'local-chat' || outcome.surface.kind === 'local-terminal') {
      useAppStore
        .getState()
        .activateTab(outcome.surface.tabId, { worktreeId: project.primaryWorktreeId })
    }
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
