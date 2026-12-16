import { afterEach, describe, expect, it, vi } from 'vitest'
import { createStructuredChatNamingHandler } from '../structured-chat-naming'
import { agentSessionRecordFixture } from '../testing/agent-session-record-test-fixture'
import { createStructuredAgentSessionLogger } from '../agent-session-wire/host/structured-agent-session-logger'
import { StructuredAgentSessionStatusFeed } from '../agent-session-wire/observations/structured-agent-session-status-feed'
import { setActiveSink } from '../../observability/tracer'
import { compareAndSetAgentSessionRecordName } from '../../runtime/agent-session/records/agent-session-record-conversation-name'
import type { AgentSessionStatusEvent } from '../../../shared/agent-session/agent-session-wire'
import { agentSessionConversationView } from '../../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import type { AgentSessionRecord } from '../../../shared/agent-session/lifecycle/agent-session-record'
import {
  createManualConversationNameOutcomeStore,
  MANUAL_CONVERSATION_NAME_LOG_EVENT,
  MANUAL_CONVERSATION_NAME_LOG_SCOPE,
  resetManualConversationNameOutcomesForTests
} from './structured-chat-manual-naming-diagnostics'
import type { StructuredChatNamingDeps } from './structured-chat-naming-types'

const SESSION = '0f72e68a-49d8-4396-8bbe-96e6adf49ed8'
const WORKSPACE = 'folder:ed8a42a7-6af9-42f7-99f3-aa733c76da13'

afterEach(() => {
  setActiveSink(null)
  resetManualConversationNameOutcomesForTests()
})

function makeRig(overrides: Partial<StructuredChatNamingDeps> = {}, initialName?: string) {
  let record: AgentSessionRecord = agentSessionRecordFixture({
    sessionId: SESSION,
    provider: 'antigravity',
    ...(initialName !== undefined ? { conversationName: initialName } : {}),
    location: { workspaceId: WORKSPACE, executionHostId: 'local', wslDistro: null }
  })
  let clock = 10_000
  const outcomes = createManualConversationNameOutcomeStore()
  const traceRecords: unknown[] = []
  setActiveSink({
    push: (entry) => traceRecords.push(entry),
    flush: () => {},
    close: () => {}
  })
  const logger = createStructuredAgentSessionLogger({ now: () => clock })
  const feedEvents: AgentSessionStatusEvent[] = []
  let naming!: ReturnType<typeof createStructuredChatNamingHandler>
  const feed = new StructuredAgentSessionStatusFeed({
    sessions: new Map(),
    getConversation: (id) => (id === SESSION ? agentSessionConversationView(record) : null),
    listConversations: () => [agentSessionConversationView(record)],
    now: () => clock,
    logger,
    namingActiveSessionIds: () => naming.activeSessionIds(),
    namingFailure: (id) => naming.failure(id),
    manualNamingOutcome: (id) => outcomes.get(id),
    listManualNamingOutcomes: () => outcomes.list(),
    forgetManualNamingOutcome: (id) => outcomes.delete(id)
  })
  const store = {
    getRecord: (id: string) => (id === SESSION ? record : null),
    compareAndSetConversationName: (
      id: string,
      name: string | null,
      expected?: string | null,
      contextId?: string | null
    ) =>
      id !== SESSION
        ? Promise.resolve(null)
        : compareAndSetAgentSessionRecordName(
            async (apply) => {
              record = apply(record)
              return record
            },
            name,
            expected,
            contextId
          ),
    setUserConversationName: async (
      id: string,
      name: string,
      write: 'rename' | 'legacy-alias' | 'release'
    ) => {
      if (id !== SESSION) {
        throw new Error('missing')
      }
      if (write === 'release') {
        const { conversationName: _name, conversationNameSource: _src, ...rest } = record
        record = rest
        return { record, applied: true, changed: true }
      }
      record = { ...record, conversationName: name, conversationNameSource: 'user' }
      return { record, applied: true, changed: true }
    }
  }
  naming = createStructuredChatNamingHandler({
    getStore: () => store,
    getSettings: () => ({}),
    readFirstPrompt: async () => 'Plan the release',
    readJournalFirstPrompt: async () => 'Plan the release',
    workerTaskTitle: () => null,
    generate: async () => ({ name: 'Updated title' }),
    onNamed: (_ws, id) => feed.publishConversationName(id),
    logger,
    manualOutcomes: outcomes,
    now: () => ++clock,
    wait: async () => {},
    ...overrides
  })
  const unsubscribe = feed.subscribe({ id: 'sub-1', emit: (event) => feedEvents.push(event) })
  return {
    naming,
    feed,
    outcomes,
    traceRecords,
    feedEvents,
    getRecord: () => record,
    setRecord: (next: AgentSessionRecord) => {
      record = next
    },
    unsubscribe
  }
}

