import { describe, expect, it } from 'vitest'
import { agentSessionConversationView } from '../../../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '../../../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import type { AgentSessionLastTurn } from '../../../../shared/agent-session/lifecycle/records/agent-session-last-turn'
import { savedStructuredAgentSessionStatus } from './structured-agent-session-saved-status'

function conversationWithLastTurn(lastTurn: AgentSessionLastTurn | undefined) {
  const base = agentSessionRecordFixture(agentSessionLeaseFixture({ sessionId: 'sess-saved-1' }))
  return agentSessionConversationView({
    ...base,
    ...(lastTurn ? { lastTurn } : {})
  })
}

describe('savedStructuredAgentSessionStatus cold-start recovery semantics', () => {
  it('never fabricates user cancellation for an open saved turn without explicit Stop proof', () => {
    const summary = savedStructuredAgentSessionStatus(
      conversationWithLastTurn({ state: 'open', at: 2_000, prompt: 'run migration' })
    )
    expect(summary.status).toBe('idle')
    expect(summary.turnOutcome).toBe('unconfirmed')
    expect(summary.turnOutcome).not.toBe('cancellation')
    expect(summary.statusStartedAt).toBe(2_000)
  })

  it('never fabricates user cancellation when only a recovery marker exists without a saved turn', () => {
    const summary = savedStructuredAgentSessionStatus(conversationWithLastTurn(undefined), 3_000)
    expect(summary.status).toBe('idle')
    expect(summary.turnOutcome).toBe('unconfirmed')
    expect(summary.turnOutcome).not.toBe('cancellation')
    expect(summary.statusStartedAt).toBe(3_000)
  })

  it('preserves explicit settled cancellation, failure, and success outcomes', () => {
    const cancelled = savedStructuredAgentSessionStatus(
      conversationWithLastTurn({ state: 'settled', outcome: 'cancellation', at: 4_000 })
    )
    expect(cancelled.turnOutcome).toBe('cancellation')

    const failed = savedStructuredAgentSessionStatus(
      conversationWithLastTurn({ state: 'settled', outcome: 'failure', at: 4_500 })
    )
    expect(failed.turnOutcome).toBe('failure')

    const succeeded = savedStructuredAgentSessionStatus(
      conversationWithLastTurn({ state: 'settled', outcome: 'success', at: 5_000 })
    )
    expect(succeeded.turnOutcome).toBe('success')
  })

  it('keeps an untouched session with no turn and no marker as null status with no outcome', () => {
    const empty = savedStructuredAgentSessionStatus(conversationWithLastTurn(undefined))
    expect(empty.status).toBeNull()
    expect(empty.turnOutcome).toBeUndefined()
  })
})
