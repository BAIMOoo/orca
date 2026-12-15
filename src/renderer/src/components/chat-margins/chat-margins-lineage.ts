import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { executionHostIdForStructuredTarget } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { AgentSessionConversationNames } from '../../../../shared/agent-session/conversation-naming/agent-session-conversation-names'
import type { StructuredAgentSubagentRoster } from '../../../../shared/agent-session/view/structured-agent-session-subagent-roster'
import type { NativeChatSubagentState } from '../../../../shared/native-chat/native-chat-types'
import type { OrchestrationSessionWorker } from '../../../../shared/orchestration-session-workers'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  SESSION_LINEAGE_RPC_METHOD,
  type ChatMarginTreeModel,
  type ChatMarginTreeNode,
  type SessionLineageNodeStatus,
  type SessionLineageResult
} from './chat-margins-contracts'
import type { ChatMarginsCopy } from './chat-margins-i18n'
import { buildClientFallbackLineage } from './chat-margins-lineage-fallback'

export { buildClientFallbackLineage }

const unsupportedLineageHosts = new Set<string>()

export function isLineageHostUnsupported(hostKey: string): boolean {
  return unsupportedLineageHosts.has(hostKey)
}

export function markLineageHostUnsupported(hostKey: string): void {
  unsupportedLineageHosts.add(hostKey)
}

export function resetUnsupportedLineageHostsForTest(): void {
  unsupportedLineageHosts.clear()
}

export function isLineageMethodNotFoundError(error: unknown): boolean {
  if (error instanceof RuntimeRpcCallError) {
    return error.code === 'method_not_found'
  }
  if (error && typeof error === 'object') {
    if ('code' in error && error.code === 'method_not_found') {
      return true
    }
    if (
      'message' in error &&
      typeof error.message === 'string' &&
      error.message.toLowerCase().includes('method_not_found')
    ) {
      return true
    }
  }
  return false
}

function mapSubagentState(state: NativeChatSubagentState): SessionLineageNodeStatus {
  switch (state) {
    case 'working':
      return 'working'
    case 'failed':
      return 'failed'
    case 'completed':
      return 'done'
    case 'idle':
    case 'stopped':
    case 'unverifiable':
      return 'idle'
  }
}

export function applyLiveCurrentSessionStatus(
  result: SessionLineageResult,
  currentStatus: SessionLineageNodeStatus
): SessionLineageResult {
  if (currentStatus === 'idle') {
    return result
  }
  let changed = false
  const nodes = result.nodes.map((node) => {
    if (!node.isCurrent || node.dispatchId !== null || node.status !== 'idle') {
      return node
    }
    changed = true
    return { ...node, status: currentStatus }
  })
  return changed ? { ...result, nodes } : result
}

export function formatTreeNodeHoverMeta(
  node: Pick<ChatMarginTreeNode, 'meta' | 'status' | 'kind'>,
  copy: ChatMarginsCopy
): string {
  const statusLabel = copy.statusLabels[node.status]
  const rawMeta = node.meta.trim()
  if (!rawMeta) {
    return `${statusLabel} · ${copy.kindLabels[node.kind]}`
  }
  if (
    rawMeta === statusLabel ||
    rawMeta.startsWith(`${statusLabel} ·`) ||
    rawMeta.startsWith(`${statusLabel}·`)
  ) {
    return rawMeta
  }
  for (const label of Object.values(copy.statusLabels)) {
    if (rawMeta === label) {
      return statusLabel
    }
    if (rawMeta.startsWith(`${label} · `)) {
      return `${statusLabel} · ${rawMeta.slice(label.length + 3)}`
    }
    if (rawMeta.startsWith(`${label} ·`)) {
      return `${statusLabel} · ${rawMeta.slice(label.length + 2).trimStart()}`
    }
    if (rawMeta.startsWith(`${label}·`)) {
      return `${statusLabel} · ${rawMeta.slice(label.length + 1).trimStart()}`
    }
  }
  return `${statusLabel} · ${rawMeta}`
}

export function mergeSubagentRosterIntoLineage(
  result: SessionLineageResult | ChatMarginTreeModel,
  subagentRoster: StructuredAgentSubagentRoster,
  copy: ChatMarginsCopy
): ChatMarginTreeModel {
  const nodes: ChatMarginTreeNode[] = result.nodes.map((node) => ({ ...node }))
  const existingIds = new Set(nodes.map((node) => node.id))
  const parentId = existingIds.has(result.currentNodeId) ? result.currentNodeId : result.rootId

  for (const [agentId, rosterEntry] of subagentRoster) {
    const nodeId = `subagent:${agentId}`
    if (existingIds.has(nodeId)) {
      continue
    }
    existingIds.add(nodeId)
    const status = mapSubagentState(rosterEntry.entry.state)
    const detail =
      rosterEntry.entry.operation?.toolName ??
      rosterEntry.entry.agentType ??
      rosterEntry.entry.model ??
      copy.kindLabels.subagent
    nodes.push({
      id: nodeId,
      parentId,
      kind: 'subagent',
      subagentId: agentId,
      sessionId: null,
      dispatchId: null,
      botItemId: null,
      workspaceId: null,
      environmentId: null,
      label: rosterEntry.entry.label.trim() || copy.kindLabels.subagent,
      meta: `${copy.statusLabels[status]} · ${detail}`,
      status,
      createdAt: rosterEntry.entry.startedAt ?? null,
      isCurrent: false
    })
  }

  return {
    rootId: result.rootId,
    currentNodeId: result.currentNodeId,
    nodes,
    clearedFromSessionId: result.clearedFromSessionId,
    truncated: result.truncated
  }
}

