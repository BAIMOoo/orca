import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { isLineageMethodNotFoundError } from '@/components/chat-margins/chat-margins-lineage'
import {
  orchestrationProducer,
  selectVisibleAgentOrchestration,
  type VisibleOrchestrationState
} from '@/runtime/agent-orchestration/visible-agent-orchestration'
import { rowIdentities } from '@/runtime/agent-orchestration/orchestration-row-identities'
import { remoteRowContextsFor } from '@/runtime/agent-orchestration/remote-row-orchestration'
import { getStructuredAgentSessionStatusFeed } from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import {
  SESSION_LINEAGE_RPC_METHOD,
  type SessionLineageNode,
  type SessionLineageResult
} from '../../../../../shared/chat-margins'
import {
  parseExecutionHostId,
  toRuntimeExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { CanvasLineageEdgeModel } from './global-canvas-types'

type EdgeSource = CanvasLineageEdgeModel['source']
type SessionAddress = { hostId: string; sessionId: string }
export type CanvasLineageCard = {
  rowKey: string
  hostId: string
  sessionId?: string | null
  paneKey?: string
  dispatchId?: string | null
}
export type CanvasLineageSnapshot = { hostId: string; result: SessionLineageResult }
export type CanvasLineageInput = {
  cards: readonly CanvasLineageCard[]
  onlineHostIds: ReadonlySet<string>
  orchestration?: ReturnType<typeof selectVisibleAgentOrchestration>
  orchestrationHosts?: ReadonlyMap<string, string>
  forks?: ReadonlyMap<string, ReadonlyMap<string, string>>
  snapshots?: readonly CanvasLineageSnapshot[]
}

export function canvasRuntimeTarget(hostId: string): RuntimeClientTarget | null {
  const host = parseExecutionHostId(hostId)
  if (host?.kind === 'runtime') {
    return { kind: 'environment', environmentId: host.environmentId }
  }
  return host?.kind === 'local' ? { kind: 'local' } : null
}

function uniqueIndex<T>(
  values: Iterable<T>,
  keyOf: (value: T) => string | undefined
): Map<string, T | null> {
  const index = new Map<string, T | null>()
  for (const value of values) {
    const key = keyOf(value)
    if (key) {
      index.set(key, index.has(key) ? null : value)
    }
  }
  return index
}

function key(hostId: string, identity: string): string {
  return JSON.stringify([hostId, identity])
}

function nodeAddress(hostId: string, node: SessionLineageNode): SessionAddress | null {
  if (node.sessionId) {
    return {
      hostId: node.environmentId ? toRuntimeExecutionHostId(node.environmentId) : hostId,
      sessionId: node.sessionId
    }
  }
  return null
}

export function computeCanvasLineageEdges(input: CanvasLineageInput): CanvasLineageEdgeModel[] {
  const { cards, onlineHostIds, orchestration, orchestrationHosts, forks, snapshots = [] } = input
  const byPane = uniqueIndex(cards, (card) =>
    card.paneKey ? key(card.hostId, card.paneKey) : undefined
  )
  const bySession = uniqueIndex(cards, (card) =>
    card.sessionId ? key(card.hostId, card.sessionId) : undefined
  )
  const byDispatch = new Map<string, Set<string>>()
  const verifiedHosts = new Set(snapshots.map(({ hostId }) => hostId))
  const recordDispatch = (dispatchId: string, address: SessionAddress): void => {
    const dispatchKey = key(address.hostId, dispatchId)
    const sessions = byDispatch.get(dispatchKey) ?? new Set<string>()
    sessions.add(address.sessionId)
    byDispatch.set(dispatchKey, sessions)
  }
  const edges = new Map<string, CanvasLineageEdgeModel>()
  const add = (
    from: CanvasLineageCard | null | undefined,
    to: CanvasLineageCard | null | undefined,
    source: EdgeSource
  ): void => {
    if (
      !from ||
      !to ||
      from.rowKey === to.rowKey ||
      !onlineHostIds.has(from.hostId) ||
      !onlineHostIds.has(to.hostId)
    ) {
      return
    }
    if (
      from.hostId !== to.hostId &&
      [from.hostId, to.hostId].some((hostId) => hostId !== 'local' && !verifiedHosts.has(hostId))
    ) {
      return
    }
    const id = JSON.stringify([from.rowKey, to.rowKey])
    edges.set(id, {
      id,
      fromRowKey: from.rowKey,
      toRowKey: to.rowKey,
      kind: from.hostId === to.hostId ? 'same-host' : 'cross-host',
      source
    })
  }
  for (const card of cards) {
    if (card.paneKey && orchestration && Object.hasOwn(orchestration, card.paneKey)) {
      const context = orchestration[card.paneKey]
      const host = orchestrationHosts?.get(card.paneKey) ?? orchestrationProducer(context)
      if (host === card.hostId && byPane.get(key(card.hostId, card.paneKey)) === card) {
        if (context.dispatchId && context.dispatchStatus && card.sessionId) {
          recordDispatch(context.dispatchId, { hostId: card.hostId, sessionId: card.sessionId })
        }
        if (context.parentPaneKey) {
          add(byPane.get(key(host, context.parentPaneKey)), card, 'orchestration')
        }
      }
    }
    const parentId = card.sessionId ? forks?.get(card.hostId)?.get(card.sessionId) : undefined
    if (parentId && card.sessionId) {
      add(
        bySession.get(key(card.hostId, parentId)),
        bySession.get(key(card.hostId, card.sessionId)),
        'fork'
      )
    }
    if (card.dispatchId && card.sessionId) {
      recordDispatch(card.dispatchId, { hostId: card.hostId, sessionId: card.sessionId })
    }
  }
  for (const { hostId, result } of snapshots) {
    if (!onlineHostIds.has(hostId)) {
      continue
    }
    for (const node of result.nodes) {
      const address = nodeAddress(hostId, node)
      if (address?.hostId === hostId && node.kind !== 'remote' && node.dispatchId) {
        recordDispatch(node.dispatchId, address)
      }
    }
  }
  const resolveAddress = (hostId: string, node: SessionLineageNode): SessionAddress | null => {
    const address = nodeAddress(hostId, node)
    if (address || !node.dispatchId || !node.environmentId) {
      return address
    }
    const remoteHostId = toRuntimeExecutionHostId(node.environmentId)
    const matches = byDispatch.get(key(remoteHostId, node.dispatchId))
    const sessionId = matches?.size === 1 ? matches.values().next().value : undefined
    return sessionId ? { hostId: remoteHostId, sessionId } : null
  }
  for (const { hostId, result } of snapshots) {
    if (!onlineHostIds.has(hostId)) {
      continue
    }
    const nodes = uniqueIndex(result.nodes, ({ id }) => id)
    for (const node of result.nodes) {
      let parent = node.parentId ? nodes.get(node.parentId) : undefined
      const seen = new Set([node.id])
      while (parent?.kind === 'item' && !seen.has(parent.id)) {
        seen.add(parent.id)
        parent = parent.parentId ? nodes.get(parent.parentId) : undefined
      }
      if (!parent || parent.kind === 'item' || nodes.get(node.id) !== node) {
        continue
      }
      const from = resolveAddress(hostId, parent)
      const to = resolveAddress(hostId, node)
      if (from && to) {
        add(
          bySession.get(key(from.hostId, from.sessionId)),
          bySession.get(key(to.hostId, to.sessionId)),
          from.hostId !== to.hostId && !node.sessionId ? 'remote-dispatch' : 'session-lineage'
        )
      }
    }
  }
  return [...edges.values()]
}

function validCanvasLineageResult(result: SessionLineageResult): boolean {
  return (
    Array.isArray(result?.nodes) &&
    result.nodes.length <= 64 &&
    result.nodes.every(
      (node) =>
        node &&
        typeof node.id === 'string' &&
        (node.parentId === null || typeof node.parentId === 'string') &&
        (node.sessionId === null || typeof node.sessionId === 'string') &&
        (node.dispatchId === null || typeof node.dispatchId === 'string') &&
        (node.environmentId === null || typeof node.environmentId === 'string')
    )
  )
}

export function readCanvasLiveLineage(
  state: VisibleOrchestrationState,
  onlineHostIds: ReadonlySet<string>
): Pick<CanvasLineageInput, 'orchestration' | 'orchestrationHosts' | 'forks'> {
  const forks = new Map<string, ReadonlyMap<string, string>>()
  for (const hostId of onlineHostIds) {
    const target = canvasRuntimeTarget(hostId)
    if (!target) {
      continue
    }
    const parents = new Map<string, string>()
    for (const [sessionId, named] of getStructuredAgentSessionStatusFeed(
      target
    ).getNamingSnapshot()) {
      if (named.forkedFrom?.sessionId) {
        parents.set(sessionId, named.forkedFrom.sessionId)
      }
    }
    forks.set(hostId, parents)
  }
  const orchestration = selectVisibleAgentOrchestration(state)
  const orchestrationHosts = new Map<string, string>()
  const canonical = rowIdentities(state).canonical
  for (const [paneKey, context] of Object.entries(remoteRowContextsFor(state))) {
    const host = canonical.get(paneKey)?.host
    if (host && orchestration[paneKey] === context) {
      orchestrationHosts.set(paneKey, host)
    }
  }
  return { orchestration, orchestrationHosts, forks }
}

export async function loadCanvasLineage(
  seeds: readonly SessionAddress[],
  onlineHostIds: ReadonlySet<string>,
  signal?: AbortSignal
): Promise<CanvasLineageSnapshot[]> {
  const covered = new Set<string>()
  const unsupportedHosts = new Set<string>()
  const snapshots: CanvasLineageSnapshot[] = []
  let remaining = 8
  for (const { hostId, sessionId } of seeds) {
    if (signal?.aborted || remaining === 0) {
      break
    }
    const target = onlineHostIds.has(hostId) ? canvasRuntimeTarget(hostId) : null
    const seed = key(hostId, sessionId)
    if (!target || covered.has(seed) || unsupportedHosts.has(hostId)) {
      continue
    }
    covered.add(seed)
    remaining--
    try {
      const result = await callRuntimeRpc<SessionLineageResult>(
        target,
        SESSION_LINEAGE_RPC_METHOD,
        { sessionId, maxDepth: 6, maxNodes: 64 },
        {
          background: true,
          suppressFeatureInteraction: true,
          reuseRecentCompatibilityFailure: true,
          timeoutMs: 5_000,
          signal,
          abortableLocal: true
        }
      )
      if (
        validCanvasLineageResult(result) &&
        result.nodes.some((node) => node.sessionId === sessionId)
      ) {
        snapshots.push({ hostId, result })
        for (const node of result.nodes) {
          const address = nodeAddress(hostId, node)
          if (address?.hostId === hostId) {
            covered.add(key(hostId, address.sessionId))
          }
        }
      }
    } catch (error) {
      if (isLineageMethodNotFoundError(error)) {
        unsupportedHosts.add(hostId)
      }
    }
  }
  return signal?.aborted ? [] : snapshots
}
