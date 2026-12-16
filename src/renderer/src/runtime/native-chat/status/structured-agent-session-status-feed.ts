// Share one read-only host status stream per target. Retain latest summaries across disconnect and merge fresh snapshots; tab maps own visibility, so this feed retracts only deleted chats' summaries.

import { AGENT_SESSION_WORKSPACE_SLEEP_MARK_RUNTIME_CAPABILITY } from '../../../../../shared/agent-session/lifecycle/stopping/agent-session-workspace-sleep'
import type {
  AgentSessionConversationName,
  AgentSessionStatusEvent,
  AgentSessionStatusSummary,
  ManualConversationNameOutcome
} from '../../../../../shared/agent-session/agent-session-wire'
import { createManualConversationNameOutcomeFeedState } from '../../../../../shared/agent-session/conversation-naming/manual-conversation-name-outcome'
import {
  applyAgentSessionConversationNames,
  type AgentSessionConversationNames
} from '../../../../../shared/agent-session/conversation-naming/agent-session-conversation-names'
import {
  AgentSessionAssociationObservation,
  applyAgentSessionStatusEvent,
  revokeAgentSessionStatusLiveInPlace,
  type AgentSessionStatusSnapshot
} from '../../../../../shared/agent-session/view/agent-session-status-snapshot-fold'
import { AGENT_SESSION_STATUS_FEED_RUNTIME_CAPABILITY } from '../../../../../shared/agent-session/view/agent-session-attention-capabilities'
import { agentSessionStatusSleptAt } from '../../../../../shared/agent-session/view/agent-session-status-slept-at'
import { runtimeEnvironmentSupportsCapability } from '../../rpc/compatibility/runtime-capability-proof'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { subscribeStructuredAgentSessionStatus } from '../requests/structured-agent-session-subscriptions'
import {
  createStructuredAgentSessionStatusDispatch,
  membershipChanges,
  type StructuredAgentSessionStatusChange
} from './structured-agent-session-status-dispatch'
import { createStructuredAgentSessionStatusReceipts } from './structured-agent-session-status-receipts'

export type StructuredAgentSessionStatusFeedOwner = {
  activate: () => () => void
  /** The live map, updated in place: read entries, never use its identity as a change signal. */
  getSnapshot: () => AgentSessionStatusSnapshot
  /** Updated in place alongside `getNamingRevision`; read entries, compare `getNamingRevision` for changes. */
  getNamingSnapshot: () => AgentSessionConversationNames
  getNamingRevision: () => number
  getAssociationRevision: () => number
  getSessionSleepState: (sessionId: string) => number | null | undefined
  getNamingActive: (sessionId: string) => boolean | null
  getManualNamingOutcome: (sessionId: string) => ManualConversationNameOutcome | null
  /** True once a naming snapshot carries `manualNamingOutcomes` (even `{}`); false on legacy hosts; null before any naming snapshot. */
  supportsManualNamingOutcomes: () => boolean | null
  getSessionObservation: (sessionId: string) => 'live' | 'unverifiable'
  /** Host-wide readers; each update says which sessions it touched. */
  subscribe: (listener: (change: StructuredAgentSessionStatusChange) => void) => () => void
  /** Per-chat readers wake only for updates touching their session. */
  subscribeSession: (sessionId: string, listener: () => void) => () => void
}

const RECONNECT_MAX_DELAY_MS = 5_000

/** `stop` is the map's own teardown, not part of the owner contract callers hold. */
type OwnedStatusFeed = StructuredAgentSessionStatusFeedOwner & {
  stop: () => void
  receiptFor: (sessionId: string, authorityAt: number) => number | undefined
}

const owners = new Map<string, OwnedStatusFeed>()

export function structuredAgentSessionStatusFeedKey(target: RuntimeClientTarget): string {
  return target.kind === 'local' ? 'local' : `environment:${target.environmentId}`
}

