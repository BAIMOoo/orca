import type { BotChatTreeChat, BotChatTreeWorker } from '../../../../shared/bots/bot-chat-tree'
import type { AgentSessionConversationNames } from '../../../../shared/agent-session/conversation-naming/agent-session-conversation-names'
import type { OrchestrationSessionWorker } from '../../../../shared/orchestration-session-workers'
import type {
  ChatMarginTreeModel,
  ChatMarginTreeNode,
  SessionLineageNodeStatus
} from './chat-margins-contracts'
import type { ChatMarginsCopy } from './chat-margins-i18n'

const MAX_FALLBACK_FORK_NODES = 64

function mapSessionWorkerStatus(worker: OrchestrationSessionWorker): SessionLineageNodeStatus {
  if (worker.pendingQuestion) {
    return 'needs'
  }
  if (worker.state === 'failed') {
    return 'failed'
  }
  if (worker.state === 'completed') {
    return 'done'
  }
  if (worker.state === 'working') {
    return worker.backgroundWait ? 'idle' : 'working'
  }
  return 'idle'
}

function mapBotWorkerStatus(worker: BotChatTreeWorker): SessionLineageNodeStatus {
  switch (worker.state) {
    case 'needs-you':
    case 'asking-bot':
      return 'needs'
    case 'failed':
      return 'failed'
    case 'done':
      return 'done'
    case 'running':
      return worker.idle || worker.waitsOnBackground ? 'idle' : 'working'
    case 'unreachable':
      return 'idle'
  }
}

