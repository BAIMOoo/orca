import type { TabReference } from '@/components/tab-bar/pane-actions/tab-reference'
import { isExecutionHostForWorktree } from '@/lib/workspace/ownership/qualified-worktree-execution-owner'
import type { WorktreeRuntimeOwnerState } from '@/lib/workspace/ownership/worktree-runtime-owner-state'
import { structuredAgentSessionOwnerForTab } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { structuredAgentSessionTabId } from '../../../../shared/agent-session/view/chat-pane-address'
import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import { OWNER_UNMADE_HOME_ID } from '../../../../shared/bots/bot-chat-tree-homes'
import { botHomePlaceholderAccount } from '../../../../shared/bots/bot-home-of'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import {
  parseLegacyNumericPaneKey,
  parsePaneKey
} from '../../../../shared/workspace-layout/stable-pane-id'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import { isMinimalSidebarHomeChat } from './minimal-sidebar-row-classification'
import type { MinimalSidebarRow } from './minimal-sidebar-types'

type CopyTab = Pick<Tab, 'id' | 'entityId' | 'contentType' | 'worktreeId' | 'executionHostId'>
type CopyAgentStatus = Pick<AgentStatusEntry, 'orcaSessionId' | 'providerSession'>
type CopyIdsState = WorktreeRuntimeOwnerState & {
  readonly unifiedTabsByWorktree: Readonly<Record<string, readonly CopyTab[]>>
  readonly agentStatusByPaneKey?: ReadonlyMap<string, CopyAgentStatus>
}
type CopyIds = { tabReference: TabReference | null; sessionId: string | null }

function realBotSessionId(value: string | null | undefined): string | null {
  const id = value?.trim()
  return id && id !== OWNER_UNMADE_HOME_ID && botHomePlaceholderAccount(id) === null ? id : null
}

function chatReference(tabId: string, sessionId: string | null): TabReference {
  return { unifiedTabId: tabId, kind: 'chat', orcaSessionId: sessionId }
}

function terminalReference(tabId: string, entityId?: string): TabReference {
  return {
    unifiedTabId: tabId,
    kind: 'terminal',
    ...(entityId && entityId !== tabId ? { terminalTabId: entityId } : {})
  }
}

export function resolveMinimalSidebarCopyIds(row: MinimalSidebarRow, state: CopyIdsState): CopyIds {
  const { target } = row
  if (target.kind === 'session') {
    if (target.isStructuredChat) {
      const sessionId = target.sessionId
      return { tabReference: chatReference(target.tabId, sessionId), sessionId }
    }
    const tab = state.unifiedTabsByWorktree[target.worktreeId]?.find(
      (candidate) =>
        candidate.contentType === 'terminal' &&
        candidate.id === target.tabId &&
        (!candidate.executionHostId ||
          isExecutionHostForWorktree(
            state,
            target.worktreeId,
            target.hostId,
            candidate.executionHostId
          ))
    )
    return {
      tabReference: terminalReference(target.tabId, tab?.entityId),
      sessionId: row.sessionId ?? null
    }
  }

  if (target.kind === 'closed_session') {
    const { sessionId } = target
    const tabReference =
      target.isStructuredChat === false
        ? null
        : chatReference(structuredAgentSessionTabId(sessionId), sessionId)
    return { tabReference, sessionId }
  }

  const { bot } = target
  const chat = target.kind === 'chat' ? target.chat : undefined
  const sessionId =
    realBotSessionId(chat?.liveSessionId) ||
    (!chat?.run ? realBotSessionId(chat?.chatId) : null) ||
    (isMinimalSidebarHomeChat(row) ? realBotSessionId(bot.chatSessionId) : null) ||
    null
  const workspaceId = folderWorkspaceKey(bot.folderWorkspaceId)
  const tab = sessionId
    ? state.unifiedTabsByWorktree[workspaceId]?.find(
        (candidate) =>
          candidate.contentType === 'agent-session' &&
          candidate.entityId === sessionId &&
          structuredAgentSessionOwnerForTab(state, candidate) === bot.hostId
      )
    : undefined
  if (tab) {
    return { tabReference: chatReference(tab.id, sessionId), sessionId }
  }

  if (chat?.run) {
    const { worktreeId, paneKey } = chat.run
    const pane = paneKey ? (parsePaneKey(paneKey) ?? parseLegacyNumericPaneKey(paneKey)) : null
    const terminal =
      worktreeId && pane
        ? state.unifiedTabsByWorktree[worktreeId]?.find(
            (candidate) =>
              candidate.contentType === 'terminal' &&
              (candidate.entityId === pane.tabId || candidate.id === pane.tabId) &&
              (!candidate.executionHostId ||
                isExecutionHostForWorktree(
                  state,
                  worktreeId,
                  bot.hostId,
                  candidate.executionHostId
                ))
          )
        : undefined
    const live = !chat.closed && row.settledState !== 'settled' && chat.live !== 'idle'
    const paneEntry = live && terminal && paneKey ? state.agentStatusByPaneKey?.get(paneKey) : null
    const paneSessionId =
      paneEntry?.orcaSessionId?.trim() || paneEntry?.providerSession?.id?.trim() || null
    if (terminal || !sessionId) {
      return {
        tabReference: terminal ? terminalReference(terminal.id, terminal.entityId) : null,
        sessionId: sessionId ?? paneSessionId ?? row.sessionId ?? null
      }
    }
  }

  return {
    tabReference: sessionId
      ? chatReference(structuredAgentSessionTabId(sessionId), sessionId)
      : null,
    sessionId
  }
}
