import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AgentSessionStatusEvent,
  AgentSessionStatusSummary
} from '../../../../../shared/agent-session/agent-session-wire'
import {
  getStructuredAgentSessionStatusFeed,
  readStructuredAgentSessionEvidenceReceivedAt,
  resetStructuredAgentSessionStatusFeedsForTests,
  structuredAgentSessionStatusFeedKey
} from './structured-agent-session-status-feed'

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
})
