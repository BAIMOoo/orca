import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { executionHostIdForStructuredTarget } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { AgentSessionConversationNames } from '../../../../shared/agent-session/conversation-naming/agent-session-conversation-names'
import type { OrchestrationSessionWorker } from '../../../../shared/orchestration-session-workers'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { SESSION_LINEAGE_RPC_METHOD, type SessionLineageResult } from './chat-margins-contracts'
import type { ChatMarginsCopy } from './chat-margins-i18n'
import {
  buildClientFallbackLineage,
  mergeSubagentRosterIntoLineage
} from './chat-margins-lineage-fallback'

export { buildClientFallbackLineage, mergeSubagentRosterIntoLineage }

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

export type SessionLineageRpcCaller = (
  target: RuntimeClientTarget,
  method: string,
  params?: unknown,
  options?: { suppressFeatureInteraction?: boolean; background?: boolean }
) => Promise<SessionLineageResult>

export async function fetchSessionLineageWithFallback(args: {
  target: RuntimeClientTarget
  sessionId: string
  worktreeId: string | null
  currentTitle: string | null
  currentIsWorking: boolean
  namingSnapshot: AgentSessionConversationNames
  workers: readonly OrchestrationSessionWorker[]
  botChats?: readonly BotChatTreeChat[]
  copy: ChatMarginsCopy
  callRpc?: SessionLineageRpcCaller
}): Promise<{ result: SessionLineageResult; degraded: boolean }> {
  const {
    target,
    sessionId,
    worktreeId,
    currentTitle,
    currentIsWorking,
    namingSnapshot,
    workers,
    botChats,
    copy
  } = args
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
        { suppressFeatureInteraction: true, background: true }
      )
      if (result && Array.isArray(result.nodes) && result.nodes.length > 0) {
        return { result, degraded: false }
      }
    } catch (error) {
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
      namingSnapshot,
      workers,
      botChats,
      copy
    }),
    degraded: true
  }
}