export function buildClientFallbackLineage(input: {
  sessionId: string
  worktreeId: string | null
  environmentId: string | null
  currentTitle: string | null
  currentIsWorking: boolean
  currentStatus?: SessionLineageNodeStatus
  namingSnapshot: AgentSessionConversationNames
  workers: readonly OrchestrationSessionWorker[]
  workersBySession?: ReadonlyMap<string, readonly OrchestrationSessionWorker[]>
  botChats?: readonly BotChatTreeChat[]
  copy: ChatMarginsCopy
}): ChatMarginTreeModel {
  const {
    sessionId,
    worktreeId,
    environmentId,
    currentTitle,
    currentIsWorking,
    currentStatus,
    namingSnapshot,
    workers,
    workersBySession,
    botChats = [],
    copy
  } = input
  const liveCurrentStatus: SessionLineageNodeStatus =
    currentStatus ?? (currentIsWorking ? 'working' : 'idle')

  const visitedAncestors = new Set<string>([sessionId])
  let rootSessionId = sessionId
  while (true) {
    const parentSessionId = namingSnapshot.get(rootSessionId)?.forkedFrom?.sessionId
    if (!parentSessionId || visitedAncestors.has(parentSessionId)) {
      break
    }
    visitedAncestors.add(parentSessionId)
    rootSessionId = parentSessionId
  }

  const forkChildren = new Map<string, string[]>()
  for (const [sid, note] of namingSnapshot) {
    const parentSid = note.forkedFrom?.sessionId
    if (!parentSid || parentSid === sid) {
      continue
    }
    const existing = forkChildren.get(parentSid)
    if (existing) {
      existing.push(sid)
    } else {
      forkChildren.set(parentSid, [sid])
    }
  }

  const nodes: ChatMarginTreeNode[] = []
  const seenSessions = new Set<string>()
  const nodeIdBySession = new Map<string, string>()
  const queue: { sid: string; parentNodeId: string | null }[] = [
    { sid: rootSessionId, parentNodeId: null }
  ]
  let truncated = false

  while (queue.length > 0) {
    const next = queue.shift()
    if (!next || seenSessions.has(next.sid)) {
      continue
    }
    if (nodes.length >= MAX_FALLBACK_FORK_NODES) {
      truncated = true
      break
    }
    seenSessions.add(next.sid)
    const note = namingSnapshot.get(next.sid)
    const isCurrent = next.sid === sessionId
    const isRoot = next.sid === rootSessionId
    const label =
      note?.conversationName?.trim() || (isCurrent && currentTitle?.trim()) || copy.untitledSession
    const status: SessionLineageNodeStatus = isCurrent ? liveCurrentStatus : 'idle'
    const kind = isRoot ? 'root' : 'fork'
    const nodeId = `session:${next.sid}`
    nodeIdBySession.set(next.sid, nodeId)
    nodes.push({
      id: nodeId,
      parentId: next.parentNodeId,
      kind,
      sessionId: next.sid,
      dispatchId: null,
      botItemId: null,
      workspaceId: worktreeId,
      environmentId,
      label,
      meta: `${copy.statusLabels[status]} · ${copy.kindLabels[kind]}`,
      status,
      createdAt: null,
      isCurrent
    })
    for (const childSid of forkChildren.get(next.sid) ?? []) {
      if (!seenSessions.has(childSid)) {
        queue.push({ sid: childSid, parentNodeId: nodeId })
      }
    }
  }

  const currentNodeId = `session:${sessionId}`
  if (!seenSessions.has(sessionId)) {
    seenSessions.add(sessionId)
    nodeIdBySession.set(sessionId, currentNodeId)
    const note = namingSnapshot.get(sessionId)
    const status: SessionLineageNodeStatus = liveCurrentStatus
    nodes.push({
      id: currentNodeId,
      parentId: `session:${rootSessionId}`,
      kind: 'fork',
      sessionId,
      dispatchId: null,
      botItemId: null,
      workspaceId: worktreeId,
      environmentId,
      label: note?.conversationName?.trim() || currentTitle?.trim() || copy.untitledSession,
      meta: `${copy.statusLabels[status]} · ${copy.kindLabels.fork}`,
      status,
      createdAt: null,
      isCurrent: true
    })
  }

  // Priority 1: explicit parent -> child edges from `orchestration.sessionWorkers`.
  const workersByOwner = new Map<string, readonly OrchestrationSessionWorker[]>()
  if (workersBySession) {
    for (const [ownerSid, list] of workersBySession) {
      if (list.length > 0) {
        workersByOwner.set(ownerSid, list)
      }
    }
  }
  if (workers.length > 0) {
    workersByOwner.set(sessionId, workers)
  }

  const nodeByDispatch = new Map<string, ChatMarginTreeNode>()
  const seenDispatches = new Set<string>()
  const seenWorkerSessions = new Set<string>(seenSessions)
  const workerOwnerQueue: string[] = [...nodeIdBySession.keys()]
  const visitedWorkerOwners = new Set<string>()

  while (workerOwnerQueue.length > 0) {
    const ownerSid = workerOwnerQueue.shift()
    if (!ownerSid || visitedWorkerOwners.has(ownerSid)) {
      continue
    }
    visitedWorkerOwners.add(ownerSid)
    const parentNodeId = nodeIdBySession.get(ownerSid)
    if (!parentNodeId) {
      continue
    }
    for (const worker of workersByOwner.get(ownerSid) ?? []) {
      if (
        seenDispatches.has(worker.dispatchId) ||
        (worker.chatSessionId && seenWorkerSessions.has(worker.chatSessionId))
      ) {
        continue
      }
      seenDispatches.add(worker.dispatchId)
      const nodeId = `worker:${worker.dispatchId}`
      if (worker.chatSessionId) {
        seenWorkerSessions.add(worker.chatSessionId)
        nodeIdBySession.set(worker.chatSessionId, nodeId)
        workerOwnerQueue.push(worker.chatSessionId)
      }
      const status = mapSessionWorkerStatus(worker)
      const kind = worker.host === 'remote' ? 'remote' : 'worker'
      const workerNode: ChatMarginTreeNode = {
        id: nodeId,
        parentId: parentNodeId,
        kind,
        sessionId: worker.chatSessionId,
        dispatchId: worker.dispatchId,
        botItemId: null,
        workspaceId: worker.worktreeId ?? worktreeId,
        environmentId: worker.hostEnvironmentId ?? environmentId,
        paneKey: worker.paneKey,
        label: worker.title.trim() || copy.kindLabels[kind],
        meta: `${copy.statusLabels[status]} · ${worker.agent ?? copy.kindLabels[kind]}`,
        status,
        createdAt: worker.startedAt,
        isCurrent: false
      }
      nodes.push(workerNode)
      nodeByDispatch.set(worker.dispatchId, workerNode)
    }
  }

  // Priority 2: enrich already-verified sessionWorkers from `bots.chatTree` and include only
  // non-flattened root entries (automation runs / handed-over panes without a dispatchId).
  // Never attach unverified flattened `dispatchId` entries directly under Root.
  const matchingBotChat = botChats.find(
    (chat) =>
      chat.chatId === sessionId || chat.liveSessionId === sessionId || chat.chatId === rootSessionId
  )
  if (matchingBotChat) {
    const targetSession = matchingBotChat.liveSessionId ?? matchingBotChat.chatId
    const parentNodeId = nodeIdBySession.get(targetSession) ?? currentNodeId
    const seenBotKeys = new Set<string>()

    for (const worker of [...matchingBotChat.running, ...matchingBotChat.finished]) {
      const dispatchId = worker.dispatchId ?? null
      const automationRun = worker.run
        ? {
            automationId: worker.run.automationId,
            runId: worker.run.runId,
            hostId: worker.hostId ?? environmentId
          }
        : null

      if (dispatchId) {
        const existingNode = nodeByDispatch.get(dispatchId)
        if (existingNode) {
          if (!existingNode.paneKey && worker.paneKey) {
            existingNode.paneKey = worker.paneKey
          }
          if (!existingNode.automationRun && automationRun) {
            existingNode.automationRun = automationRun
          }
          if (worker.neverStarted) {
            existingNode.neverStarted = true
          }
        }
        continue
      }

      if (!automationRun && !worker.paneKey && worker.note !== 'handed-over') {
        continue
      }
      if (seenBotKeys.has(worker.key)) {
        continue
      }
      seenBotKeys.add(worker.key)

      const status = mapBotWorkerStatus(worker)
      const kind = worker.host === 'remote' ? 'remote' : 'worker'
      nodes.push({
        id: `worker:${worker.key}`,
        parentId: parentNodeId,
        kind,
        sessionId: null,
        dispatchId: null,
        botItemId: null,
        workspaceId: worker.worktreeId ?? worktreeId,
        environmentId: worker.hostId ?? environmentId,
        paneKey: worker.paneKey ?? null,
        automationRun,
        neverStarted: worker.neverStarted ?? false,
        label: worker.title.trim() || copy.kindLabels[kind],
        meta: `${copy.statusLabels[status]} · ${worker.agent ?? copy.kindLabels[kind]}`,
        status,
        createdAt: worker.startedAt,
        isCurrent: false
      })
    }
  }

  return {
    rootId: `session:${rootSessionId}`,
    currentNodeId,
    nodes,
    clearedFromSessionId: null,
    truncated
  }
}
