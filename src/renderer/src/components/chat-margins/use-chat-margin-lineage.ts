import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  getStructuredAgentSessionStatusFeed,
  type StructuredAgentSessionStatusFeedOwner
} from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import { executionHostIdForStructuredTarget } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { useOrchestrationSessionsWorkers } from '@/lib/orchestration-session-workers'
import { useBotChatTree } from '@/components/bots/use-bot-chat-tree'
import { recomputeOn } from '@/lib/recompute-on'
import type { Bot } from '../../../../shared/bot-types'
import type { StructuredAgentSubagentRoster } from '../../../../shared/agent-session/view/structured-agent-session-subagent-roster'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { OrchestrationSessionWorker } from '../../../../shared/orchestration-session-workers'
import {
  SESSION_LINEAGE_RPC_METHOD,
  type ChatMarginTreeModel,
  type SessionLineageResult
} from './chat-margins-contracts'
import type { ChatMarginsCopy } from './chat-margins-i18n'
import {
  buildClientFallbackLineage,
  isLineageHostUnsupported,
  isLineageMethodNotFoundError,
  markLineageHostUnsupported,
  mergeSubagentRosterIntoLineage
} from './chat-margins-lineage'

const NO_WORKERS: readonly OrchestrationSessionWorker[] = []

function useStatusFeedNamingRevision(feed: StructuredAgentSessionStatusFeedOwner): number {
  const subscribe = useMemo(
    () => (listener: () => void) => feed.subscribe(() => listener()),
    [feed]
  )
  const read = useMemo(() => () => feed.getNamingRevision(), [feed])
  return useSyncExternalStore(subscribe, read, read)
}

export function useChatMarginLineage(args: {
  target: RuntimeClientTarget
  sessionId: string
  worktreeId: string | null
  bot: Bot | null
  subagentRoster: StructuredAgentSubagentRoster
  isVisible: boolean
  currentTitle: string | null
  currentIsWorking: boolean
  copy: ChatMarginsCopy
}): {
  tree: ChatMarginTreeModel
  clearedFromSessionId: string | null
  degraded: boolean
} {
  const {
    target,
    sessionId,
    worktreeId,
    bot,
    subagentRoster,
    isVisible,
    currentTitle,
    currentIsWorking,
    copy
  } = args

  const feed = useMemo(() => getStructuredAgentSessionStatusFeed(target), [target])
  const namingRevision = useStatusFeedNamingRevision(feed)
  const sessionIds = useMemo(() => [sessionId], [sessionId])
  const workersBySession = useOrchestrationSessionsWorkers(target, sessionIds, {
    visible: isVisible
  })
  const workers = workersBySession.get(sessionId) ?? NO_WORKERS
  const hostKey = executionHostIdForStructuredTarget(target)

  const hostUnsupported = isLineageHostUnsupported(hostKey)
  const [rpcState, setRpcState] = useState<{
    sessionId: string
    hostKey: string
    result: SessionLineageResult | null
    degraded: boolean
  }>({
    sessionId,
    hostKey,
    result: null,
    degraded: hostUnsupported
  })

  const effectiveDegraded = hostUnsupported || rpcState.degraded
  // Only read bots.chatTree when falling back to client-only lineage assembly.
  const botTree = useBotChatTree(effectiveDegraded && isVisible ? bot : null)
  const workerSignature = useMemo(
    () =>
      workers
        .map((worker) => `${worker.dispatchId}:${worker.state}:${worker.pendingQuestion ? 1 : 0}`)
        .join('|'),
    [workers]
  )

  useEffect(() => {
    if (!isVisible || hostUnsupported) {
      return
    }
    let cancelled = false
    void callRuntimeRpc<SessionLineageResult>(
      target,
      SESSION_LINEAGE_RPC_METHOD,
      { sessionId },
      { suppressFeatureInteraction: true, background: true }
    )
      .then((result) => {
        if (cancelled) {
          return
        }
        if (result && Array.isArray(result.nodes) && result.nodes.length > 0) {
          setRpcState({ sessionId, hostKey, result, degraded: false })
        } else {
          setRpcState({ sessionId, hostKey, result: null, degraded: true })
        }
      })
      .catch((error: unknown) => {
        if (cancelled) {
          return
        }
        if (isLineageMethodNotFoundError(error)) {
          markLineageHostUnsupported(hostKey)
        }
        setRpcState({ sessionId, hostKey, result: null, degraded: true })
      })
    return () => {
      cancelled = true
    }
  }, [hostKey, hostUnsupported, isVisible, namingRevision, sessionId, target, workerSignature])

  const baseLineage = useMemo(() => {
    const activeRpc =
      rpcState.sessionId === sessionId && rpcState.hostKey === hostKey ? rpcState.result : null
    if (activeRpc) {
      return activeRpc
    }
    const environmentId = target.kind === 'environment' ? target.environmentId : null
    return recomputeOn([namingRevision], () =>
      buildClientFallbackLineage({
        sessionId,
        worktreeId,
        environmentId,
        currentTitle,
        currentIsWorking,
        namingSnapshot: feed.getNamingSnapshot(),
        workers,
        botChats: botTree.chats,
        copy
      })
    )
  }, [
    botTree.chats,
    copy,
    currentIsWorking,
    currentTitle,
    feed,
    hostKey,
    namingRevision,
    rpcState.hostKey,
    rpcState.result,
    rpcState.sessionId,
    sessionId,
    target,
    workers,
    worktreeId
  ])

  const tree = useMemo(
    () => mergeSubagentRosterIntoLineage(baseLineage, subagentRoster, copy),
    [baseLineage, copy, subagentRoster]
  )

  return {
    tree,
    clearedFromSessionId: baseLineage.clearedFromSessionId,
    degraded: effectiveDegraded || rpcState.result === null
  }
}
