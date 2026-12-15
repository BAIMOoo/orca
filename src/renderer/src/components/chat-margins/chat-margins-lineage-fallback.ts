import type { BotChatTreeChat, BotChatTreeWorker } from '../../../../shared/bots/bot-chat-tree'
import type { AgentSessionConversationNames } from '../../../../shared/agent-session/conversation-naming/agent-session-conversation-names'
import type { StructuredAgentSubagentRoster } from '../../../../shared/agent-session/view/structured-agent-session-subagent-roster'
import type { OrchestrationSessionWorker } from '../../../../shared/orchestration-session-workers'
import type { NativeChatSubagentState } from '../../../../shared/native-chat/native-chat-types'
import type {
  ChatMarginTreeModel,
  ChatMarginTreeNode,
  SessionLineageNode,
  SessionLineageNodeStatus,
  SessionLineageResult
} from './chat-margins-contracts'
import type { ChatMarginsCopy } from './chat-margins-i18n'

const MAX_FALLBACK_FORK_NODES = 64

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

export function mergeSubagentRosterIntoLineage(
  result: SessionLineageResult,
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

export function buildClientFallbackLineage(input: {
  sessionId: string
  worktreeId: string | null
  environmentId: string | null
  currentTitle: string | null
  currentIsWorking: boolean
  namingSnapshot: AgentSessionConversationNames
  workers: readonly OrchestrationSessionWorker[]
  botChats?: readonly BotChatTreeChat[]
  copy: ChatMarginsCopy
}): SessionLineageResult {
  const {
    sessionId,
    worktreeId,
    environmentId,
    currentTitle,
    currentIsWorking,
    namingSnapshot,
    workers,
    botChats = [],
    copy
  } = input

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

  const nodes: SessionLineageNode[] = []
  const seenSessions = new Set<string>()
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
    const status: SessionLineageNodeStatus = isCurrent && currentIsWorking ? 'working' : 'idle'
    const kind = isRoot ? 'root' : 'fork'
    const nodeId = `session:${next.sid}`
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
    const note = namingSnapshot.get(sessionId)
    const status: SessionLineageNodeStatus = currentIsWorking ? 'working' : 'idle'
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

  const seenDispatches = new Set<string>()
  const seenWorkerSessions = new Set<string>(seenSessions)
  const matchingBotChat = botChats.find(
    (chat) =>
      chat.chatId === sessionId || chat.liveSessionId === sessionId || chat.chatId === rootSessionId
  )
  if (matchingBotChat) {
    const targetSession = matchingBotChat.liveSessionId ?? matchingBotChat.chatId
    const parentNodeId = seenSessions.has(targetSession)
      ? `session:${targetSession}`
      : currentNodeId
    for (const worker of [...matchingBotChat.running, ...matchingBotChat.finished]) {
      const dispatchKey = worker.dispatchId ?? worker.key
      if (seenDispatches.has(dispatchKey)) {
        continue
      }
      seenDispatches.add(dispatchKey)
      const status = mapBotWorkerStatus(worker)
      const kind = worker.host === 'remote' ? 'remote' : 'worker'
      nodes.push({
        id: `worker:${dispatchKey}`,
        parentId: parentNodeId,
        kind,
        sessionId: null,
        dispatchId: worker.dispatchId ?? null,
        botItemId: null,
        workspaceId: worker.worktreeId ?? worktreeId,
        environmentId: worker.hostId ?? environmentId,
        label: worker.title.trim() || copy.kindLabels[kind],
        meta: `${copy.statusLabels[status]} · ${worker.agent ?? copy.kindLabels[kind]}`,
        status,
        createdAt: worker.startedAt,
        isCurrent: false
      })
    }
  }

  for (const worker of workers) {
    if (seenDispatches.has(worker.dispatchId)) {
      continue
    }
    if (worker.chatSessionId && seenWorkerSessions.has(worker.chatSessionId)) {
      continue
    }
    seenDispatches.add(worker.dispatchId)
    if (worker.chatSessionId) {
      seenWorkerSessions.add(worker.chatSessionId)
    }
    const status = mapSessionWorkerStatus(worker)
    const kind = worker.host === 'remote' ? 'remote' : 'worker'
    nodes.push({
      id: `worker:${worker.dispatchId}`,
      parentId: currentNodeId,
      kind,
      sessionId: worker.chatSessionId,
      dispatchId: worker.dispatchId,
      botItemId: null,
      workspaceId: worker.worktreeId ?? worktreeId,
      environmentId: worker.hostEnvironmentId ?? environmentId,
      label: worker.title.trim() || copy.kindLabels[kind],
      meta: `${copy.statusLabels[status]} · ${worker.agent ?? copy.kindLabels[kind]}`,
      status,
      createdAt: worker.startedAt,
      isCurrent: false
    })
  }

  return {
    rootId: `session:${rootSessionId}`,
    currentNodeId,
    nodes,
    clearedFromSessionId: null,
    truncated
  }
}
