import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { makeStructuredChatTab } from '@/store/slices/tabs/tab-group.test-fixture'
import { projectStatus } from '@/components/native-chat/session/status/structured-agent-session-status-projection'
import type { StructuredTab } from '@/components/native-chat/session/status/structured-agent-session-tabs'
import { chatPaneKey } from '../../../../../shared/agent-session/view/structured-agent-session-projection'
import { isStructuredTab } from '../../../../../shared/agent-session/view/structured-agent-session-tab'
import {
  AGENT_STATUS_STALE_AFTER_MS,
  isAgentStatusFresh
} from '../../../../../shared/agent-status/contracts/agent-status-freshness'
import type {
  AgentSessionStatusEvent,
  AgentSessionStatusSummary
} from '../../../../../shared/agent-session/agent-session-wire'
import {
  matchingLiveBotChatFaultReceiptAt,
  resolveBotChatClientUnread
} from '../../../../../shared/bots/bot-chat-client-unread'
import {
  getStructuredAgentSessionStatusFeed,
  readStructuredAgentSessionEvidenceReceivedAt,
  resetStructuredAgentSessionStatusFeedsForTests,
  structuredAgentSessionStatusFeedKey
} from './structured-agent-session-status-feed'
import {
  requestChatTitleRegeneration,
  resetChatTitleRegenerateInFlightForTests
} from '../naming/manual-conversation-name-outcome-tracker'
import type { ManualRegenerationTerminalEvent } from '../naming/manual-conversation-name-outcome-feedback'

type StreamCallbacks = {
  onEvent: (event: AgentSessionStatusEvent) => void
  onError: () => void
  onClose: () => void
}

const streams = new Map<string, StreamCallbacks>()

vi.mock('../requests/structured-agent-session-subscriptions', () => ({
  subscribeStructuredAgentSessionStatus: vi.fn(
    async (
      target: { kind: 'local' } | { kind: 'environment'; environmentId: string },
      onEvent: (event: AgentSessionStatusEvent) => void,
      onError: () => void,
      onClose: () => void
    ) => {
      const key = structuredAgentSessionStatusFeedKey(target)
      streams.set(key, { onEvent, onError, onClose })
      return { unsubscribe: vi.fn() }
    }
  )
}))

const regenerateRpcMock = vi.fn<(...args: unknown[]) => Promise<{ accepted: boolean }>>(
  async () => ({ accepted: true })
)
vi.mock('../../rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (...args: unknown[]) => regenerateRpcMock(...args)
}))

vi.mock('../../rpc/compatibility/runtime-capability-proof', () => ({
  runtimeEnvironmentSupportsCapability: vi.fn(async () => true)
}))

function remoteSummary(
  sessionId: string,
  updatedAt: number,
  overrides: Partial<AgentSessionStatusSummary> = {}
): AgentSessionStatusSummary {
  return {
    sessionId,
    workspaceId: 'wt-1',
    agent: 'claude',
    status: 'working',
    hostExecutionOwned: true,
    latestPrompt: 'hello',
    updatedAt,
    ...overrides
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(Date.UTC(2026, 0, 15, 12, 0, 0))
  streams.clear()
  resetStructuredAgentSessionStatusFeedsForTests()
})

afterEach(() => {
  resetStructuredAgentSessionStatusFeedsForTests()
  vi.useRealTimers()
})

