import { useAppStore } from '@/store/index'
import {
  activateStructuredAgentSessionTab,
  findStructuredAgentSessionTab
} from '@/lib/agent-session/structured-agent-session-tab-activation'
import { openOrchestrationCrewAgent } from '@/lib/agent-session/open/open-agent-message-sender'
import { revealWorkerPane } from '@/lib/open-orchestration-worker'
import { openBotAutomation } from '@/components/bots/bot-automation-open'
import {
  executionHostIdForStructuredTarget,
  structuredAgentSessionOwnerForTab
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { openNativeChatSubagent } from '@/components/native-chat/subagents/native-chat-open-subagent'
import { ownWorkspaceEntries } from '@/lib/workspace/ownership/own-workspace-entries'
import {
  parseExecutionHostId,
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { ChatMarginTreeNode } from './chat-margins-contracts'

export type ChatMarginNodeOpenOutcome =
  | 'noop'
  | 'subagent'
  | 'activated-tab'
  | 'opened-session'
  | 'opened-dispatch'
  | 'opened-automation-run'
  | 'opened-pane'
  | 'toggled-branch'

export function isNavigableTreeOpenOutcome(outcome: ChatMarginNodeOpenOutcome | void): boolean {
  return (
    outcome === 'subagent' ||
    outcome === 'activated-tab' ||
    outcome === 'opened-session' ||
    outcome === 'opened-dispatch' ||
    outcome === 'opened-automation-run' ||
    outcome === 'opened-pane'
  )
}

export function isChatMarginTreeNodeNavigable(node: ChatMarginTreeNode): boolean {
  if (node.isCurrent) {
    return false
  }
  if (node.kind === 'subagent' && node.subagentId) {
    return true
  }
  if (node.automationRun) {
    return true
  }
  if (node.sessionId) {
    return true
  }
  if (node.dispatchId && !node.neverStarted) {
    return true
  }
  if (node.workspaceId && (node.paneKey || node.kind === 'worker' || node.kind === 'remote')) {
    return true
  }
  return false
}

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
  for (const [workspaceId, tabs] of ownWorkspaceEntries(state.unifiedTabsByWorktree)) {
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

function resolveAutomationHostId(
  hostHint: string | null | undefined,
  target: RuntimeClientTarget
): ExecutionHostId {
  const parsed = parseExecutionHostId(hostHint)
  if (parsed) {
    return parsed.id
  }
  if (hostHint && !hostHint.includes(':')) {
    return toRuntimeExecutionHostId(hostHint)
  }
  return executionHostIdForStructuredTarget(target)
}

function resolveRuntimePaneHostId(
  environmentId: string | null | undefined,
  target: RuntimeClientTarget
): `runtime:${string}` | undefined {
  const parsed = parseExecutionHostId(environmentId)
  if (parsed?.kind === 'runtime') {
    return parsed.id
  }
  if (environmentId && !environmentId.includes(':')) {
    return toRuntimeExecutionHostId(environmentId)
  }
  return target.kind === 'environment' ? toRuntimeExecutionHostId(target.environmentId) : undefined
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

  if (node.automationRun) {
    const hostId = resolveAutomationHostId(node.automationRun.hostId ?? node.environmentId, target)
    openBotAutomation(hostId, node.automationRun.automationId, node.automationRun.runId)
    return 'opened-automation-run'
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

  if (node.dispatchId && !node.neverStarted) {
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

  if (node.workspaceId && (node.paneKey || node.kind === 'worker' || node.kind === 'remote')) {
    revealWorkerPane(
      node.workspaceId,
      node.paneKey ?? null,
      resolveRuntimePaneHostId(node.environmentId, target)
    )
    return 'opened-pane'
  }

  onToggleBranch?.(node.id)
  return 'toggled-branch'
}
