import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import type { ChatMarginBriefState, ChatMarginManualNote } from '../../shared/chat-margins'
import { migrateJournalDomainSchema } from '../native-chat/agent-session-journal/database/journal-domain-migrations'
import { journalDomainDatabasePath } from '../native-chat/agent-session-journal/database/journal-host-database'
import { readJournalDomainConsumer } from '../native-chat/agent-session-journal/journal-domain-consumer-reads'
import { readJournalDomainHistoryPage } from '../native-chat/agent-session-journal/journal-domain-history-page'
import { readJournalDomainContinuation } from '../native-chat/agent-session-journal/journal-sql-continuation-context'
import { readJournalDomainItems } from '../native-chat/agent-session-journal/journal-sql-item-reads'
import { JournalSqlScope } from '../native-chat/agent-session-journal/journal-sql-scope'
import SyncDatabase from '../sqlite/sync-database'
import { readLocalBriefTranscript, type LocalBriefJournal } from './chat-margins-local-journal'
import { ChatMarginsMemoStore } from './chat-margins-memo-store'

const dirs: string[] = []
const stores: ChatMarginsMemoStore[] = []
afterEach(() => {
  for (const store of stores.splice(0)) {
    store.close()
  }
  for (const directory of dirs.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

const address = { executionHostId: '', sessionId: 'test-session' }
const notes: ChatMarginManualNote[] = [
  { id: 'note-b', text: 'Second ID comes first', createdAt: 10, updatedAt: 11 },
  { id: 'note-a', text: 'First ID comes second', createdAt: 12, updatedAt: 12 }
]
const brief: ChatMarginBriefState = {
  text: 'The startup fix is ready for a fresh run.',
  generatedAt: 20,
  agentId: 'codex',
  model: 'gpt-5.4-mini',
  sourceMessageCount: 8
}

function openSidecar(directory = mkdtempSync(join(tmpdir(), 'orca-chat-margins-'))) {
  if (!dirs.includes(directory)) {
    dirs.push(directory)
  }
  const store = new ChatMarginsMemoStore(join(directory, 'chat-margins.sqlite'))
  stores.push(store)
  return { directory, store }
}

it('preserves manual notes across brief refreshes and persists in sidecar sqlite', async () => {
  const { directory, store } = openSidecar()
  for (const name of ['profile-state.sqlite', 'MEMORY.md', 'Items']) {
    writeFileSync(join(directory, name), name)
  }
  store.save({ ...address, notes })
  const revisedNotes = notes.map((note) => ({ ...note, text: `${note.text} (edited)` }))
  await Promise.all([
    Promise.resolve().then(() => store.save({ ...address, notes: revisedNotes })),
    Promise.resolve().then(() => store.save({ ...address, brief }))
  ])
  expect(store.get(address).memo).toMatchObject({ notes: revisedNotes, brief })
  store.save({ ...address, notes })
  store.close()
  const reopened = openSidecar(directory).store
  expect(reopened.get(address).memo).toMatchObject({
    storageKey: 'local:test-session',
    executionHostId: 'local',
    notes,
    brief
  })
  const remote = { ...address, executionHostId: 'runtime:paired-host' }
  expect(reopened.get(remote).memo).toBeNull()
  reopened.save({ ...remote, notes })
  reopened.delete(address)
  expect(reopened.get(address).memo).toBeNull()
  expect(reopened.get(remote).memo?.notes).toEqual(notes)
  reopened.close()
  expect(readdirSync(directory).sort()).toEqual([
    'Items',
    'MEMORY.md',
    'chat-margins.sqlite',
    'profile-state.sqlite'
  ])
  for (const name of ['profile-state.sqlite', 'MEMORY.md', 'Items']) {
    expect(readFileSync(join(directory, name), 'utf8')).toBe(name)
  }
})

it('surfaces preClearMemo across /clear boundary without leaking stale brief', () => {
  const { store } = openSidecar()
  const before = store.save({ ...address, notes, brief })
  expect(
    store.get({ ...address, sessionId: 'new-session', clearedFromSessionId: address.sessionId })
  ).toEqual({
    memo: null,
    preClearMemo: before
  })
  expect(store.get(address, { clearAt: 30 })).toMatchObject({
    memo: { brief: null, notes },
    preClearMemo: before,
    clearedInSession: true
  })
})

it.each([30, 40])(
  'returns the regenerated brief after reopening with generatedAt %i',
  (generatedAt) => {
    const { directory, store } = openSidecar()
    const before = store.save({ ...address, notes, brief })
    expect(store.get(address).memo?.brief).toEqual(brief)
    expect(store.get(address, { clearAt: 30 }).clearedInSession).toBe(true)
    const fresh = { ...brief, text: 'The new session starts a second task.', generatedAt }
    store.save({ ...address, brief: fresh }, 30)
    store.close()
    const reopened = openSidecar(directory).store
    expect(reopened.get(address, { clearAt: 30 })).toMatchObject({
      memo: { brief: fresh, notes },
      preClearMemo: before,
      clearedInSession: false
    })
    expect(reopened.get(address).clearedInSession).toBe(false)
  }
)

it('retains the original prompt across compaction and cuts history at the last journal clear', async () => {
  const { directory, store } = openSidecar()
  const db = new SyncDatabase(journalDomainDatabasePath(directory))
  try {
    migrateJournalDomainSchema(db)
    db.prepare(
      "INSERT INTO journal_chat_state (session_id, workspace_id, epoch, last_sequence) VALUES (?, 'folder', 'saved', 3)"
    ).run(address.sessionId)
    const insert = db.prepare(`INSERT INTO journal_items
      (session_id, epoch, item_id, ordinal, revision, sequence, sequence_index, owner_fence, kind,
       message_role, prompt, context_clear, payload_json)
      VALUES (?, 'saved', ?, ?, 1, ?, 0, 1, ?, ?, ?, ?, ?)`)
    const target = { sessionId: address.sessionId, epoch: 'saved' }
    const journal: LocalBriefJournal = {
      contextFloor: async () => {
        const result = readJournalDomainItems(db, target, { kind: 'context-floor' })
        return result.kind === 'context-floor' ? result.floor : null
      },
      openingPrompt: async () => {
        const result = readJournalDomainConsumer(
          new JournalSqlScope(db, target.sessionId, target.epoch),
          { kind: 'naming-prompt' }
        )
        return result.kind === 'naming-prompt' ? result.prompt : ''
      },
      continuationContext: async (boundary) => {
        const result = readJournalDomainContinuation(db, target, {
          kind: 'continuation-context',
          boundary
        })
        if (result.kind !== 'continuation-context') {
          throw new Error('Expected a journal continuation context')
        }
        return result.context
      },
      history: async (request) => readJournalDomainHistoryPage(db, request)
    }
    const read = () =>
      readLocalBriefTranscript(address.sessionId, new AbortController().signal, async () => journal)
    insert.run(
      address.sessionId,
      'opening',
      1,
      1,
      'message',
      'user',
      1,
      0,
      JSON.stringify({
        itemId: 'opening',
        revision: 1,
        sequence: 1,
        body: {
          kind: 'message',
          role: 'user',
          blocks: [{ type: 'text', text: 'Find the initial cause.' }]
        },
        observedAt: 10
      })
    )
    insert.run(
      address.sessionId,
      'compact',
      2,
      2,
      'status',
      null,
      0,
      0,
      JSON.stringify({
        itemId: 'compact',
        revision: 1,
        sequence: 2,
        body: { kind: 'status', presentation: 'compaction' },
        observedAt: 21
      })
    )
    insert.run(
      address.sessionId,
      'latest',
      3,
      3,
      'message',
      'assistant',
      0,
      0,
      JSON.stringify({
        itemId: 'latest',
        revision: 1,
        sequence: 3,
        body: {
          kind: 'message',
          role: 'assistant',
          blocks: [{ type: 'text', text: 'Found the source.' }]
        },
        observedAt: 22
      })
    )
    expect((await read())?.messages.map(({ id }) => id)).toEqual(['opening', 'latest'])
    store.save({ ...address, brief, notes })
    insert.run(
      address.sessionId,
      'clear',
      4,
      4,
      'status',
      null,
      0,
      1,
      JSON.stringify({
        itemId: 'clear',
        revision: 1,
        sequence: 4,
        body: {
          kind: 'status',
          text: 'Context cleared',
          presentation: 'context-cleared',
          contextClear: { operationId: 'clear-1', afterFence: 2, clearedAt: 30 }
        },
        observedAt: 30
      })
    )
    db.prepare(
      'UPDATE journal_chat_state SET last_sequence = 4, context_boundary = 4 WHERE session_id = ?'
    ).run(address.sessionId)
    const fresh = await read()
    expect(fresh).toEqual({
      messages: [],
      clearAt: 30
    })
    expect(
      store.get(address, {
        clearAt: fresh?.clearAt
      })
    ).toMatchObject({
      memo: { brief: null, notes },
      preClearMemo: { brief, notes },
      clearedInSession: true
    })
  } finally {
    db.close()
  }
})

it('persists paired remote /clear segment boundaries across remount, restart, and clock skew', () => {
  const { directory, store } = openSidecar()
  const remote = { executionHostId: 'runtime:paired-host', sessionId: 'paired-clear-session' }
  const preBrief: ChatMarginBriefState = {
    text: '远端旧段简介',
    generatedAt: 50_000,
    agentId: 'codex',
    model: 'gpt-5.4-mini',
    sourceMessageCount: 6
  }
  const preNotes: ChatMarginManualNote[] = [
    { id: 'rn-1', text: '远端手写短句', createdAt: 50_000, updatedAt: 50_000 }
  ]
  const savedBefore = store.save({ ...remote, brief: preBrief, notes: preNotes })

  // Remote host clock is behind local clock (40_000 < 50_000), yet boundaryId still isolates the segment.
  const boundary1 = { clearAt: 40_000, clearBoundaryId: 'saved:12:clear-1' }
  expect(store.get(remote, boundary1)).toMatchObject({
    memo: { brief: null, notes: preNotes },
    preClearMemo: savedBefore,
    clearedInSession: true
  })

  // Remounting and restarting desktop (even before remote responds) stays isolated with preClearMemo intact.
  store.close()
  const reopened = openSidecar(directory).store
  expect(reopened.get(remote)).toMatchObject({
    memo: { brief: null, notes: preNotes },
    preClearMemo: savedBefore,
    clearedInSession: true
  })
  expect(reopened.get(remote, boundary1)).toMatchObject({
    memo: { brief: null, notes: preNotes },
    preClearMemo: savedBefore,
    clearedInSession: true
  })

  // Post-clear brief bound to boundary1 is returned after another restart without being re-cleared.
  const postBrief: ChatMarginBriefState = {
    text: '远端新段简介',
    generatedAt: 50_001,
    agentId: 'codex',
    model: 'gpt-5.4-mini',
    sourceMessageCount: 2
  }
  reopened.save({ ...remote, brief: postBrief }, boundary1)
  reopened.close()
  const reopenedAfterPost = openSidecar(directory).store
  expect(reopenedAfterPost.get(remote, boundary1)).toMatchObject({
    memo: { brief: postBrief, notes: preNotes },
    preClearMemo: savedBefore,
    clearedInSession: false
  })

  // A second remote /clear boundary isolates the post-clear brief as well.
  const boundary2 = { clearAt: 41_000, clearBoundaryId: 'saved:20:clear-2' }
  expect(reopenedAfterPost.get(remote, boundary2)).toMatchObject({
    memo: { brief: null, notes: preNotes },
    preClearMemo: { brief: postBrief, notes: preNotes },
    clearedInSession: true
  })
})

it('persists observed clearBoundary on an empty sidecar row and hides unverified remote briefs while keeping notes intact (B1-a/B1-b)', () => {
  const { directory, store } = openSidecar()
  const emptyRemote = { executionHostId: 'runtime:paired-host', sessionId: 'empty-clear-row' }

  // Empty row observes /clear -> persists clearBoundary immediately so getClearState never stays null.
  expect(store.getClearState(emptyRemote)).toEqual({
    clearAt: null,
    clearBoundaryId: null,
    hasBrief: false,
    briefAnchorSequence: null,
    briefAnchorEpoch: null,
    preClearBriefAt: null
  })
  const observed = store.get(emptyRemote, {
    clearAt: 1_234,
    clearBoundaryId: 'saved:3:clear-empty'
  })
  expect(observed).toMatchObject({
    memo: { brief: null, notes: [] },
    preClearMemo: null,
    clearedInSession: true
  })
  expect(store.getClearState(emptyRemote)).toMatchObject({
    clearAt: 1_234,
    clearBoundaryId: 'saved:3:clear-empty',
    hasBrief: false
  })
  store.close()
  const reopenedEmpty = openSidecar(directory).store
  expect(reopenedEmpty.getClearState(emptyRemote)).toMatchObject({
    clearAt: 1_234,
    clearBoundaryId: 'saved:3:clear-empty',
    hasBrief: false
  })

  // Unverified remote get hides stored brief without erasing it or blocking manual notes.
  const remoteWithBrief = { executionHostId: 'runtime:paired-host', sessionId: 'unverified-brief' }
  const broadcasts: { storageKey: string; briefText: string | null }[] = []
  const trackedStore = new ChatMarginsMemoStore(
    join(directory, 'tracked-chat-margins.sqlite'),
    (event) => {
      broadcasts.push({
        storageKey: event.storageKey,
        briefText: event.memo?.brief?.text ?? null
      })
    }
  )
  stores.push(trackedStore)
  trackedStore.save(
    { ...remoteWithBrief, brief, notes },
    { briefAnchorSequence: 10, briefAnchorEpoch: 'saved' }
  )
  expect(trackedStore.getClearState(remoteWithBrief)).toMatchObject({
    hasBrief: true,
    briefAnchorSequence: 10,
    briefAnchorEpoch: 'saved'
  })
  broadcasts.length = 0

  const unverified = trackedStore.get(remoteWithBrief, { briefVerified: false })
  expect(unverified.memo?.brief).toBeNull()
  expect(unverified.memo?.notes).toEqual(notes)
  expect(unverified.clearedInSession).toBeUndefined()

  // Editing manual notes while remote verification is incomplete must NOT leak the hidden brief.
  const editedNotes: ChatMarginManualNote[] = [
    ...notes,
    { id: 'note-c', text: '离线编辑的短句', createdAt: 30, updatedAt: 30 }
  ]
  const savedNotes = trackedStore.save({ ...remoteWithBrief, notes: editedNotes }, null)
  expect(savedNotes.brief).toBeNull()
  expect(savedNotes.notes).toEqual(editedNotes)
  expect(broadcasts).toEqual([
    { storageKey: 'runtime:paired-host:unverified-brief', briefText: null }
  ])

  // Once verification completes with no clear, the stored brief restores cleanly alongside edited notes.
  const verifiedSame = trackedStore.get(remoteWithBrief, { briefVerified: true })
  expect(verifiedSame.memo?.brief).toEqual(brief)
  expect(verifiedSame.memo?.notes).toEqual(editedNotes)

  // If verification instead finds a clear boundary, the stored brief migrates to preClearMemo.
  const verifiedCleared = trackedStore.get(remoteWithBrief, {
    clearAt: 9_000,
    clearBoundaryId: 'saved:20:clear-remote',
    briefVerified: true
  })
  expect(verifiedCleared.memo?.brief).toBeNull()
  expect(verifiedCleared.memo?.notes).toEqual(editedNotes)
  expect(verifiedCleared.preClearMemo?.brief).toEqual(brief)
  expect(verifiedCleared.clearedInSession).toBe(true)
  expect(trackedStore.getClearState(remoteWithBrief)).toMatchObject({
    briefAnchorSequence: null,
    briefAnchorEpoch: null
  })
})
