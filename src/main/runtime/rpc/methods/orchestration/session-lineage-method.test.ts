import { existsSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { getAppEnvironment } from '../../../../../shared/app-lifecycle/app-environment'
import { botItemsStoreFile } from '../../../../bots/bot-items-input'
import { inProcessBotsDbWorkerClient } from '../../../../bots/bot-work-worker.test-fixture'
import { closeBotsDbStores } from '../../../../bots/db-worker/bots-db-worker-entry'
import { OrcaRuntimeService } from '../../../orca-runtime'
import { orchestrationDbFile } from '../../../orchestration/db/orchestration-db-file'
import { SESSION_LINEAGE_METHOD } from './session-lineage-method'
import { OrchestrationDb } from '../../../orchestration/db/orchestration-db'
import { readSessionLineage } from '../../../../chat-margins/session-lineage-tree'
import { SessionLineageParamsSchema } from '../../../../../shared/chat-margins/session-lineage-params'
import { agentSessionConversationView } from '../../../../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import type { AgentSessionRecord } from '../../../../../shared/agent-session/lifecycle/agent-session-record'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '../../../../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'

const root = 'session-root'
const first = 'session-worker-1'
const middle = 'session-worker-2'
const leaf = 'session-worker-3'
const databases: OrchestrationDb[] = []

afterEach(() => {
  for (const db of databases.splice(0)) {
    db.close()
  }
})

function graph(existing?: OrchestrationDb) {
  const db = existing ?? new OrchestrationDb(':memory:')
  if (!existing) {
    databases.push(db)
  }
  db.db
    .prepare(
      "INSERT INTO tasks(id, task_title, spec) VALUES ('task', 'Investigate startup', 'Details')"
    )
    .run()
  const insert = db.db.prepare(`INSERT INTO dispatch_contexts
    (id, task_id, assignee_orca_session_id, creator_orca_session_id, creator_dispatch_id, origin_ref, status, created_at)
    VALUES (?, 'task', ?, ?, ?, ?, ?, '2026-01-01 00:00:00')`)
  return {
    db,
    worker: (
      id: string,
      assignee: string | null,
      creator: string | null,
      options: {
        creatorDispatch?: string
        origin?: string
        status?: string
      } = {}
    ) =>
      insert.run(
        id,
        assignee,
        creator,
        options.creatorDispatch ?? null,
        options.origin ?? null,
        options.status ?? 'dispatched'
      )
  }
}

it('reads persisted lineage on a cold runtime without creating a bot items database', async () => {
  const directory = getAppEnvironment().getPath('userData')
  const db = new OrchestrationDb(orchestrationDbFile(directory))
  try {
    const { worker } = graph(db)
    worker('first', first, root, { origin: 'bot-item:42' })
  } finally {
    db.close()
  }

  class TestRuntime extends OrcaRuntimeService {
    protected override createBotsDbWorkerClient() {
      return inProcessBotsDbWorkerClient()
    }
  }

  const runtime = new TestRuntime()
  vi.spyOn(runtime, 'openAgentSessionRecordStore').mockRejectedValue(new Error('No chat records'))
  const crew = runtime.getCrewReadModelHost()
  const read = () => SESSION_LINEAGE_METHOD.handler({ sessionId: first }, { runtime })
  try {
    expect(crew.getOrchestrationDb()).toBeNull()
    const cold = await read()
    expect(cold).toMatchObject({ rootId: root, currentNodeId: first, truncated: false })
    expect(cold.nodes.map(({ id, parentId }) => [id, parentId])).toEqual([
      [root, null],
      ['item:["session-root","42"]', root],
      [first, 'item:["session-root","42"]']
    ])
    expect(await read()).toEqual(cold)
    expect(existsSync(botItemsStoreFile(directory))).toBe(false)
  } finally {
    runtime.botItems.dispose()
    closeBotsDbStores()
    runtime.stopOrchestrationFederationRelay()
    runtime.stopRestoredMailRedrive()
    crew.getOrchestrationDb()?.close()
  }
})

it('resolves upward ancestors and multi-hop workers without flattening', () => {
  const { db, worker } = graph()
  worker('first', first, root, { origin: 'bot-item:item-42' })
  worker('middle', middle, null, { creatorDispatch: 'first' })
  worker('leaf', leaf, middle)
  for (let index = 0; index < 4; index++) {
    worker(`history-${index}`, null, root, { origin: 'bot-item:item-42', status: 'completed' })
  }
  db.db
    .prepare(`INSERT INTO remote_dispatches
    (dispatch_id, conversation_id, run_id, environment_id, task_id, creator_orca_session_id)
    VALUES ('remote', 'conversation', 'run', 'paired-host', 'task', ?)`)
    .run(leaf)
  const result = readSessionLineage({ sessionId: leaf }, db, null)
  const item = 'item:["session-root","item-42"]'
  expect(result.rootId).toBe(root)
  expect(result.currentNodeId).toBe(leaf)
  expect(result.truncated).toBe(false)
  expect(result.nodes.map(({ id, parentId, kind }) => [id, parentId, kind])).toEqual([
    [root, null, 'root'],
    [item, root, 'item'],
    ['dispatch:history-0', item, 'worker'],
    ['dispatch:history-1', item, 'worker'],
    ['dispatch:history-2', item, 'worker'],
    ['dispatch:history-3', item, 'worker'],
    [first, item, 'worker'],
    [middle, first, 'worker'],
    [leaf, middle, 'worker'],
    ['remote:remote', leaf, 'remote']
  ])
  expect(result.nodes.slice(2, 6).map(({ status }) => status)).toEqual([
    'done',
    'done',
    'done',
    'done'
  ])
  expect(result.nodes.at(-1)?.environmentId).toBe('paired-host')
})

it('handles cyclic references and enforces maxNodes cap safely', () => {
  const { db, worker } = graph()
  worker('a', first, middle)
  worker('b', middle, first)
  worker('self', null, null, { creatorDispatch: 'self' })
  for (let index = 0; index < 8; index++) {
    worker(`extra-${index}`, null, first)
  }
  const result = readSessionLineage({ sessionId: first, maxNodes: 4 }, db, null)
  expect(result.truncated).toBe(true)
  expect(result.nodes.map(({ id, parentId }) => [id, parentId])).toEqual([
    [middle, null],
    [first, middle],
    ['dispatch:extra-0', first],
    ['dispatch:extra-1', first]
  ])
  expect(
    readSessionLineage({ sessionId: first, maxNodes: -2 }, db, null).nodes.map(({ id }) => id)
  ).toEqual([first])
  expect(SessionLineageParamsSchema.safeParse({ sessionId: '../foreign' }).success).toBe(false)
})

it('keeps the requested session and its nearest ancestor when reaching the depth limit', () => {
  const { db, worker } = graph()
  worker('first', first, root)
  worker('middle', middle, first)
  worker('leaf', leaf, middle)
  const result = readSessionLineage({ sessionId: leaf, maxDepth: 1 }, db, null)
  expect(result).toMatchObject({ rootId: middle, currentNodeId: leaf, truncated: true })
  expect(result.nodes.map(({ id, parentId }) => [id, parentId])).toEqual([
    [middle, null],
    [leaf, middle]
  ])
})

it('links forks and committed clears in both directions', () => {
  const fork = 'forked-session'
  const cleared = 'cleared-session'
  const record = (sessionId: string, fields: Partial<AgentSessionRecord> = {}) =>
    agentSessionConversationView({
      ...agentSessionRecordFixture(agentSessionLeaseFixture({ sessionId })),
      ...fields
    })
  const entries = [
    record(root),
    record(fork, {
      forkedFrom: { sessionId: root, itemId: 'message-1', childBoundary: { kind: 'start' } },
      conversationCommand: {
        command: 'clear',
        state: 'completed',
        replacementSessionId: cleared,
        operationId: 'clear-operation',
        callerKey: 'caller',
        phase: 'committed'
      }
    }),
    record(cleared)
  ]
  const records = {
    listRecords: () => entries,
    getRecord: (id: string) => entries.find((entry) => entry.sessionId === id) ?? null,
    listClearedFrom: (id: string) => (id === cleared ? [fork] : [])
  }
  for (const sessionId of [root, fork, cleared]) {
    const result = readSessionLineage({ sessionId }, null, records)
    expect(result.truncated).toBe(false)
    expect(result.clearedFromSessionId).toBe(sessionId === cleared ? fork : null)
    expect(
      result.nodes.map(({ id, parentId, kind, isCurrent }) => [id, parentId, kind, isCurrent])
    ).toEqual([
      [root, null, 'root', sessionId === root],
      [fork, root, 'fork', sessionId === fork],
      [cleared, fork, 'cleared', sessionId === cleared]
    ])
  }
})
