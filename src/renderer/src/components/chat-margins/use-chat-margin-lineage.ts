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
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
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

export const CHAT_MARGIN_LINEAGE_POLL_INTERVAL_MS = 4_000
const MAX_DEGRADED_EXTRA_SESSIONS = 12
const NO_WORKERS: readonly OrchestrationSessionWorker[] = []

function useStatusFeedNamingRevision(feed: StructuredAgentSessionStatusFeedOwner): number {
  const subscribe = useMemo(
    () => (listener: () => void) => feed.subscribe(() => listener()),
    [feed]
  )
  const read = useMemo(() => () => feed.getNamingRevision(), [feed])
  return useSyncExternalStore(subscribe, read, read)
}

function sameStringList(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) {
    return false
  }
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) {
      return false
    }
  }
  return true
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
  const [pollTick, setPollTick] = useState(0)
  const [degradedExtraSessionIds, setDegradedExtraSessionIds] = useState<string[]>([])

  const effectiveDegraded = hostUnsupported || rpcState.degraded
  const querySessionIds = useMemo(
    () =>
      effectiveDegraded
        ? [sessionId, ...degradedExtraSessionIds.filter((id) => id !== sessionId)]
        : [sessionId],
    [degradedExtraSessionIds, effectiveDegraded, sessionId]
  )
  const workersBySession = useOrchestrationSessionsWorkers(target, querySessionIds, {
    visible: isVisible
  })
  const workers = workersBySession.get(sessionId) ?? NO_WORKERS

  // When degraded, also query direct worker chat sessions so grandchildren attach under their true parent worker.
  useEffect(() => {
    if (!effectiveDegraded || !isVisible) {
      return
    }
    const discovered: string[] = []
    const seen = new Set<string>([sessionId])
    for (const worker of workers) {
      if (worker.chatSessionId && !seen.has(worker.chatSessionId)) {
        seen.add(worker.chatSessionId)
        discovered.push(worker.chatSessionId)
        if (discovered.length >= MAX_DEGRADED_EXTRA_SESSIONS) {
          break
        }
      }
    }
    setDegradedExtraSessionIds((prev) => (sameStringList(prev, discovered) ? prev : discovered))
  }, [effectiveDegraded, isVisible, sessionId, workers])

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
          setRpcState({ sessionId, hostKey, result: null, degraded: true })
          return
        }
        // Keep last valid RPC tree on transient poll errors; fall back when none loaded yet.
        setRpcState((prev) =>
          prev.sessionId === sessionId && prev.hostKey === hostKey && prev.result !== null
            ? prev
            : { sessionId, hostKey, result: null, degraded: true }
        )
      })
    return () => {
      cancelled = true
    }
  }, [
    hostKey,
    hostUnsupported,
    isVisible,
    namingRevision,
    pollTick,
    sessionId,
    target,
    workerSignature
  ])

  const activeRpcResult =
    rpcState.sessionId === sessionId && rpcState.hostKey === hostKey ? rpcState.result : null
  const hasActiveLineageNodes = useMemo(
    () =>
      activeRpcResult !== null &&
      activeRpcResult.nodes.some((node) => node.status === 'working' || node.status === 'needs'),
    [activeRpcResult]
  )

  // Gently poll `orchestration.sessionLineage` while descendant nodes remain active and the window is visible.
  useEffect(() => {
    if (!isVisible || hostUnsupported || !hasActiveLineageNodes) {
      return
    }
    let mounted = false
    return installWindowVisibilityInterval({
      intervalMs: CHAT_MARGIN_LINEAGE_POLL_INTERVAL_MS,
      run: () => setPollTick((tick) => tick + 1),
      runOnVisible: () => {
        if (mounted) {
          setPollTick((tick) => tick + 1)
        }
        mounted = true
      }
    })
  }, [hasActiveLineageNodes, hostUnsupported, isVisible])

  const baseLineage = useMemo(() => {
    if (activeRpcResult) {
      return activeRpcResult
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
        workersBySession,
        botChats: botTree.chats,
        copy
      })
    )
  }, [
    activeRpcResult,
    botTree.chats,
    copy,
    currentIsWorking,
    currentTitle,
    feed,
    namingRevision,
    sessionId,
    target,
    workers,
    workersBySession,
    worktreeId
  ])

  const tree = useMemo(
    () => mergeSubagentRosterIntoLineage(baseLineage, subagentRoster, copy),
    [baseLineage, copy, subagentRoster]
  )

  return {
    tree,
    clearedFromSessionId: baseLineage.clearedFromSessionId,
    degraded: effectiveDegraded || activeRpcResult === null
  }
}
