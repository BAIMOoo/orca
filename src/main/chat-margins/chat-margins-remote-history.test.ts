import { afterEach, expect, it, vi } from 'vitest'
import { HistoryParams } from '../../shared/rpc-contract/structured-agent-session/structured-agent-session-params'
import { callRuntimeEnvironment } from '../ipc/runtime-environments/requests/runtime-environment-transport-routing'
import { migrateJournalDomainSchema } from '../native-chat/agent-session-journal/database/journal-domain-migrations'
import { readJournalDomainHistoryPage } from '../native-chat/agent-session-journal/journal-domain-history-page'
import SyncDatabase from '../sqlite/sync-database'
import {
  readRemoteBriefTranscript,
  readRemoteChatClearBoundary
} from './chat-margins-remote-history'

vi.mock('../ipc/runtime-environments/requests/runtime-environment-transport-routing', () => ({
  callRuntimeEnvironment: vi.fn()
}))

const sessionId = 'paired-session'
const databases: SyncDatabase.Database[] = []

afterEach(() => {
  vi.resetAllMocks()
  for (const db of databases.splice(0)) {
    db.close()
  }
})

function serveHistory(last: number, clears: number[], rejectTail = false) {
  const db = new SyncDatabase(':memory:')
  databases.push(db)
  migrateJournalDomainSchema(db)
  db.prepare(
    "INSERT INTO journal_chat_state (session_id, workspace_id, epoch, last_sequence) VALUES (?, 'folder', 'saved', ?)"
  ).run(sessionId, last)
  const insert = db.prepare(`
    INSERT INTO journal_items
      (session_id, epoch, item_id, ordinal, revision, sequence, sequence_index, owner_fence,
       kind, message_role, context_clear, payload_json)
    VALUES (?, 'saved', ?, ?, 1, ?, 0, 1, ?, ?, ?, ?)
  `)
  for (let sequence = 1; sequence <= last; sequence++) {
    const itemId = `item-${sequence}`
    const clear = clears.includes(sequence)
    const role = [1, 21, 201, 251, 331].includes(sequence)
      ? 'user'
      : sequence === last
        ? 'assistant'
        : null
    const body = clear
      ? {
          kind: 'status',
          text: 'Context cleared',
          presentation: 'context-cleared',
          contextClear: {
            operationId: `clear-${sequence}`,
            afterFence: 1,
            clearedAt: sequence * 10
          }
        }
      : role
        ? { kind: 'message', role, blocks: [{ type: 'text', text: `Message ${sequence}` }] }
        : { kind: 'status', text: 'Working' }
    insert.run(
      sessionId,
      itemId,
      sequence,
      sequence,
      body.kind,
      clear ? null : role,
      Number(clear),
      JSON.stringify({ itemId, revision: 1, sequence, observedAt: sequence * 10, body })
    )
  }

  vi.mocked(callRuntimeEnvironment).mockImplementation(
    async (_directory, _environment, _method, raw) => {
      const request = HistoryParams.parse(raw)
      const result = readJournalDomainHistoryPage(db, request)
      return {
        id: 'history',
        ok: true,
        result:
          rejectTail && request.direction === 'tail'
            ? { ok: false, reset: 'epoch_changed', page: result.page }
            : result,
        _meta: { runtimeId: 'paired-runtime' }
      }
    }
  )
}

const read = () =>
  readRemoteBriefTranscript('local', 'paired', sessionId, new AbortController().signal)

it('returns only post-clear messages when the boundary is in the tail page', async () => {
  serveHistory(280, [250])
  const transcript = await read()
  expect(transcript?.clearAt).toBe(2500)
  expect(transcript?.messages.map(({ id }) => id)).toEqual(['item-251', 'item-280'])
})

it('finds the latest clear beyond the recent pages before retaining an opening prompt', async () => {
  serveHistory(600, [20, 200])
  const transcript = await read()
  expect(transcript?.clearAt).toBe(2000)
  expect(transcript?.messages.map(({ id }) => id)).toEqual(['item-201', 'item-331', 'item-600'])
})

it('retains the original prompt and recent messages when remote history has no clear', async () => {
  serveHistory(600, [])
  const transcript = await read()
  expect(transcript?.clearAt).toBeNull()
  expect(transcript?.messages.map(({ id }) => id)).toEqual(['item-1', 'item-331', 'item-600'])
})

it('rejects a tail page with ok false even when it includes messages', async () => {
  serveHistory(4, [], true)
  await expect(read()).resolves.toBeNull()
})

it('reads latest remote clear boundary with stable boundaryId and stops early with afterSequence', async () => {
  serveHistory(280, [250])
  const found = await readRemoteChatClearBoundary('local', 'paired', sessionId)
  expect(found).toEqual({
    ok: true,
    boundary: { clearAt: 2500, boundaryId: 'saved:250:clear-250' },
    epoch: 'saved',
    tailSequence: 280
  })

  vi.mocked(callRuntimeEnvironment).mockClear()
  serveHistory(600, [20, 200])
  const noNewClearAfter550 = await readRemoteChatClearBoundary(
    'local',
    'paired',
    sessionId,
    undefined,
    {
      afterSequence: 550,
      expectedEpoch: 'saved',
      maxPages: 4
    }
  )
  expect(noNewClearAfter550).toEqual({
    ok: true,
    boundary: null,
    epoch: 'saved',
    tailSequence: 600
  })
  expect(callRuntimeEnvironment).toHaveBeenCalledTimes(1)
})
