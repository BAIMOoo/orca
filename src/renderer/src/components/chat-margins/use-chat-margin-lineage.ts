import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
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
  type SessionLineageNodeStatus,
  type SessionLineageResult
} from './chat-margins-contracts'
import type { ChatMarginsCopy } from './chat-margins-i18n'
import {
  applyLiveCurrentSessionStatus,
  buildClientFallbackLineage,
  collectDegradedExtraSessionIds,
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

const sameStringList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((value, index) => value === b[index])

export function useChatMarginLineage(args: {
  target: RuntimeClientTarget
  sessionId: string
  worktreeId: string | null
  bot: Bot | null
  subagentRoster: StructuredAgentSubagentRoster
  isVisible: boolean
  currentTitle: string | null
  currentIsWorking: boolean
  currentStatus?: SessionLineageNodeStatus
  copy: ChatMarginsCopy
}): {
  tree: ChatMarginTreeModel
  clearedFromSessionId: string | null
  degraded: boolean
  loading: boolean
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
    currentStatus,
    copy
  } = args
  const liveCurrentStatus: SessionLineageNodeStatus =
    currentStatus ?? (currentIsWorking ? 'working' : 'idle')

  const feed = useMemo(() => getStructuredAgentSessionStatusFeed(target), [target])
  const namingRevision = useStatusFeedNamingRevision(feed)
  const hostKey = executionHostIdForStructuredTarget(target)

  const [rpcState, setRpcState] = useState<{
    sessionId: string
    hostKey: string
    result: SessionLineageResult | null
    degraded: boolean
  }>({ sessionId, hostKey, result: null, degraded: isLineageHostUnsupported(hostKey) })
  const hostUnsupported = recomputeOn([rpcState, sessionId], () =>
    isLineageHostUnsupported(hostKey)
  )
  const [degradedExtraSessionIds, setDegradedExtraSessionIds] = useState<string[]>([])
  const fetchControlRef = useRef<{
    trigger: (source: 'poll' | 'signal') => void
  } | null>(null)
  const lastSignalRef = useRef<{
    key: string
    namingRevision: number
    workerSignature: string
  } | null>(null)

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

  // When degraded, also query direct worker and ancestor fork sessions for verified parent -> child edges.
  useEffect(() => {
    if (!effectiveDegraded || !isVisible) {
      return
    }
    const discovered = collectDegradedExtraSessionIds({
      sessionId,
      namingSnapshot: feed.getNamingSnapshot(),
      workers,
      workersBySession,
      limit: MAX_DEGRADED_EXTRA_SESSIONS
    })
    setDegradedExtraSessionIds((prev) => (sameStringList(prev, discovered) ? prev : discovered))
  }, [effectiveDegraded, feed, isVisible, namingRevision, sessionId, workers, workersBySession])

  // Only read bots.chatTree when falling back to client-only lineage assembly.
  const botTree = useBotChatTree(effectiveDegraded && isVisible ? bot : null)
  const workerSignature = useMemo(
    () =>
      workers
        .map((worker) => `${worker.dispatchId}:${worker.state}:${worker.pendingQuestion ? 1 : 0}`)
        .join('|'),
    [workers]
  )

  // Keep one in-flight lineage RPC per session/target; poll ticks skip while in flight instead of cancelling slow replies.
  useEffect(() => {
    if (!isVisible || hostUnsupported) {
      fetchControlRef.current = null
      return
    }
    let cancelled = false
    let inFlight = false
    let pendingSignal = false
    let activeController: AbortController | null = null

    const runFetch = (): void => {
      if (cancelled || inFlight) {
        return
      }
      inFlight = true
      pendingSignal = false
      const controller = new AbortController()
      activeController = controller
      void callRuntimeRpc<SessionLineageResult>(
        target,
        SESSION_LINEAGE_RPC_METHOD,
        { sessionId },
        {
          suppressFeatureInteraction: true,
          background: true,
          signal: controller.signal,
          abortableLocal: true
        }
      )
        .then((result) => {
          if (cancelled || controller.signal.aborted) {
            return
          }
          if (result && Array.isArray(result.nodes) && result.nodes.length > 0) {
            setRpcState({ sessionId, hostKey, result, degraded: false })
          } else {
            setRpcState({ sessionId, hostKey, result: null, degraded: true })
          }
        })
        .catch((error: unknown) => {
          if (cancelled || controller.signal.aborted) {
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
        .finally(() => {
          if (activeController === controller) {
            activeController = null
          }
          inFlight = false
          if (!cancelled && pendingSignal) {
            pendingSignal = false
            runFetch()
          }
        })
    }

    fetchControlRef.current = {
      trigger: (source) => {
        if (cancelled) {
          return
        }
        if (inFlight) {
          if (source === 'signal') {
            pendingSignal = true
          }
          return
        }
        runFetch()
      }
    }

    runFetch()

    return () => {
      cancelled = true
      activeController?.abort()
      activeController = null
      fetchControlRef.current = null
    }
  }, [hostKey, hostUnsupported, isVisible, sessionId, target])

  useEffect(() => {
    const key = `${hostKey}\u0000${sessionId}`
    const prev = lastSignalRef.current
    lastSignalRef.current = { key, namingRevision, workerSignature }
    if (
      prev &&
      prev.key === key &&
      (prev.namingRevision !== namingRevision || prev.workerSignature !== workerSignature)
    ) {
      fetchControlRef.current?.trigger('signal')
    }
  }, [hostKey, namingRevision, sessionId, workerSignature])

  const sameRpcKey = rpcState.sessionId === sessionId && rpcState.hostKey === hostKey
  const activeRpcResult = sameRpcKey ? rpcState.result : null
  const rpcSettled =
    hostUnsupported || (sameRpcKey && (activeRpcResult !== null || rpcState.degraded))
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
      run: () => fetchControlRef.current?.trigger('poll'),
      runOnVisible: () => {
        if (mounted) {
          fetchControlRef.current?.trigger('poll')
        }
        mounted = true
      }
    })
  }, [hasActiveLineageNodes, hostUnsupported, isVisible])

  const baseLineage = useMemo(() => {
    if (activeRpcResult) {
      return applyLiveCurrentSessionStatus(activeRpcResult, liveCurrentStatus)
    }
    const environmentId = target.kind === 'environment' ? target.environmentId : null
    return recomputeOn([namingRevision], () =>
      buildClientFallbackLineage({
        sessionId,
        worktreeId,
        environmentId,
        currentTitle,
        currentIsWorking,
        currentStatus: liveCurrentStatus,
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
    liveCurrentStatus,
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
    degraded: effectiveDegraded || activeRpcResult === null,
    loading: isVisible && sessionId.trim().length > 0 && !rpcSettled
  }
}