export type SessionLineageRpcCaller = (
  target: RuntimeClientTarget,
  method: string,
  params?: unknown,
  options?: {
    suppressFeatureInteraction?: boolean
    background?: boolean
    signal?: AbortSignal
    abortableLocal?: boolean
  }
) => Promise<SessionLineageResult>

export function collectDegradedExtraSessionIds(args: {
  sessionId: string
  namingSnapshot: AgentSessionConversationNames
  workers: readonly OrchestrationSessionWorker[]
  workersBySession: ReadonlyMap<string, readonly OrchestrationSessionWorker[]>
  limit: number
}): string[] {
  const { sessionId, namingSnapshot, workers, workersBySession, limit } = args
  const discovered: string[] = []
  const seen = new Set<string>([sessionId])
  const addCandidate = (candidate: string | null | undefined): void => {
    if (!candidate || seen.has(candidate) || discovered.length >= limit) {
      return
    }
    seen.add(candidate)
    discovered.push(candidate)
  }
  let ancestor = namingSnapshot.get(sessionId)?.forkedFrom?.sessionId
  while (ancestor && discovered.length < limit) {
    if (seen.has(ancestor)) {
      break
    }
    addCandidate(ancestor)
    ancestor = namingSnapshot.get(ancestor)?.forkedFrom?.sessionId
  }
  for (const worker of workers) {
    addCandidate(worker.chatSessionId)
  }
  for (const list of workersBySession.values()) {
    for (const worker of list) {
      addCandidate(worker.chatSessionId)
    }
  }
  return discovered
}

export async function fetchSessionLineageWithFallback(args: {
  target: RuntimeClientTarget
  sessionId: string
  worktreeId: string | null
  currentTitle: string | null
  currentIsWorking: boolean
  currentStatus?: SessionLineageNodeStatus
  namingSnapshot: AgentSessionConversationNames
  workers: readonly OrchestrationSessionWorker[]
  workersBySession?: ReadonlyMap<string, readonly OrchestrationSessionWorker[]>
  botChats?: readonly BotChatTreeChat[]
  copy: ChatMarginsCopy
  signal?: AbortSignal
  callRpc?: SessionLineageRpcCaller
}): Promise<{ result: ChatMarginTreeModel; degraded: boolean }> {
  const {
    target,
    sessionId,
    worktreeId,
    currentTitle,
    currentIsWorking,
    currentStatus,
    namingSnapshot,
    workers,
    workersBySession,
    botChats,
    copy
  } = args
  const liveCurrentStatus: SessionLineageNodeStatus =
    currentStatus ?? (currentIsWorking ? 'working' : 'idle')
  const rpc: SessionLineageRpcCaller =
    args.callRpc ?? ((t, m, p, o) => callRuntimeRpc<SessionLineageResult>(t, m, p, o))
  const hostKey = executionHostIdForStructuredTarget(target)
  const environmentId = target.kind === 'environment' ? target.environmentId : null

  if (!unsupportedLineageHosts.has(hostKey)) {
    try {
      const result = await rpc(
        target,
        SESSION_LINEAGE_RPC_METHOD,
        { sessionId },
        {
          suppressFeatureInteraction: true,
          background: true,
          ...(args.signal ? { signal: args.signal, abortableLocal: true } : {})
        }
      )
      if (result && Array.isArray(result.nodes) && result.nodes.length > 0) {
        return {
          result: applyLiveCurrentSessionStatus(result, liveCurrentStatus),
          degraded: false
        }
      }
    } catch (error) {
      if (args.signal?.aborted) {
        throw error
      }
      if (isLineageMethodNotFoundError(error)) {
        unsupportedLineageHosts.add(hostKey)
      }
    }
  }

  return {
    result: buildClientFallbackLineage({
      sessionId,
      worktreeId,
      environmentId,
      currentTitle,
      currentIsWorking,
      currentStatus: liveCurrentStatus,
      namingSnapshot,
      workers,
      workersBySession,
      botChats,
      copy
    }),
    degraded: true
  }
}