function createOwner(target: RuntimeClientTarget): OwnedStatusFeed {
  // Updated in place like a keyed entity store: one session's change must not copy every retained summary.
  const snapshot = new Map<string, AgentSessionStatusSummary>()
  const names = new Map<string, AgentSessionConversationName>()
  const manualOutcomes = createManualConversationNameOutcomeFeedState()
  let namingRevision = 0
  const associations = new AgentSessionAssociationObservation()
  let namingActiveSessionIds: Set<string> | null = null
  const confirmedSessions = new Set<string>()
  const receipts = createStructuredAgentSessionStatusReceipts()
  // Disconnect revokes live execution, but each chat's last Sleep answer still holds.
  const knownSleep = new Map<string, number | null>()
  const observeSession = (session: AgentSessionStatusSummary): void => {
    confirmedSessions.add(session.sessionId)
    knownSleep.set(session.sessionId, agentSessionStatusSleptAt(session))
    if (target.kind !== 'local') {
      receipts.observe(session)
    }
  }
  const dispatch = createStructuredAgentSessionStatusDispatch()
  const emit = dispatch.emit
  const activations = new Set<symbol>()
  let sleepResolved = false
  let generation = 0
  let handle: { unsubscribe: () => void } | null = null
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let reconnectAttempt = 0

  const applyEvent = (event: AgentSessionStatusEvent): void => {
    const touched = new Set<string>()
    let wholeHost = false
    if (event.type === 'snapshot') {
      // Naming metadata precedes the full status snapshot and says nothing about Sleep.
      const hasNaming = event.namingActiveSessionIds !== undefined
      const resolvesSleep = !sleepResolved && !hasNaming
      sleepResolved ||= resolvesSleep
      // Resolving Sleep or first learning naming activity answers for every session, listed or not.
      wholeHost = resolvesSleep
      reconnectAttempt = 0
      if (hasNaming) {
        const next = new Set(event.namingActiveSessionIds)
        const moved = membershipChanges(namingActiveSessionIds, next)
        wholeHost ||= moved === null
        moved?.forEach((sessionId) => touched.add(sessionId))
        namingActiveSessionIds = next
      }
      // Paired-host frames are unchecked; the names fold ignores a malformed list, so must this.
      for (const note of Array.isArray(event.conversationNames) ? event.conversationNames : []) {
        if (typeof note?.sessionId === 'string') {
          touched.add(note.sessionId)
        }
      }
      wholeHost =
        manualOutcomes.applySnapshot(event.manualNamingOutcomes, hasNaming, touched) || wholeHost
      event.sessions.forEach(observeSession)
    } else if (event.type === 'status') {
      observeSession(event.session)
    } else if (event.type === 'removed' && Array.isArray(event.sessionIds)) {
      for (const sessionId of event.sessionIds) {
        confirmedSessions.delete(sessionId)
        knownSleep.delete(sessionId)
        manualOutcomes.remove(sessionId)
        receipts.remove(sessionId)
      }
    } else {
      return
    }
    associations.observe(event)
    // Mutate in place with a revision counter so a single rename never clones tens of thousands of entries.
    if (applyAgentSessionConversationNames(names, event)) {
      namingRevision += 1
    }
    for (const sessionId of applyAgentSessionStatusEvent(snapshot, event)) {
      touched.add(sessionId)
    }
    emit(wholeHost ? null : touched)
  }
  const active = (candidate: number): boolean => activations.size > 0 && candidate === generation
  const clearReconnect = (): void => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
  }
  const dropHandle = (): void => {
    handle?.unsubscribe()
    handle = null
  }
  let open = (): void => {}
  const scheduleReconnect = (candidate: number): void => {
    if (!active(candidate) || reconnectTimer) {
      return
    }
    const delay = Math.min(250 * 2 ** reconnectAttempt, RECONNECT_MAX_DELAY_MS)
    reconnectAttempt += 1
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      if (active(candidate)) {
        open()
      }
    }, delay)
  }
  const clearObservation = (): boolean => {
    const observed =
      confirmedSessions.size > 0 ||
      namingActiveSessionIds !== null ||
      manualOutcomes.isSupported() !== null
    namingActiveSessionIds = null
    manualOutcomes.clear()
    confirmedSessions.clear()
    return observed
  }
  // Lost contact revokes verified execution, never proves exit or settles sessions.
  const loseConnection = (candidate: number): void => {
    if (candidate !== generation) {
      return
    }
    generation += 1
    clearObservation()
    revokeAgentSessionStatusLiveInPlace(snapshot)
    emit(null)
    dropHandle()
    scheduleReconnect(generation)
  }
  const subscribeToHost = (candidate: number): void => {
    const onDisconnect = (): void => {
      if (active(candidate)) {
        loseConnection(candidate)
      }
    }
    void subscribeStructuredAgentSessionStatus(
      target,
      (event) => {
        if (!active(candidate)) {
          return
        }
        if (event.type === 'end') {
          loseConnection(candidate)
          return
        }
        applyEvent(event)
      },
      onDisconnect,
      onDisconnect
    )
      .then((opened) => {
        if (active(candidate)) {
          handle = opened
        } else {
          opened.unsubscribe()
        }
      })
      .catch(() => loseConnection(candidate))
  }
  open = (): void => {
    const candidate = ++generation
    associations.renew()
    dropHandle()
    if (target.kind !== 'environment') {
      // A local host is this build; only a remote one can predate the method.
      subscribeToHost(candidate)
      return
    }
    const environmentId = target.environmentId
    void Promise.all([
      runtimeEnvironmentSupportsCapability(
        environmentId,
        AGENT_SESSION_STATUS_FEED_RUNTIME_CAPABILITY
      ),
      runtimeEnvironmentSupportsCapability(
        environmentId,
        AGENT_SESSION_WORKSPACE_SLEEP_MARK_RUNTIME_CAPABILITY
      )
    ])
      .then(([supported, marksSleep]) => {
        if (!active(candidate)) {
          return
        }
        if (!marksSleep || !supported) {
          sleepResolved = true
          emit(null)
        }
        // Unsupported method is final to avoid endless relay probes; failed capability probes remain retryable.
        if (supported) {
          subscribeToHost(candidate)
          return
        }
        console.warn('[structured-session-status] host too old for the status feed', environmentId)
      })
      .catch(() => loseConnection(candidate))
  }
  const stop = (): void => {
    generation += 1
    clearReconnect()
    dropHandle()
    reconnectAttempt = 0
    // Teardown has no active readers; next subscription owns re-confirmation.
    const observed = clearObservation()
    // Readers that outlive activation (hooks that activate conditionally) must see lost observation too.
    if (revokeAgentSessionStatusLiveInPlace(snapshot).length > 0 || observed) {
      emit(null)
    }
  }

  return {
    activate: () => {
      const token = Symbol('status-feed')
      activations.add(token)
      if (activations.size === 1) {
        open()
      }
      return () => {
        activations.delete(token)
        if (activations.size === 0) {
          stop()
        }
      }
    },
    getSnapshot: () => snapshot,
    getNamingSnapshot: () => names,
    getNamingRevision: () => namingRevision,
    getAssociationRevision: () => associations.revision,
    getSessionSleepState: (sessionId) =>
      knownSleep.has(sessionId) ? knownSleep.get(sessionId) : sleepResolved ? null : undefined,
    getNamingActive: (sessionId) => namingActiveSessionIds?.has(sessionId) ?? null,
    getManualNamingOutcome: manualOutcomes.get,
    supportsManualNamingOutcomes: manualOutcomes.isSupported,
    getSessionObservation: (sessionId) =>
      confirmedSessions.has(sessionId) ? 'live' : 'unverifiable',
    receiptFor: receipts.receiptFor,
    subscribe: dispatch.subscribe,
    subscribeSession: dispatch.subscribeSession,
    stop
  }
}

export function getStructuredAgentSessionStatusFeed(
  target: RuntimeClientTarget
): StructuredAgentSessionStatusFeedOwner {
  const key = structuredAgentSessionStatusFeedKey(target)
  let owner = owners.get(key)
  if (!owner) {
    owner = createOwner(target)
    owners.set(key, owner)
  }
  return owner
}

export function readStructuredAgentSessionEvidenceReceivedAt(
  hostKey: string,
  sessionId: string,
  authorityAt: number
): number | undefined {
  return owners.get(hostKey)?.receiptFor(sessionId, authorityAt)
}

export function resetStructuredAgentSessionStatusFeedsForTests(): void {
  // Stop subscriptions/reconnects before clearing map or they reopen unheld streams in the next test.
  for (const owner of owners.values()) {
    owner.stop()
  }
  owners.clear()
}