const manualTraceSpans = (traceRecords: readonly unknown[]) =>
  traceRecords.filter(
    (entry): entry is { name: string; attributes: Record<string, unknown> } =>
      typeof entry === 'object' &&
      entry !== null &&
      'name' in entry &&
      entry.name === `agentSession.${MANUAL_CONVERSATION_NAME_LOG_SCOPE}`
  )

describe('manual conversation naming outcomes, isolation, redaction, and status feed broadcast', () => {
  it('emits monotonic outcomes and sanitized trace spans for updated, unchanged, skipped, and failed manual runs without mutating record schema', async () => {
    let mode:
      | 'admits-denied'
      | 'same-title'
      | 'updated'
      | 'no-first-prompt'
      | 'empty'
      | 'timeout'
      | 'cas-superseded' = 'admits-denied'
    const rig = makeRig(
      {
        readJournalFirstPrompt: async () => (mode === 'no-first-prompt' ? '   ' : 'First message'),
        generate: async (_record, _prompt, _shouldExecute, observe) => {
          observe?.onRoute?.('native-acp')
          if (mode === 'admits-denied') {
            observe?.onSkip?.('admission-denied:file-gateway-configured')
            return null
          }
          if (mode === 'same-title') {
            return { name: '查看当前待办事项' }
          }
          if (mode === 'updated') {
            return { name: '新生成的对话标题' }
          }
          if (mode === 'empty') {
            observe?.onFailureReason?.('empty-or-sanitized')
            return { error: 'Empty', errorCode: 'antigravityFailed' }
          }
          if (mode === 'timeout') {
            observe?.onFailureReason?.('timeout')
            return { error: 'Timed out', errorCode: 'timedOut' }
          }
          if (mode === 'cas-superseded') {
            rig.setRecord({ ...rig.getRecord(), conversationName: 'Concurrent rename' })
            return { name: 'Stale generated title' }
          }
          return null
        }
      },
      '查看当前待办事项'
    )
    const originalKeys = Object.keys(rig.getRecord()).sort()
    const initialUpdatedAt = rig.getRecord().updatedAt

    // 1. S1: admission-denied:file-gateway-configured
    expect(rig.naming.regenerate(SESSION)).toBe(true)
    await vi.waitFor(() => expect(rig.outcomes.get(SESSION)?.seq).toBe(1))
    expect(rig.outcomes.get(SESSION)).toMatchObject({
      seq: 1,
      kind: 'skipped',
      reason: 'admission-denied:file-gateway-configured'
    })
    expect(rig.getRecord().conversationName).toBe('查看当前待办事项')

    // 2. S2: same-title -> unchanged (preserves updatedAt)
    mode = 'same-title'
    expect(rig.naming.regenerate(SESSION)).toBe(true)
    await vi.waitFor(() => expect(rig.outcomes.get(SESSION)?.seq).toBe(2))
    expect(rig.outcomes.get(SESSION)).toMatchObject({
      seq: 2,
      kind: 'unchanged',
      reason: 'same-title'
    })
    expect(rig.getRecord().updatedAt).toBe(initialUpdatedAt)

    // 3. no-first-prompt -> skipped
    mode = 'no-first-prompt'
    expect(rig.naming.regenerate(SESSION)).toBe(true)
    await vi.waitFor(() => expect(rig.outcomes.get(SESSION)?.seq).toBe(3))
    expect(rig.outcomes.get(SESSION)).toMatchObject({
      seq: 3,
      kind: 'skipped',
      reason: 'no-first-prompt'
    })

    // 4. empty-or-sanitized -> failed
    mode = 'empty'
    expect(rig.naming.regenerate(SESSION)).toBe(true)
    await vi.waitFor(() => expect(rig.outcomes.get(SESSION)?.seq).toBe(4))
    expect(rig.outcomes.get(SESSION)).toMatchObject({
      seq: 4,
      kind: 'failed',
      reason: 'empty-or-sanitized'
    })

    // 5. timeout -> failed
    mode = 'timeout'
    expect(rig.naming.regenerate(SESSION)).toBe(true)
    await vi.waitFor(() => expect(rig.outcomes.get(SESSION)?.seq).toBe(5))
    expect(rig.outcomes.get(SESSION)).toMatchObject({
      seq: 5,
      kind: 'failed',
      reason: 'timeout'
    })

    // 6. S2: updated -> writes new title, broadcasts outcome alongside name, zero new record keys
    mode = 'updated'
    expect(rig.naming.regenerate(SESSION)).toBe(true)
    await vi.waitFor(() => expect(rig.outcomes.get(SESSION)?.seq).toBe(6))
    expect(rig.outcomes.get(SESSION)).toMatchObject({ seq: 6, kind: 'updated' })
    expect(rig.outcomes.get(SESSION)?.reason).toBeUndefined()
    expect(rig.getRecord().conversationName).toBe('新生成的对话标题')
    expect(Object.keys(rig.getRecord()).sort()).toEqual(originalKeys)
    expect(rig.getRecord().conversationNameSource).toBeUndefined()

    // 7. cas-superseded -> skipped
    mode = 'cas-superseded'
    expect(rig.naming.regenerate(SESSION)).toBe(true)
    await vi.waitFor(() => expect(rig.outcomes.get(SESSION)?.seq).toBe(7))
    expect(rig.outcomes.get(SESSION)).toMatchObject({
      seq: 7,
      kind: 'skipped',
      reason: 'cas-superseded'
    })

    // Status feed received manualNamingOutcomes frames and late subscribers see latest outcome.
    const lateEvents: AgentSessionStatusEvent[] = []
    const unsubLate = rig.feed.subscribe({ id: 'sub-late', emit: (e) => lateEvents.push(e) })
    expect(lateEvents[0]).toMatchObject({
      type: 'snapshot',
      manualNamingOutcomes: {
        [SESSION]: { seq: 7, kind: 'skipped', reason: 'cas-superseded' }
      }
    })
    unsubLate()

    // Removing the deleted session clears its in-memory outcome.
    rig.feed.remove([{ sessionId: SESSION, agent: 'antigravity' }])
    expect(rig.outcomes.get(SESSION)).toBeUndefined()

    // Trace sink persisted sanitized accepted/started/completed records.
    const completed = manualTraceSpans(rig.traceRecords).filter(
      (span) => span.attributes.stage === 'completed'
    )
    expect(completed.map((span) => [span.attributes.outcome, span.attributes.reason])).toEqual([
      ['skipped', 'admission-denied:file-gateway-configured'],
      ['unchanged', 'same-title'],
      ['skipped', 'no-first-prompt'],
      ['failed', 'empty-or-sanitized'],
      ['failed', 'timeout'],
      ['updated', undefined],
      ['skipped', 'cas-superseded']
    ])
    rig.unsubscribe()
  })

  it('CTO-Scenario S3-auto-naming-isolation: background automatic naming and user-name release never emit manualNamingOutcome or manual diagnostic logs', async () => {
    for (const generation of [
      null,
      { name: 'Auto Generated Title' },
      { error: 'Auto failed', errorCode: 'timedOut' }
    ] as const) {
      const rig = makeRig({
        getSettings: () => ({
          sourceControlAi: {
            enabled: true,
            agentId: 'claude',
            selectedModelByAgent: {},
            selectedThinkingByModel: {},
            customAgentCommand: '',
            instructionsByOperation: {},
            actions: { conversationName: { commandInputTemplate: 'Name: {firstPrompt}' } }
          }
        }),
        generate: async () => generation
      })
      rig.naming(
        {
          sessionId: SESSION,
          workspaceId: WORKSPACE,
          agent: 'antigravity',
          status: 'working',
          latestPrompt: 'Background first prompt',
          updatedAt: 10_000
        },
        { replay: false, firstInputSubmissionKey: 'sub-auto-1' }
      )
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(rig.outcomes.get(SESSION)).toBeUndefined()
      expect(manualTraceSpans(rig.traceRecords)).toEqual([])
      expect(
        rig.feedEvents.some(
          (event) => event.type === 'snapshot' && event.manualNamingOutcomes !== undefined
        )
      ).toBe(false)
      rig.unsubscribe()
    }

    // setUserName(..., 'release') also stays isolated from manual regenerate outcomes.
    const releaseRig = makeRig(
      {
        generate: async () => ({ name: 'Released Title' })
      },
      'Manual Lock'
    )
    releaseRig.setRecord({ ...releaseRig.getRecord(), conversationNameSource: 'user' })
    await releaseRig.naming.setUserName(SESSION, 'Manual Lock', 'release')
    await vi.waitFor(() => expect(releaseRig.getRecord().conversationName).toBe('Released Title'))
    expect(releaseRig.outcomes.get(SESSION)).toBeUndefined()
    expect(manualTraceSpans(releaseRig.traceRecords)).toEqual([])
    releaseRig.unsubscribe()
  })

  it('never leaks prompts, titles, credentials, gateway URLs, or account paths into outcomes, status feed, or trace logs', async () => {
    const SENTINELS = [
      'SENTINEL_USER_PROMPT_SECRET_1234',
      'SENTINEL_CHINESE_TITLE_敏感标题',
      'https://secret-gateway.example.invalid/v1?token=TOPSECRET',
      'C:\\Users\\SecretPerson\\.gemini\\antigravity-cli',
      'oauth-bearer-token-987654321'
    ]
    const rig = makeRig(
      {
        readJournalFirstPrompt: async () =>
          `${SENTINELS[0]} ${SENTINELS[2]} ${SENTINELS[3]} ${SENTINELS[4]}`,
        generate: async (_record, _prompt, _shouldExecute, observe) => {
          observe?.onRoute?.('native-acp')
          observe?.onSkip?.('admission-denied:file-gateway-configured')
          return null
        }
      },
      SENTINELS[1]
    )
    expect(rig.naming.regenerate(SESSION)).toBe(true)
    await vi.waitFor(() => expect(rig.outcomes.get(SESSION)?.seq).toBe(1))

    const serializedOutcomes = JSON.stringify(rig.outcomes.get(SESSION))
    const serializedSpans = JSON.stringify(manualTraceSpans(rig.traceRecords))
    const serializedOutcomeFrames = JSON.stringify(
      rig.feedEvents
        .filter((event) => event.type === 'snapshot' && event.manualNamingOutcomes)
        .map((event) => (event.type === 'snapshot' ? event.manualNamingOutcomes : null))
    )
    for (const sentinel of SENTINELS) {
      expect(serializedOutcomes).not.toContain(sentinel)
      expect(serializedSpans).not.toContain(sentinel)
      expect(serializedOutcomeFrames).not.toContain(sentinel)
    }
    const completedSpan = manualTraceSpans(rig.traceRecords).find(
      (span) => span.attributes.stage === 'completed'
    )
    expect(completedSpan?.attributes).toEqual({
      level: 'info',
      message: MANUAL_CONVERSATION_NAME_LOG_EVENT,
      event: MANUAL_CONVERSATION_NAME_LOG_EVENT,
      sessionId: SESSION,
      route: 'native-acp',
      stage: 'completed',
      outcome: 'skipped',
      reason: 'admission-denied:file-gateway-configured'
    })
    rig.unsubscribe()
  })
})
