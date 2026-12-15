import type {
  SessionLineageNode,
  SessionLineageParams,
  SessionLineageResult
} from '../../shared/chat-margins'
import { isAgentSessionId } from '../../shared/agent-session/identity/agent-session-id'
import { parseExecutionHostId } from '../../shared/execution-host/execution-host'
import {
  clearedInto,
  type AgentSessionRecordReader
} from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { lineageDispatchReads, type LineageDispatch } from './session-lineage-dispatches'

type Node = Omit<SessionLineageNode, 'parentId' | 'isCurrent'>
type Edge = { parent: Node; item: Node | null; kind: Node['kind'] }

const compare = (a: Node, b: Node): number =>
  (a.createdAt ?? 0) - (b.createdAt ?? 0) || (a.id < b.id ? -1 : Number(a.id > b.id))

function workerStatus(dispatch: LineageDispatch): Node['status'] {
  switch (dispatch.status) {
    case 'pending':
      return 'needs'
    case 'dispatched':
      return 'working'
    case 'completed':
      return 'done'
    case 'failed':
      return ['stopped', 'abandoned', 'server_unlinked'].includes(dispatch.lastFailure ?? '')
        ? 'settled'
        : 'failed'
    case 'circuit_broken':
      return 'failed'
  }
}

export function readSessionLineage(
  input: SessionLineageParams,
  db: OrchestrationDb | null,
  records: AgentSessionRecordReader | null
): SessionLineageResult {
  const maxDepth = Math.min(12, Math.max(1, input.maxDepth ?? 8))
  const maxNodes = Math.min(200, Math.max(1, input.maxNodes ?? 120))
  const dispatches = db ? lineageDispatchReads(db) : null
  const sessions = new Map<string, Node>()
  const primary = new Map<string, LineageDispatch | undefined>()
  const dispatchOf = new Map<string, LineageDispatch>()
  const forks = new Map<string, string[]>()
  for (const record of records?.listRecords() ?? []) {
    const from = record.forkedFrom?.sessionId
    if (isAgentSessionId(from)) {
      const children = forks.get(from)
      if (children) {
        children.push(record.sessionId)
      } else {
        forks.set(from, [record.sessionId])
      }
    }
  }

  function workerOf(id: string) {
    if (!primary.has(id)) {
      primary.set(id, dispatches?.byWorker(id))
    }
    return primary.get(id)
  }

  function workerNode(dispatch: LineageDispatch): Node {
    const { sessionId } = dispatch
    if (sessionId && workerOf(sessionId)?.id === dispatch.id) {
      return sessionNode(sessionId)
    }
    const id = `${dispatch.remote ? 'remote' : 'dispatch'}:${dispatch.id}`
    dispatchOf.set(id, dispatch)
    return {
      id,
      kind: dispatch.remote ? 'remote' : 'worker',
      sessionId,
      dispatchId: dispatch.id,
      botItemId: null,
      workspaceId: dispatch.worktreeId,
      environmentId: dispatch.serverEnvironmentId,
      label: dispatch.title || dispatch.serverAgent || 'Worker',
      meta: dispatch.serverAgent ?? '',
      createdAt: dispatch.createdAt,
      status: workerStatus(dispatch)
    }
  }

  function sessionNode(id: string): Node {
    const cached = sessions.get(id)
    if (cached) {
      return cached
    }
    const record = records?.getRecord(id)
    const dispatch = workerOf(id)
    const host = parseExecutionHostId(record?.location.executionHostId)
    const node: Node = {
      id,
      kind: dispatch ? 'worker' : 'chat',
      sessionId: id,
      dispatchId: dispatch?.id ?? null,
      botItemId: null,
      workspaceId: record?.location.workspaceId ?? dispatch?.worktreeId ?? null,
      environmentId: host?.kind === 'runtime' ? host.environmentId : null,
      label: record?.conversationName || dispatch?.title || (dispatch ? 'Worker' : 'Chat'),
      meta: record?.provider ?? '',
      createdAt: record?.createdAt ?? dispatch?.createdAt ?? null,
      status: dispatch ? workerStatus(dispatch) : 'idle'
    }
    if (dispatch) {
      dispatchOf.set(id, dispatch)
    }
    sessions.set(id, node)
    return node
  }

  function clearedFrom(id: string): string | null {
    const predecessor = records?.latestClearedFrom?.(id) ?? records?.listClearedFrom?.(id).at(-1)
    return isAgentSessionId(predecessor) ? predecessor : null
  }

  function parentOf(node: Node): Edge | null {
    if (node.sessionId === node.id) {
      const predecessor = clearedFrom(node.id)
      if (predecessor) {
        return { parent: sessionNode(predecessor), item: null, kind: 'cleared' }
      }
      const fork = records?.getRecord(node.id)?.forkedFrom?.sessionId
      if (isAgentSessionId(fork)) {
        return { parent: sessionNode(fork), item: null, kind: 'fork' }
      }
    }
    const dispatch = dispatchOf.get(node.id)
    const creator = dispatch && dispatches?.parent(dispatch)
    if (!dispatch || !creator) {
      return null
    }
    const parent = typeof creator === 'string' ? sessionNode(creator) : workerNode(creator)
    const itemId = dispatch.itemId
    return {
      parent,
      kind: node.kind,
      item: itemId
        ? {
            ...parent,
            id: `item:${JSON.stringify([parent.id, itemId])}`,
            kind: 'item',
            sessionId: null,
            dispatchId: null,
            botItemId: itemId,
            label: `#${itemId}`,
            status: 'idle',
            meta: '',
            createdAt: dispatch.createdAt
          }
        : null
    }
  }

  const current = sessionNode(input.sessionId)
  const ancestry: Node[] = [current]
  const visited = new Set([current.id])
  let truncated = false
  for (;;) {
    const member = ancestry.at(-1)!
    const edge = parentOf(member)
    if (!edge) {
      break
    }
    const extra = edge.item ? 2 : 1
    if (
      visited.has(edge.parent.id) ||
      ancestry.length + extra > maxNodes ||
      ancestry.length + extra - 1 > maxDepth
    ) {
      truncated = true
      break
    }
    member.kind = edge.kind
    member.botItemId = edge.item?.botItemId ?? null
    visited.add(edge.parent.id)
    if (edge.item) {
      ancestry.push(edge.item)
      visited.add(edge.item.id)
    }
    ancestry.push(edge.parent)
  }

  const nodes = new Map<string, SessionLineageNode>()
  const children = new Map<string, SessionLineageNode[]>()
  const queue: { node: Node; depth: number }[] = []
  function add(node: Node, parentId: string | null, depth: number) {
    const projected = { ...node, parentId, isCurrent: node.id === current.id }
    nodes.set(node.id, projected)
    if (parentId) {
      const siblings = children.get(parentId)
      if (siblings) {
        siblings.push(projected)
      } else {
        children.set(parentId, [projected])
      }
    }
    if (node.kind !== 'item') {
      queue.push({ node, depth })
    }
  }

  ancestry.reverse()
  const root = ancestry[0]!
  ancestry.forEach((node, depth) =>
    add(depth === 0 ? { ...node, kind: 'root' } : node, ancestry[depth - 1]?.id ?? null, depth)
  )

  for (const { node, depth } of queue) {
    const sessionId = node.sessionId === node.id ? node.sessionId : null
    const successor = sessionId && records?.getRecord(sessionId)
    const replacement = successor && clearedInto(successor)
    const forkIds = sessionId ? (forks.get(sessionId) ?? []) : []
    const links = dispatches?.children(sessionId, dispatchOf.get(node.id), maxNodes + 1) ?? []
    const candidates = [
      ...links.map(workerNode),
      ...forkIds.slice(0, maxNodes + 1).map(sessionNode),
      ...(isAgentSessionId(replacement) ? [sessionNode(replacement)] : [])
    ].sort(compare)
    truncated ||= links.length > maxNodes || forkIds.length > maxNodes
    for (const candidate of candidates) {
      const edge = parentOf(candidate)
      if (!edge || edge.parent.id !== node.id) {
        continue
      }
      const existing = nodes.get(candidate.id)
      if (existing) {
        const group = edge.item && nodes.get(edge.item.id)
        if (group && compare(edge.item!, group) < 0) {
          group.createdAt = edge.item!.createdAt
        }
        truncated ||= existing.parentId !== (edge.item?.id ?? node.id)
        continue
      }
      const item = edge.item && nodes.get(edge.item.id)
      if (
        depth + (edge.item ? 2 : 1) > maxDepth ||
        nodes.size + (edge.item && !item ? 2 : 1) > maxNodes
      ) {
        truncated = true
        continue
      }
      if (edge.item && !item) {
        add(edge.item, node.id, depth + 1)
      }
      add(
        { ...candidate, kind: edge.kind, botItemId: edge.item?.botItemId ?? null },
        edge.item?.id ?? node.id,
        depth + (edge.item ? 2 : 1)
      )
    }
  }

  const ordered: SessionLineageNode[] = []
  function visit(id: string) {
    ordered.push(nodes.get(id)!)
    for (const child of (children.get(id) ?? []).sort(compare)) {
      visit(child.id)
    }
  }
  visit(root.id)
  return {
    rootId: root.id,
    currentNodeId: current.id,
    nodes: ordered,
    clearedFromSessionId: clearedFrom(current.id),
    truncated
  }
}