describe('structured-agent-session-status-feed mirrored receipt & disconnect observation', () => {
  it('records first local receipt for paired-host sessions without extending on repeated evidence across reconnect', async () => {
    const target = { kind: 'environment' as const, environmentId: 'peer-1' }
    const hostKey = structuredAgentSessionStatusFeedKey(target)
    const feed = getStructuredAgentSessionStatusFeed(target)
    const release = feed.activate()
    await vi.waitFor(() => expect(streams.has(hostKey)).toBe(true))

    const firstLocalNow = Date.now()
    const skewedRemoteUpdatedAt = firstLocalNow - 31 * 60_000
    streams.get(hostKey)!.onEvent({
      type: 'snapshot',
      sessions: [remoteSummary('sess-1', skewedRemoteUpdatedAt)]
    })

    expect(feed.getSessionObservation('sess-1')).toBe('live')
    expect(
      readStructuredAgentSessionEvidenceReceivedAt(hostKey, 'sess-1', skewedRemoteUpdatedAt)
    ).toBe(firstLocalNow)

    // Disconnect flips observation to unverifiable and revokes hostExecutionOwned, retaining receipt.
    vi.setSystemTime(firstLocalNow + 5 * 60_000)
    streams.get(hostKey)!.onClose()
    expect(feed.getSessionObservation('sess-1')).toBe('unverifiable')
    expect(feed.getSnapshot().get('sess-1')?.hostExecutionOwned).toBeUndefined()
    expect(
      readStructuredAgentSessionEvidenceReceivedAt(hostKey, 'sess-1', skewedRemoteUpdatedAt)
    ).toBe(firstLocalNow)

    // Reconnect re-delivering identical authority updatedAt must NOT extend first receipt time.
    await vi.advanceTimersByTimeAsync(300)
    streams.get(hostKey)!.onEvent({
      type: 'snapshot',
      sessions: [remoteSummary('sess-1', skewedRemoteUpdatedAt)]
    })
    expect(feed.getSessionObservation('sess-1')).toBe('live')
    expect(
      readStructuredAgentSessionEvidenceReceivedAt(hostKey, 'sess-1', skewedRemoteUpdatedAt)
    ).toBe(firstLocalNow)

    // Fresh remote evidence with newer updatedAt advances receipt to current local clock.
    const secondLocalNow = firstLocalNow + 10 * 60_000
    vi.setSystemTime(secondLocalNow)
    const newerRemoteUpdatedAt = skewedRemoteUpdatedAt + 1_000
    streams.get(hostKey)!.onEvent({
      type: 'status',
      session: remoteSummary('sess-1', newerRemoteUpdatedAt)
    })
    expect(
      readStructuredAgentSessionEvidenceReceivedAt(hostKey, 'sess-1', newerRemoteUpdatedAt)
    ).toBe(secondLocalNow)

    release()
  })

  it('does not stamp mirrored receipts for local host feeds', async () => {
    const target = { kind: 'local' as const }
    const hostKey = structuredAgentSessionStatusFeedKey(target)
    const feed = getStructuredAgentSessionStatusFeed(target)
    const release = feed.activate()
    await vi.waitFor(() => expect(streams.has(hostKey)).toBe(true))

    const now = Date.now()
    streams.get(hostKey)!.onEvent({
      type: 'status',
      session: remoteSummary('sess-local', now)
    })
    expect(readStructuredAgentSessionEvidenceReceivedAt(hostKey, 'sess-local', now)).toBeUndefined()
    release()
  })

  it('retains first local receipt across replayed removed -> snapshot/status so stale evidence never renews a 30m lease (B2)', async () => {
    const target = { kind: 'environment' as const, environmentId: 'peer-b2' }
    const hostKey = structuredAgentSessionStatusFeedKey(target)
    const feed = getStructuredAgentSessionStatusFeed(target)
    const release = feed.activate()
    await vi.waitFor(() => expect(streams.has(hostKey)).toBe(true))

    const rawTab = makeStructuredChatTab({
      id: 'b2-tab',
      entityId: 'sess-b2',
      worktreeId: 'wt-b2',
      agentSessionAgent: 'claude',
      label: 'Remote B2',
      executionHostId: 'runtime:peer-b2'
    })
    if (!isStructuredTab(rawTab)) {
      throw new Error('fixture is not a chat tab')
    }
    const tab: StructuredTab = rawTab
    const paneKey = chatPaneKey(tab.entityId)
    useAppStore.setState({ unifiedTabsByWorktree: { [tab.worktreeId]: [tab] } })
    useAppStore.getState().transactAgentStatuses((tx) => tx.getState().removeAgentStatus(paneKey))

    const projectFromFeed = () => {
      const current = feed.getSnapshot().get(tab.entityId) ?? null
      useAppStore
        .getState()
        .transactAgentStatuses((tx) =>
          projectStatus(tx, tab, current, feed.getSessionObservation(tab.entityId), null, hostKey)
        )
      return useAppStore.getState().agentStatusByPaneKey.get(paneKey)
    }

    const firstLocalNow = Date.now()
    const skewedFailureAt = firstLocalNow - AGENT_STATUS_STALE_AFTER_MS - 60_000
    const failedSummary = remoteSummary(tab.entityId, skewedFailureAt, {
      workspaceId: tab.worktreeId,
      status: 'idle',
      turnOutcome: 'failure',
      hostExecutionOwned: undefined,
      statusStartedAt: skewedFailureAt
    })

    // First delivery is fresh on local receipt despite 31m slow host clock.
    streams.get(hostKey)!.onEvent({ type: 'snapshot', sessions: [failedSummary] })
    const initialRow = projectFromFeed()
    expect(initialRow?.mirroredEvidenceReceivedAt).toBe(firstLocalNow)
    expect(initialRow && isAgentStatusFresh(initialRow, firstLocalNow)).toBe(true)

    // 31m later, host replays removed followed by snapshot/status carrying the exact same authority evidence.
    const expiredNow = firstLocalNow + AGENT_STATUS_STALE_AFTER_MS + 60_000
    vi.setSystemTime(expiredNow)
    streams.get(hostKey)!.onEvent({ type: 'removed', sessionIds: [tab.entityId] })
    expect(projectFromFeed()).toBeUndefined()

    streams.get(hostKey)!.onEvent({ type: 'snapshot', sessions: [failedSummary] })
    const replayedFromSnapshot = projectFromFeed()
    expect(replayedFromSnapshot?.mirroredEvidenceReceivedAt).toBe(firstLocalNow)
    expect(replayedFromSnapshot && isAgentStatusFresh(replayedFromSnapshot, expiredNow)).toBe(false)
    expect(
      useAppStore.getState().agentStatusByPaneKey.projection.summary(tab.worktreeId).hasFailed
    ).toBe(false)

    // Replaying removed -> status with equal or older authorityAt also keeps the original receipt.
    streams.get(hostKey)!.onEvent({ type: 'removed', sessionIds: [tab.entityId] })
    projectFromFeed()
    streams.get(hostKey)!.onEvent({
      type: 'status',
      session: { ...failedSummary, updatedAt: skewedFailureAt - 5_000 }
    })
    const replayedOlder = projectFromFeed()
    expect(replayedOlder?.mirroredEvidenceReceivedAt).toBe(firstLocalNow)
    expect(replayedOlder && isAgentStatusFresh(replayedOlder, expiredNow)).toBe(false)

    // Strictly newer authority evidence starts a fresh local receipt lease.
    const newerFailureAt = skewedFailureAt + 120_000
    streams.get(hostKey)!.onEvent({
      type: 'status',
      session: { ...failedSummary, updatedAt: newerFailureAt, statusStartedAt: newerFailureAt }
    })
    const freshAgain = projectFromFeed()
    expect(freshAgain?.mirroredEvidenceReceivedAt).toBe(expiredNow)
    expect(freshAgain && isAgentStatusFresh(freshAgain, expiredNow)).toBe(true)

    release()
  })

  it('retains fault receipts across oversized snapshots, reconnect with a delayed tree, and normal-session churn', async () => {
    const target = { kind: 'environment' as const, environmentId: 'peer-b2-evict' }
    const hostKey = structuredAgentSessionStatusFeedKey(target)
    const feed = getStructuredAgentSessionStatusFeed(target)
    const release = feed.activate()
    await vi.waitFor(() => expect(streams.has(hostKey)).toBe(true))

    const rawTab = makeStructuredChatTab({
      id: 'b2-evict-tab',
      entityId: 'sess-b2-fail',
      worktreeId: 'wt-b2-evict',
      agentSessionAgent: 'claude',
      label: 'Remote B2 Evict',
      executionHostId: 'runtime:peer-b2-evict'
    })
    if (!isStructuredTab(rawTab)) {
      throw new Error('fixture is not a chat tab')
    }
    const tab: StructuredTab = rawTab
    const paneKey = chatPaneKey(tab.entityId)
    useAppStore.setState({ unifiedTabsByWorktree: { [tab.worktreeId]: [tab] } })
    useAppStore.getState().transactAgentStatuses((tx) => tx.getState().removeAgentStatus(paneKey))

    const projectFromFeed = () => {
      const current = feed.getSnapshot().get(tab.entityId) ?? null
      useAppStore
        .getState()
        .transactAgentStatuses((tx) =>
          projectStatus(tx, tab, current, feed.getSessionObservation(tab.entityId), null, hostKey)
        )
      return useAppStore.getState().agentStatusByPaneKey.get(paneKey)
    }

    const firstLocalNow = Date.now()
    const skewedFailureAt = firstLocalNow - AGENT_STATUS_STALE_AFTER_MS - 60_000
    const failedSummary = remoteSummary(tab.entityId, skewedFailureAt, {
      workspaceId: tab.worktreeId,
      status: 'idle',
      turnOutcome: 'failure',
      hostExecutionOwned: undefined,
      statusStartedAt: skewedFailureAt
    })

    const treeUnread = (turnVerdictAt: number) => {
      const state = useAppStore.getState()
      const chat = {
        chatId: tab.entityId,
        closed: false,
        tab: true,
        unread: true,
        turnVerdict: 'failure' as const,
        turnVerdictAt
      }
      return resolveBotChatClientUnread(
        chat,
        new Map([[paneKey, state.acknowledgedAgentsByPaneKey[paneKey] ?? 0]]),
        {
          hostId: 'runtime:peer-b2-evict',
          liveReceiptAt: matchingLiveBotChatFaultReceiptAt(
            state.agentStatusByPaneKey,
            chat,
            hostKey
          )
        }
      )
    }

    // 1. Oversized snapshot (>2048 entries): first failed entry must retain its receipt before projection.
    const oversizedSessions: AgentSessionStatusSummary[] = [failedSummary]
    for (let i = 0; i < 2_200; i += 1) {
      oversizedSessions.push(
        remoteSummary(`sess-bulk-${i}`, firstLocalNow + i, {
          status: 'idle',
          turnOutcome: 'success',
          hostExecutionOwned: undefined
        })
      )
    }
    streams.get(hostKey)!.onEvent({ type: 'snapshot', sessions: oversizedSessions })
    // Advance clock before projecting to verify projection reads feed receipt rather than renewing via `?? now`.
    vi.setSystemTime(firstLocalNow + 5_000)
    expect(
      readStructuredAgentSessionEvidenceReceivedAt(hostKey, tab.entityId, skewedFailureAt)
    ).toBe(firstLocalNow)
    const fromOversized = projectFromFeed()
    expect(fromOversized?.mirroredEvidenceReceivedAt).toBe(firstLocalNow)

    useAppStore.getState().acknowledgeAgents([paneKey])
    vi.setSystemTime(firstLocalNow + 10_000)
    const disconnected = streams.get(hostKey)!
    disconnected.onClose()
    expect(feed.getSessionObservation(tab.entityId)).toBe('unverifiable')
    await vi.advanceTimersByTimeAsync(300)
    const reconnected = streams.get(hostKey)!
    reconnected.onEvent({ type: 'snapshot', sessions: oversizedSessions })
    expect(feed.getSessionObservation(tab.entityId)).toBe('live')
    expect(projectFromFeed()?.mirroredEvidenceReceivedAt).toBe(firstLocalNow)
    expect(treeUnread(skewedFailureAt)).toBe(false)

    // 2. After removed + 2048+ normal healthy sessions passing through feed, replaying same failure at T0+31m stays stale.
    streams.get(hostKey)!.onEvent({ type: 'removed', sessionIds: [tab.entityId] })
    expect(projectFromFeed()).toBeUndefined()

    const normalIds: string[] = []
    for (let i = 0; i < 2_200; i += 1) {
      const id = `sess-normal-${i}`
      normalIds.push(id)
      streams.get(hostKey)!.onEvent({
        type: 'status',
        session: remoteSummary(id, firstLocalNow + 10_000 + i, {
          status: 'idle',
          turnOutcome: 'success',
          hostExecutionOwned: undefined
        })
      })
    }
    streams.get(hostKey)!.onEvent({ type: 'removed', sessionIds: normalIds })

    const expiredNow = firstLocalNow + AGENT_STATUS_STALE_AFTER_MS + 60_000
    vi.setSystemTime(expiredNow)
    streams.get(hostKey)!.onEvent({ type: 'snapshot', sessions: [failedSummary] })
    const replayed = projectFromFeed()
    expect(replayed?.mirroredEvidenceReceivedAt).toBe(firstLocalNow)
    expect(replayed && isAgentStatusFresh(replayed, expiredNow)).toBe(false)
    expect(
      useAppStore.getState().agentStatusByPaneKey.projection.summary(tab.worktreeId).hasFailed
    ).toBe(false)

    useAppStore.getState().acknowledgeAgents([paneKey])
    const newerFailureAt = skewedFailureAt + 60_000
    vi.setSystemTime(expiredNow + 60_000)
    reconnected.onEvent({
      type: 'status',
      session: { ...failedSummary, updatedAt: newerFailureAt, statusStartedAt: newerFailureAt }
    })
    expect(projectFromFeed()?.mirroredEvidenceReceivedAt).toBe(expiredNow + 60_000)
    expect(treeUnread(newerFailureAt)).toBe(true)

    useAppStore.getState().transactAgentStatuses((tx) => tx.getState().removeAgentStatus(paneKey))

    release()
  })

  it('tracks validated manualNamingOutcomes on snapshot, wakes session subscribers, and clears on removed/disconnect', async () => {
    const target = { kind: 'local' as const }
    const hostKey = structuredAgentSessionStatusFeedKey(target)
    const feed = getStructuredAgentSessionStatusFeed(target)
    const release = feed.activate()
    await vi.waitFor(() => expect(streams.has(hostKey)).toBe(true))

    const woke = vi.fn()
    const unsub = feed.subscribeSession('sess-manual', woke)

    streams.get(hostKey)!.onEvent({
      type: 'snapshot',
      sessions: [],
      namingActiveSessionIds: [],
      manualNamingOutcomes: {
        'sess-manual': {
          seq: 1,
          kind: 'skipped',
          reason: 'admission-denied:file-gateway-configured',
          at: 100
        },
        'sess-unsafe': {
          seq: 1,
          kind: 'skipped',
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: simulating malformed untrusted wire payload
          reason: 'https://secret-gateway.invalid/token' as never,
          at: 100
        }
      }
    })

    expect(woke).toHaveBeenCalledTimes(1)
    expect(feed.getManualNamingOutcome('sess-manual')).toEqual({
      seq: 1,
      kind: 'skipped',
      reason: 'admission-denied:file-gateway-configured',
      at: 100
    })
    expect(feed.getManualNamingOutcome('sess-unsafe')).toBeNull()

    streams.get(hostKey)!.onEvent({ type: 'removed', sessionIds: ['sess-manual'] })
    expect(feed.getManualNamingOutcome('sess-manual')).toBeNull()

    streams.get(hostKey)!.onEvent({
      type: 'snapshot',
      sessions: [],
      namingActiveSessionIds: [],
      manualNamingOutcomes: {
        'sess-manual': { seq: 2, kind: 'unchanged', reason: 'same-title', at: 200 }
      }
    })
    expect(feed.getManualNamingOutcome('sess-manual')?.seq).toBe(2)

    streams.get(hostKey)!.onClose()
    expect(feed.getManualNamingOutcome('sess-manual')).toBeNull()

    unsub()
    release()
  })

  it('distinguishes new hosts announcing empty manualNamingOutcomes from legacy hosts so mid-flight user renames and provider updates never trigger early legacy settlement', async () => {
    resetChatTitleRegenerateInFlightForTests()
    regenerateRpcMock.mockResolvedValue({ accepted: true })

    // 1. New host announces support with empty `{}` manualNamingOutcomes on naming snapshot.
    const newHost = { kind: 'local' as const }
    const newHostKey = structuredAgentSessionStatusFeedKey(newHost)
    const newFeed = getStructuredAgentSessionStatusFeed(newHost)
    expect(newFeed.supportsManualNamingOutcomes()).toBeNull()

    const releaseNew = newFeed.activate()
    await vi.waitFor(() => expect(streams.has(newHostKey)).toBe(true))

    streams.get(newHostKey)!.onEvent({
      type: 'snapshot',
      sessions: [],
      namingActiveSessionIds: [],
      conversationNames: [{ sessionId: 'sess-new', conversationName: 'Initial Title' }],
      manualNamingOutcomes: {}
    })
    expect(newFeed.supportsManualNamingOutcomes()).toBe(true)

    // Subsequent status-only snapshot without namingActiveSessionIds must keep capability true.
    streams.get(newHostKey)!.onEvent({ type: 'snapshot', sessions: [] })
    expect(newFeed.supportsManualNamingOutcomes()).toBe(true)

    const terminalEvents: ManualRegenerationTerminalEvent[] = []
    expect(
      await requestChatTitleRegeneration(newHost, 'sess-new', {
        onTerminal: (event) => terminalEvents.push(event)
      })
    ).toBe(true)

    // Generation becomes active, then user manually renames -> active drops to idle with user lock before outcome arrives.
    streams.get(newHostKey)!.onEvent({
      type: 'snapshot',
      sessions: [],
      namingActiveSessionIds: ['sess-new'],
      manualNamingOutcomes: {}
    })
    streams.get(newHostKey)!.onEvent({
      type: 'snapshot',
      sessions: [],
      namingActiveSessionIds: [],
      conversationNames: [
        {
          sessionId: 'sess-new',
          conversationName: 'My Locked Name',
          conversationNameSource: 'user'
        }
      ],
      manualNamingOutcomes: {}
    })
    // Also a concurrent provider title push must NOT falsely settle as legacy-updated.
    streams.get(newHostKey)!.onEvent({
      type: 'snapshot',
      sessions: [],
      namingActiveSessionIds: [],
      conversationNames: [{ sessionId: 'sess-new', conversationName: 'Provider Push Title' }],
      manualNamingOutcomes: {}
    })
    expect(terminalEvents).toEqual([])

    // Structured protected outcome arrives later and settles the waiting tracker cleanly.
    streams.get(newHostKey)!.onEvent({
      type: 'snapshot',
      sessions: [],
      namingActiveSessionIds: [],
      manualNamingOutcomes: {
        'sess-new': { seq: 1, kind: 'skipped', reason: 'protected', at: 900 }
      }
    })
    expect(terminalEvents).toEqual([
      {
        kind: 'host-outcome',
        outcome: { seq: 1, kind: 'skipped', reason: 'protected', at: 900 }
      }
    ])

    // Disconnect clears support state so reconnect re-detects host protocol.
    streams.get(newHostKey)!.onClose()
    expect(newFeed.supportsManualNamingOutcomes()).toBeNull()
    releaseNew()

    // 2. Opposite case: real legacy remote host omits manualNamingOutcomes on naming snapshot -> legacy fallback remains active.
    const legacyHost = { kind: 'environment' as const, environmentId: 'env-legacy-b4' }
    const legacyHostKey = structuredAgentSessionStatusFeedKey(legacyHost)
    const legacyFeed = getStructuredAgentSessionStatusFeed(legacyHost)
    const releaseLegacy = legacyFeed.activate()
    await vi.waitFor(() => expect(streams.has(legacyHostKey)).toBe(true))

    streams.get(legacyHostKey)!.onEvent({
      type: 'snapshot',
      sessions: [],
      namingActiveSessionIds: [],
      conversationNames: [{ sessionId: 'sess-old', conversationName: 'Old Title' }]
    })
    expect(legacyFeed.supportsManualNamingOutcomes()).toBe(false)

    const legacyEvents: ManualRegenerationTerminalEvent[] = []
    expect(
      await requestChatTitleRegeneration(legacyHost, 'sess-old', {
        onTerminal: (event) => legacyEvents.push(event)
      })
    ).toBe(true)

    streams.get(legacyHostKey)!.onEvent({
      type: 'snapshot',
      sessions: [],
      namingActiveSessionIds: ['sess-old']
    })
    streams.get(legacyHostKey)!.onEvent({
      type: 'snapshot',
      sessions: [],
      namingActiveSessionIds: []
    })
    expect(legacyEvents).toEqual([{ kind: 'legacy-completed' }])

    releaseLegacy()
    resetChatTitleRegenerateInFlightForTests()
  })
})
