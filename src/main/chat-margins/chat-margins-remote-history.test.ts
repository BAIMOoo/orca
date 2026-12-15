import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { ChatMarginBriefState, ChatMarginManualNote } from '../../shared/chat-margins'
import { HistoryParams } from '../../shared/rpc-contract/structured-agent-session/structured-agent-session-params'
import { callRuntimeEnvironment } from '../ipc/runtime-environments/requests/runtime-environment-transport-routing'
import { migrateJournalDomainSchema } from '../native-chat/agent-session-journal/database/journal-domain-migrations'
import { readJournalDomainHistoryPage } from '../native-chat/agent-session-journal/journal-domain-history-page'
import SyncDatabase from '../sqlite/sync-database'
import { ChatMarginsMemoStore } from './chat-margins-memo-store'
import {
  readRemoteBriefTranscript,
  readRemoteChatClearBoundary,
  resolveRemoteMemoGet,
  resolveRemoteMemoSave
} from './chat-margins-remote-history'

vi.mock('../ipc/runtime-environments/requests/runtime-environment-transport-routing', () => ({
  callRuntimeEnvironment: vi.fn()
}))

const sessionId = 'paired-session'
const databases: SyncDatabase.Database[] = []
const stores: ChatMarginsMemoStore[] = []
const dirs: string[] = []

afterEach(() => {
  vi.resetAllMocks()
  for (const store of stores.splice(0)) {
    store.close()
  }
  for (const db of databases.splice(0)) {
    db.close()
  }
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function openTempStore(): ChatMarginsMemoStore {
  const dir = mkdtempSync(join(tmpdir(), 'orca-remote-history-'))
  dirs.push(dir)
  const store = new ChatMarginsMemoStore(join(dir, 'chat-margins.sqlite'))
  stores.push(store)
  return store
}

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
    tailSequence: 280,
    verifiedComplete: true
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
    tailSequence: 600,
    verifiedComplete: true
  })
  expect(callRuntimeEnvironment).toHaveBeenCalledTimes(1)
})

it('detects seq-20 clear in 900-row remote history and fails closed when page budget stops before verification (B1-b)', async () => {
  const remoteAddress = { executionHostId: 'runtime:paired', sessionId }
  const oldBrief: ChatMarginBriefState = {
    text: '离线清空前的旧简介',
    generatedAt: 100,
    agentId: 'codex',
    model: 'gpt-5.4-mini',
    sourceMessageCount: 4
  }
  const manualNotes: ChatMarginManualNote[] = [
    { id: 'n-long-1', text: '绝不丢失的手写短句', createdAt: 100, updatedAt: 100 }
  ]

  // 900-row real SQLite journal with /clear at sequence 20.
  serveHistory(900, [20])

  // Case 1: Page cap exhausted with hasOlder=true -> verifiedComplete MUST be false, never echo stale brief.
  const cappedCheck = await readRemoteChatClearBoundary('local', 'paired', sessionId, undefined, {
    maxPages: 3
  })
  expect(cappedCheck).toEqual({
    ok: true,
    boundary: null,
    epoch: 'saved',
    tailSequence: 900,
    verifiedComplete: false
  })

  const store = openTempStore()
  store.save({ ...remoteAddress, brief: oldBrief, notes: manualNotes })
  const unverifiedGet = await resolveRemoteMemoGet({
    directory: 'local',
    environmentId: 'paired',
    input: remoteAddress,
    memos: store,
    maxPages: 3
  })
  expect(unverifiedGet.memo?.brief).toBeNull()
  expect(unverifiedGet.memo?.notes).toEqual(manualNotes)

  // Case 2: Subsequent default 20-page scan traverses all 7 pages, finds seq-20 clear, and exposes preClearMemo.
  const verifiedGet = await resolveRemoteMemoGet({
    directory: 'local',
    environmentId: 'paired',
    input: remoteAddress,
    memos: store
  })
  expect(verifiedGet.memo?.brief).toBeNull()
  expect(verifiedGet.memo?.notes).toEqual(manualNotes)
  expect(verifiedGet.preClearMemo?.brief).toEqual(oldBrief)
  expect(verifiedGet.clearedInSession).toBe(true)

  // Opposite path: anchored brief generated at seq 850 stops in 1 page with verifiedComplete=true.
  vi.mocked(callRuntimeEnvironment).mockClear()
  const freshBrief: ChatMarginBriefState = {
    text: '新段在 850 序号生成的简介',
    generatedAt: 9_000,
    agentId: 'codex',
    model: 'gpt-5.4-mini',
    sourceMessageCount: 12
  }
  store.save(
    { ...remoteAddress, brief: freshBrief, notes: manualNotes },
    {
      clearAt: 200,
      clearBoundaryId: 'saved:20:clear-20',
      briefAnchorSequence: 850,
      briefAnchorEpoch: 'saved'
    }
  )
  const anchoredGet = await resolveRemoteMemoGet({
    directory: 'local',
    environmentId: 'paired',
    input: remoteAddress,
    memos: store
  })
  expect(anchoredGet.memo?.brief).toEqual(freshBrief)
  expect(anchoredGet.clearedInSession).toBe(false)
  expect(callRuntimeEnvironment).toHaveBeenCalledTimes(1)
})

it('skips remote history round-trip on paired notes-only saveMemo calls (B6)', async () => {
  const remoteAddress = { executionHostId: 'runtime:paired', sessionId }
  const store = openTempStore()
  vi.mocked(callRuntimeEnvironment).mockClear()

  const notes: ChatMarginManualNote[] = [
    { id: 'n-fast', text: '周六上午部署', createdAt: 100, updatedAt: 200 }
  ]
  const saved = await resolveRemoteMemoSave({
    directory: 'local',
    environmentId: 'paired',
    input: { ...remoteAddress, notes },
    memos: store
  })
  expect(saved.memo.notes).toEqual(notes)
  expect(callRuntimeEnvironment).not.toHaveBeenCalled()
})
