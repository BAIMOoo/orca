import { useAppStore } from '@/store/index'
import {
  activateStructuredAgentSessionTab,
  findStructuredAgentSessionTab
} from '@/lib/agent-session/structured-agent-session-tab-activation'
import { openOrchestrationCrewAgent } from '@/lib/agent-session/open/open-agent-message-sender'
import {
  executionHostIdForStructuredTarget,
  structuredAgentSessionOwnerForTab
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { openNativeChatSubagent } from '@/components/native-chat/subagents/native-chat-open-subagent'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { ChatMarginTreeNode } from './chat-margins-contracts'

export type ChatMarginNodeOpenOutcome =
  | 'noop'
  | 'subagent'
  | 'activated-tab'
  | 'opened-session'
  | 'opened-dispatch'
  | 'toggled-branch'

function findOpenTabForSession(
  sessionId: string,
  preferredWorkspaceId: string | null,
  target: RuntimeClientTarget
): { worktreeId: string; tabId: string } | null {
  const state = useAppStore.getState()
  if (preferredWorkspaceId) {
    const direct = findStructuredAgentSessionTab(state.unifiedTabsByWorktree, {
      workspaceId: preferredWorkspaceId,
      sessionId,
      target
    })
    if (direct) {
      return { worktreeId: preferredWorkspaceId, tabId: direct.id }
    }
  }
  const expectedHost = executionHostIdForStructuredTarget(target)
  for (const [workspaceId, tabs] of Object.entries(state.unifiedTabsByWorktree)) {
    for (const tab of tabs) {
      if (
        tab.contentType === 'agent-session' &&
        tab.entityId === sessionId &&
        structuredAgentSessionOwnerForTab(state, tab) === expectedHost
      ) {
        return { worktreeId: workspaceId, tabId: tab.id }
      }
    }
  }
  return null
}

function mapNodeStatusForCrew(
  status: ChatMarginTreeNode['status']
): 'running' | 'needs-you' | 'failed' | 'done' | 'idle' {
  switch (status) {
    case 'working':
      return 'running'
    case 'needs':
      return 'needs-you'
    case 'failed':
      return 'failed'
    case 'done':
    case 'settled':
      return 'done'
    case 'idle':
      return 'idle'
  }
}

export function openChatMarginTreeNode(args: {
  node: ChatMarginTreeNode
  currentWorktreeId: string | null
  target: RuntimeClientTarget
  paneKey: string
  onToggleBranch?: (nodeId: string) => void
}): ChatMarginNodeOpenOutcome {
  const { node, currentWorktreeId, target, paneKey, onToggleBranch } = args
  if (node.isCurrent) {
    return 'noop'
  }

  if (node.kind === 'subagent' && node.subagentId) {
    openNativeChatSubagent(paneKey, node.subagentId)
    return 'subagent'
  }

  if (node.sessionId) {
    const preferredWorkspace = node.workspaceId ?? currentWorktreeId
    const existingTab = findOpenTabForSession(node.sessionId, preferredWorkspace, target)
    if (existingTab) {
      activateStructuredAgentSessionTab({
        worktreeId: existingTab.worktreeId,
        tabId: existingTab.tabId,
        target
      })
      return 'activated-tab'
    }
    const workspaceId = node.workspaceId ?? currentWorktreeId
    if (workspaceId) {
      void openOrchestrationCrewAgent(
        {
          partyKey: node.id,
          role: node.kind === 'worker' || node.kind === 'remote' ? 'worker' : 'manager',
          label: node.label,
          agentKind: 'unknown',
          status: mapNodeStatusForCrew(node.status),
          openTarget: {
            kind: 'chat',
            worktreeId: workspaceId,
            sessionId: node.sessionId
          }
        },
        target
      )
      return 'opened-session'
    }
  }

  if (node.dispatchId) {
    void openOrchestrationCrewAgent(
      {
        partyKey: node.id,
        role: 'worker',
        label: node.label,
        agentKind: 'unknown',
        status: mapNodeStatusForCrew(node.status),
        openTarget: {
          kind: 'dispatch',
          address: `dispatch:${node.dispatchId}`
        }
      },
      target
    )
    return 'opened-dispatch'
  }

  onToggleBranch?.(node.id)
  return 'toggled-branch'
}
