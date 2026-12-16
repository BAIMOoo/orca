import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentSessionStatusEvent } from '../../../../../../shared/agent-session/agent-session-wire'
import { STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY } from '../../../../../../shared/agent-session/capabilities/agent-session-runtime-capabilities'
import { agentSessionConversationView } from '../../../../../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import { agentSessionRecordFixture } from '../../../../../native-chat/testing/agent-session-record-test-fixture'
import { OWNER_ACTS_FOR, type BotRequestAsker } from '../../../../../../shared/bots/bot-acts-for'
import { folderWorkspaceKey } from '../../../../../../shared/workspace/identity/workspace-scope'
import { makeTestBot } from '../../../../../bots/bot.test-fixture'
import { createStructuredAgentSessionLogger } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-logger'
import type { StructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { setStructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { StructuredAgentSessionStatusFeed } from '../../../../../native-chat/agent-session-wire/observations/structured-agent-session-status-feed'
import { createManualConversationNameOutcomeStore } from '../../../../../native-chat/conversation-naming/structured-chat-manual-naming-diagnostics'
import { OrchestrationDb } from '../../../../orchestration/db/orchestration-db'
import { OrcaRuntimeService } from '../../../../orca-runtime'
import type { BotShareCallerScope } from '../../../callers/rpc-caller-scope'
import { RpcDispatcher } from '../../../dispatcher'
import { STRUCTURED_AGENT_SESSION_STATUS_METHODS } from './structured-agent-session-status-stream'

const SHARED_BOT = { id: 'bot-shared', folderWorkspaceId: 'home-shared' }
const SCOPE: BotShareCallerScope = {
  kind: 'bot-share',
  botId: SHARED_BOT.id,
  accountId: 'acct-alice'
}
const ALICE: BotRequestAsker = {
  kind: 'person',
  source: 'orca',
  userId: 'acct-alice',
  workspaceId: null,
  role: 'member'
}
const SHARED_SESSION = '00000000-0000-4000-8000-000000000001'
const PRIVATE_SESSION = '00000000-0000-4000-8000-000000000002'
const PI_SESSION = '00000000-0000-4000-8000-000000000003'

let directory: string | undefined
let db: OrchestrationDb | undefined

afterEach(() => {
  setStructuredAgentSessionHost(null)
  db?.close()
  db = undefined
  if (directory) {
    rmSync(directory, { recursive: true, force: true })
    directory = undefined
  }
  vi.restoreAllMocks()
})

function setupStatusStreamRig() {
  directory = mkdtempSync(join(tmpdir(), 'orca-status-stream-b1-'))
  db = new OrchestrationDb(join(directory, 'orchestration.db'))
  const runtime = new OrcaRuntimeService()
  vi.spyOn(runtime, 'getOrchestrationDb').mockReturnValue(db)
  vi.spyOn(runtime, 'ensureStructuredAgentSessionHost').mockRejectedValue(new Error('installed'))
  vi.spyOn(runtime, 'restoreStructuredAgentSessionTabs').mockResolvedValue(undefined)
  const bot = makeTestBot({
    ...SHARED_BOT,
    chatSessionId: PRIVATE_SESSION,
    shares: [
      {
        kind: 'account',
        shareId: 'share-alice',
        accountId: SCOPE.accountId,
        name: 'Alice',
        email: 'alice@example.com',
        addedAt: 1,
        acceptedAt: 2
      }
    ]
  })
  vi.spyOn(runtime.bots, 'list').mockReturnValue([bot])

  const sharedWorkspace = folderWorkspaceKey(SHARED_BOT.folderWorkspaceId)
  const records = new Map([
    [
      SHARED_SESSION,
      agentSessionConversationView(
        agentSessionRecordFixture({
          sessionId: SHARED_SESSION,
          provider: 'antigravity',
          conversationName: 'Alice shared topic',
          location: {
            workspaceKind: 'folder',
            workspaceId: sharedWorkspace,
            executionHostId: 'local',
            wslDistro: null
          }
        })
      )
    ],
    [
      PRIVATE_SESSION,
      agentSessionConversationView(
        agentSessionRecordFixture({
          sessionId: PRIVATE_SESSION,
          provider: 'antigravity',
          conversationName: 'Owner private topic',
          location: {
            workspaceKind: 'folder',
            workspaceId: 'folder:owner-private',
            executionHostId: 'local',
            wslDistro: null
          }
        })
      )
    ],
    [
      PI_SESSION,
      agentSessionConversationView(
        agentSessionRecordFixture({
          sessionId: PI_SESSION,
          provider: 'pi',
          conversationName: 'Pi session',
          location: {
            workspaceKind: 'folder',
            workspaceId: sharedWorkspace,
            executionHostId: 'local',
            wslDistro: null
          }
        })
      )
    ]
  ])

  db.recordBotConversationActsFor(SHARED_SESSION, { actsFor: [ALICE] })
  db.recordBotConversationActsFor(PRIVATE_SESSION, { actsFor: [...OWNER_ACTS_FOR] })
  db.recordBotConversationActsFor(PI_SESSION, { actsFor: [ALICE] })

  const outcomes = createManualConversationNameOutcomeStore()
  const feed = new StructuredAgentSessionStatusFeed({
    sessions: new Map(),
    getConversation: (id) => records.get(id) ?? null,
    listConversations: () => [...records.values()],
    now: () => 50_000,
    logger: createStructuredAgentSessionLogger(),
    namingActiveSessionIds: () => [],
    manualNamingOutcome: (id) => outcomes.get(id),
    listManualNamingOutcomes: () => outcomes.list(),
    forgetManualNamingOutcome: (id) => outcomes.delete(id)
  })

  setStructuredAgentSessionHost(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: subscribeStatus reads store.getConversation and host.subscribeStatus only.
    {
      deps: {
        store: {
          getConversation: (id: string) => records.get(id) ?? null,
          listConversations: () => [...records.values()]
        }
      },
      subscribeStatus: (subscriber: Parameters<StructuredAgentSessionStatusFeed['subscribe']>[0]) =>
        feed.subscribe(subscriber)
    } as unknown as StructuredAgentSessionHost
  )

  const dispatcher = new RpcDispatcher({
    runtime,
    methods: STRUCTURED_AGENT_SESSION_STATUS_METHODS
  })
  return { dispatcher, feed, outcomes }
}

describe('agentSession.subscribeStatus manualNamingOutcomes scope filtering', () => {
  it('filters out-of-scope private session manualNamingOutcomes from teammate snapshots and incremental updates while keeping own outcomes and capability marker', async () => {
    const { dispatcher, feed, outcomes } = setupStatusStreamRig()
    outcomes.record(PRIVATE_SESSION, {
      kind: 'skipped',
      reason: 'admission-denied:credentials-locked',
      at: 11_111
    })
    outcomes.record(SHARED_SESSION, {
      kind: 'updated',
      at: 22_222
    })

    const teammateEvents: AgentSessionStatusEvent[] = []
    const controller = new AbortController()
    await dispatcher.dispatchStreamingObjects(
      { id: 'req-mate', authToken: '', method: 'agentSession.subscribeStatus', params: undefined },
      (response) => {
        if (response.ok && response.streaming) {
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: subscribeStatus emits AgentSessionStatusEvent frames.
          teammateEvents.push(response.result as AgentSessionStatusEvent)
        }
      },
      {
        callerScope: SCOPE,
        pairedDeviceId: 'mate-device',
        clientKind: 'runtime',
        clientCapabilities: [STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY],
        connectionId: 'conn-mate',
        signal: controller.signal
      }
    )

    // Initial snapshot must carry capability marker and teammate's own outcome, never owner's private session.
    const initialNaming = teammateEvents.find(
      (event) => event.type === 'snapshot' && event.manualNamingOutcomes !== undefined
    )
    expect(initialNaming).toBeDefined()
    expect(initialNaming?.type === 'snapshot' ? initialNaming.manualNamingOutcomes : null).toEqual({
      [SHARED_SESSION]: { seq: 2, kind: 'updated', at: 22_222 }
    })

    // Incremental manual regeneration on owner's private session must never leak sessionId, timestamp, or reason.
    teammateEvents.length = 0
    outcomes.record(PRIVATE_SESSION, {
      kind: 'skipped',
      reason: 'admission-denied:file-gateway-configured',
      at: 33_333
    })
    feed.publishConversationName(PRIVATE_SESSION)

    const serializedIncremental = JSON.stringify(teammateEvents)
    expect(serializedIncremental).not.toContain(PRIVATE_SESSION)
    expect(serializedIncremental).not.toContain('33333')
    expect(serializedIncremental).not.toContain('file-gateway-configured')
    const incrementalNaming = teammateEvents.find(
      (event) => event.type === 'snapshot' && event.manualNamingOutcomes !== undefined
    )
    expect(
      incrementalNaming?.type === 'snapshot' ? incrementalNaming.manualNamingOutcomes : null
    ).toEqual({})

    controller.abort()
  })

  it('filters manualNamingOutcomes by agent read capability for mobile clients while delivering full outcomes to authorized local subscribers', async () => {
    const { dispatcher, feed, outcomes } = setupStatusStreamRig()
    outcomes.record(PI_SESSION, {
      kind: 'skipped',
      reason: 'admission-denied:credentials-locked',
      at: 44_444
    })
    outcomes.record(SHARED_SESSION, {
      kind: 'unchanged',
      reason: 'same-title',
      at: 55_555
    })

    const mobileEvents: AgentSessionStatusEvent[] = []
    const mobileAbort = new AbortController()
    await dispatcher.dispatchStreamingObjects(
      {
        id: 'req-mobile',
        authToken: '',
        method: 'agentSession.subscribeStatus',
        params: undefined
      },
      (response) => {
        if (response.ok && response.streaming) {
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: subscribeStatus emits AgentSessionStatusEvent frames.
          mobileEvents.push(response.result as AgentSessionStatusEvent)
        }
      },
      {
        clientKind: 'mobile',
        clientCapabilities: [STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY],
        connectionId: 'conn-mobile',
        signal: mobileAbort.signal
      }
    )

    const mobileInitial = mobileEvents.find(
      (event) => event.type === 'snapshot' && event.manualNamingOutcomes !== undefined
    )
    expect(mobileInitial?.type === 'snapshot' ? mobileInitial.manualNamingOutcomes : null).toEqual({
      [SHARED_SESSION]: { seq: 2, kind: 'unchanged', reason: 'same-title', at: 55_555 }
    })

    mobileEvents.length = 0
    outcomes.record(PI_SESSION, {
      kind: 'failed',
      reason: 'timeout',
      at: 66_666
    })
    feed.publishConversationName(PI_SESSION)
    expect(JSON.stringify(mobileEvents)).not.toContain(PI_SESSION)
    expect(JSON.stringify(mobileEvents)).not.toContain('66666')
    mobileAbort.abort()

    // Opposite case: authorized local subscriber sees all sessions' manualNamingOutcomes normally.
    const ownerEvents: AgentSessionStatusEvent[] = []
    const ownerAbort = new AbortController()
    await dispatcher.dispatchStreamingObjects(
      { id: 'req-owner', authToken: '', method: 'agentSession.subscribeStatus', params: undefined },
      (response) => {
        if (response.ok && response.streaming) {
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: subscribeStatus emits AgentSessionStatusEvent frames.
          ownerEvents.push(response.result as AgentSessionStatusEvent)
        }
      },
      {
        connectionId: 'conn-owner',
        signal: ownerAbort.signal
      }
    )
    const ownerInitial = ownerEvents.find(
      (event) => event.type === 'snapshot' && event.manualNamingOutcomes !== undefined
    )
    expect(ownerInitial?.type === 'snapshot' ? ownerInitial.manualNamingOutcomes : null).toEqual({
      [SHARED_SESSION]: { seq: 2, kind: 'unchanged', reason: 'same-title', at: 55_555 },
      [PI_SESSION]: { seq: 3, kind: 'failed', reason: 'timeout', at: 66_666 }
    })
    ownerAbort.abort()
  })
})
