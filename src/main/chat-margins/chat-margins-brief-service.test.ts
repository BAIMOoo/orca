import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { ChatMarginManualNote, ChatMarginMemoUpdated } from '../../shared/chat-margins'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import { HistoryParams } from '../../shared/rpc-contract/structured-agent-session/structured-agent-session-params'
import { callRuntimeEnvironment } from '../ipc/runtime-environments/requests/runtime-environment-transport-routing'
import { migrateJournalDomainSchema } from '../native-chat/agent-session-journal/database/journal-domain-migrations'
import { readJournalDomainHistoryPage } from '../native-chat/agent-session-journal/journal-domain-history-page'
import SyncDatabase from '../sqlite/sync-database'
import { runGenerationRequest } from '../text-generation/agent-generation-request'
import { prepareBackgroundTextTaskAgentEnv } from '../text-generation/execution/commit-message-agent-environment'
import { briefModels, listBriefModels, selectBriefModel } from './chat-margins-brief-models'
import type * as BriefModelsModule from './chat-margins-brief-models'
import { sanitizeSessionBrief } from './chat-margins-brief-prompt'
import { ChatMarginsBriefService } from './chat-margins-brief-service'
import {
  readLocalBriefTranscriptState,
  readLocalChatClearBoundary,
  transcriptMessage
} from './chat-margins-local-journal'
import type * as LocalJournalModule from './chat-margins-local-journal'
import { ChatMarginsMemoStore } from './chat-margins-memo-store'

vi.mock('../ipc/runtime-environments/requests/runtime-environment-transport-routing', () => ({
  callRuntimeEnvironment: vi.fn()
}))

vi.mock('../text-generation/agent-generation-request', () => ({
  runGenerationRequest: vi.fn()
}))

vi.mock('../text-generation/execution/commit-message-agent-environment', () => ({
  prepareBackgroundTextTaskAgentEnv: vi.fn()
}))

vi.mock('./chat-margins-brief-models', async (importOriginal) => {
  const actual = await importOriginal<typeof BriefModelsModule>()
  return {
    ...actual,
    listBriefModels: vi.fn()
  }
})

vi.mock('./chat-margins-local-journal', async (importOriginal) => {
  const actual = await importOriginal<typeof LocalJournalModule>()
  return {
    ...actual,
    readLocalBriefTranscriptState: vi.fn(),
    readLocalChatClearBoundary: vi.fn()
  }
})

const dirs: string[] = []
const stores: ChatMarginsMemoStore[] = []
const databases: SyncDatabase.Database[] = []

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

function createRemoteJournal(sessionId: string) {
  const db = new SyncDatabase(':memory:')
  databases.push(db)
  migrateJournalDomainSchema(db)
  let seq = 0
  db.prepare(
    "INSERT INTO journal_chat_state (session_id, workspace_id, epoch, last_sequence) VALUES (?, 'folder', 'saved', 0)"
  ).run(sessionId)
  const insert = db.prepare(`
    INSERT INTO journal_items
      (session_id, epoch, item_id, ordinal, revision, sequence, sequence_index, owner_fence,
       kind, message_role, context_clear, payload_json)
    VALUES (?, 'saved', ?, ?, 1, ?, 0, 1, ?, ?, ?, ?)
  `)
  const updateSeq = db.prepare(
    'UPDATE journal_chat_state SET last_sequence = ? WHERE session_id = ?'
  )

  const addMessage = (role: 'user' | 'assistant', text: string, observedAt: number) => {
    seq += 1
    const itemId = `msg-${seq}`
    const body = { kind: 'message', role, blocks: [{ type: 'text', text }] }
    insert.run(
      sessionId,
      itemId,
      seq,
      seq,
      'message',
      role,
      0,
      JSON.stringify({ itemId, revision: 1, sequence: seq, observedAt, body })
    )
    updateSeq.run(seq, sessionId)
  }

  const addClear = (operationId: string, clearedAt: number) => {
    seq += 1
    const itemId = `clear-${seq}`
    const body = {
      kind: 'status',
      text: 'Context cleared',
      presentation: 'context-cleared',
      contextClear: { operationId, afterFence: 1, clearedAt }
    }
    insert.run(
      sessionId,
      itemId,
      seq,
      seq,
      'status',
      null,
      1,
      JSON.stringify({ itemId, revision: 1, sequence: seq, observedAt: clearedAt, body })
    )
    updateSeq.run(seq, sessionId)
  }

  vi.mocked(callRuntimeEnvironment).mockImplementation(
    async (_directory, _environment, _method, raw) => {
      const request = HistoryParams.parse(raw)
      const result = readJournalDomainHistoryPage(db, request)
      return {
        id: 'history',
        ok: true,
        result,
        _meta: { runtimeId: 'paired-runtime' }
      }
    }
  )

  return { addMessage, addClear }
}

it('selects non-history-leaving default model and sanitizes prose output', () => {
  const models = briefModels(['antigravity', 'kimi', 'copilot', 'codex'], {
    defaultTuiAgent: 'antigravity'
  })
  expect(selectBriefModel(models, {})).toMatchObject({
    agentId: 'codex',
    model: 'gpt-5.4-mini',
    leavesCliHistory: false
  })
  expect(selectBriefModel(models, { agentId: 'antigravity' })).toMatchObject({
    agentId: 'antigravity',
    isDefault: false,
    leavesCliHistory: true
  })
  expect(selectBriefModel(briefModels(['kimi', 'copilot'], {}), {})).toBeUndefined()
  expect(
    sanitizeSessionBrief(
      '### 起因：核对启动日志。\n- **已定：**找到了发生故障的阶段。\n下步：验证修复。'
    )
  ).toBe('核对启动日志。找到了发生故障的阶段。')
  expect(sanitizeSessionBrief('\n- ## 总结：\n')).toBe('')
})

it('rejects writing an in-flight paired remote brief when /clear occurs before completion and preserves manual notes (B1)', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'orca-brief-service-'))
  dirs.push(directory)
  const broadcasts: ChatMarginMemoUpdated[] = []
  const memos = new ChatMarginsMemoStore(join(directory, 'chat-margins.sqlite'), (event) => {
    broadcasts.push(event)
  })
  stores.push(memos)

  const sessionId = 'paired-inflight-clear'
  const address = { executionHostId: 'runtime:paired-host', sessionId }
  const manualNotes: ChatMarginManualNote[] = [
    { id: 'n-keep', text: '绝不能被旧简介覆盖的手写短句', createdAt: 100, updatedAt: 100 }
  ]
  memos.save({ ...address, notes: manualNotes })
  broadcasts.length = 0

  const journal = createRemoteJournal(sessionId)
  journal.addMessage('user', '排查旧任务的构建日志。', 100)
  journal.addMessage('assistant', '已定位到旧任务的构建脚本问题。', 200)

  vi.mocked(listBriefModels).mockResolvedValue(briefModels(['codex'], {}))
  vi.mocked(prepareBackgroundTextTaskAgentEnv).mockResolvedValue({ ok: true, env: {} })
  vi.mocked(runGenerationRequest).mockImplementation(async () => {
    // While the lightweight model is still running, /clear lands on the paired remote host.
    journal.addClear('clear-inflight-1', 500)
    return {
      success: true,
      rawOutput: '来自清空前旧上下文的在途总结。',
      canceled: false
    } as never
  })

  const service = new ChatMarginsBriefService({
    cwd: join(directory, 'work'),
    runtimeDirectory: directory,
    settings: () => ({}) as GlobalSettings,
    memos
  })

  const staleResult = await service.generate(address)
  expect(staleResult).toMatchObject({ ok: false, errorCode: 'CANCELLED' })
  // Must NOT write stale brief to SQLite and must NOT emit any memoUpdated broadcast.
  expect(broadcasts).toHaveLength(0)
  const storedAfterCancel = memos.get(address, {
    clearAt: 500,
    clearBoundaryId: 'saved:3:clear-inflight-1'
  })
  expect(storedAfterCancel.memo?.brief).toBeNull()
  expect(storedAfterCancel.memo?.notes).toEqual(manualNotes)
  expect(storedAfterCancel.clearedInSession).toBe(true)

  // Opposite path: generating on new post-clear messages succeeds and binds to the new segment.
  journal.addMessage('user', '开始全新的配对任务。', 600)
  journal.addMessage('assistant', '已初始化新的任务上下文。', 700)
  vi.mocked(runGenerationRequest).mockResolvedValue({
    success: true,
    rawOutput: '当前正在推进清空后的新配对任务。',
    canceled: false
  } as never)

  const freshResult = await service.generate(address)
  expect(freshResult.ok).toBe(true)
  if (freshResult.ok) {
    expect(freshResult.brief.text).toBe('当前正在推进清空后的新配对任务。')
    expect(freshResult.memo.notes).toEqual(manualNotes)
  }
  expect(
    memos.get(address, { clearAt: 500, clearBoundaryId: 'saved:3:clear-inflight-1' })
  ).toMatchObject({
    memo: {
      brief: { text: '当前正在推进清空后的新配对任务。' },
      notes: manualNotes
    },
    clearedInSession: false
  })
})

it('rejects writing an in-flight local brief when /clear lands mid-generation without mutating sqlite or broadcasting (B1)', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'orca-brief-local-'))
  dirs.push(directory)
  const broadcasts: ChatMarginMemoUpdated[] = []
  const memos = new ChatMarginsMemoStore(join(directory, 'chat-margins.sqlite'), (event) => {
    broadcasts.push(event)
  })
  stores.push(memos)

  const address = { executionHostId: 'local', sessionId: 'local-inflight-clear' }
  const manualNotes: ChatMarginManualNote[] = [
    { id: 'ln-1', text: '本机保留手写短句', createdAt: 100, updatedAt: 100 }
  ]
  memos.save({ ...address, notes: manualNotes })
  broadcasts.length = 0

  let localClear: { clearAt: number; boundaryId: string } | null = null
  vi.mocked(readLocalBriefTranscriptState).mockResolvedValue({
    messages: [
      transcriptMessage('u1', 'user', '整理本机改动计划。', 100)!,
      transcriptMessage('a1', 'assistant', '已列出修改清单。', 120)!
    ],
    clearAt: null,
    boundary: null
  })
  vi.mocked(readLocalChatClearBoundary).mockImplementation(async () => localClear)
  vi.mocked(listBriefModels).mockResolvedValue(briefModels(['codex'], {}))
  vi.mocked(prepareBackgroundTextTaskAgentEnv).mockResolvedValue({ ok: true, env: {} })
  vi.mocked(runGenerationRequest).mockImplementation(async () => {
    localClear = { clearAt: Date.now() + 10, boundaryId: 'saved:5:local-clear-1' }
    return {
      success: true,
      rawOutput: '清空前的旧本机简介。',
      canceled: false
    } as never
  })

  const service = new ChatMarginsBriefService({
    cwd: join(directory, 'work'),
    runtimeDirectory: directory,
    settings: () => ({}) as GlobalSettings,
    memos
  })

  const res = await service.generate(address)
  expect(res).toMatchObject({ ok: false, errorCode: 'CANCELLED' })
  expect(broadcasts).toHaveLength(0)
  expect(
    memos.get(address, { clearAt: localClear!.clearAt, clearBoundaryId: localClear!.boundaryId })
  ).toMatchObject({
    memo: { brief: null, notes: manualNotes },
    clearedInSession: true
  })
})

it('fails closed on empty sidecar row when /clear lands mid-generation and final remote recheck times out (B1-a)', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'orca-brief-b1a-empty-'))
  dirs.push(directory)
  const broadcasts: ChatMarginMemoUpdated[] = []
  const memos = new ChatMarginsMemoStore(join(directory, 'chat-margins.sqlite'), (event) => {
    broadcasts.push(event)
  })
  stores.push(memos)

  const sessionId = 'paired-empty-clear-timeout'
  const address = { executionHostId: 'runtime:paired-host', sessionId }
  const journal = createRemoteJournal(sessionId)
  journal.addMessage('user', '排查首次空旁库会话的问题。', 100)
  journal.addMessage('assistant', '定位到了根因。', 200)

  let failHistoryWithTimeout = false
  const baseImpl = vi.mocked(callRuntimeEnvironment).getMockImplementation()!
  vi.mocked(callRuntimeEnvironment).mockImplementation(async (...args) => {
    if (failHistoryWithTimeout) {
      throw Object.assign(new Error('Request timed out'), { name: 'TimeoutError' })
    }
    return baseImpl(...args)
  })

  vi.mocked(listBriefModels).mockResolvedValue(briefModels(['codex'], {}))
  vi.mocked(prepareBackgroundTextTaskAgentEnv).mockResolvedValue({ ok: true, env: {} })
  vi.mocked(runGenerationRequest).mockImplementation(async () => {
    // Mid-generation /clear happens, renderer hydrates empty sidecar row with clearBoundary, then final check times out.
    journal.addClear('clear-empty-1', 500)
    const hydrated = memos.get(address, {
      clearAt: 500,
      clearBoundaryId: 'saved:3:clear-empty-1'
    })
    expect(hydrated.clearedInSession).toBe(true)
    expect(memos.getClearState(address)).toMatchObject({
      clearAt: 500,
      clearBoundaryId: 'saved:3:clear-empty-1'
    })
    failHistoryWithTimeout = true
    return {
      success: true,
      rawOutput: '旧任务结论。',
      canceled: false
    } as never
  })

  const service = new ChatMarginsBriefService({
    cwd: join(directory, 'work'),
    runtimeDirectory: directory,
    settings: () => ({}) as GlobalSettings,
    memos
  })

  const cancelledRes = await service.generate(address)
  expect(cancelledRes).toMatchObject({ ok: false, errorCode: 'CANCELLED' })
  expect(broadcasts).toHaveLength(0)
  expect(memos.get(address).memo?.brief).toBeNull()

  // Even without a prior memos.get observing /clear, final remote recheck timeout MUST fail-closed and preserve manual notes.
  const notesAddress = { executionHostId: 'runtime:paired-host', sessionId: 'paired-timeout-only' }
  const manualNotes: ChatMarginManualNote[] = [
    { id: 'keep-1', text: '超时拒写时保留的手写短句', createdAt: 100, updatedAt: 100 }
  ]
  memos.save({ ...notesAddress, notes: manualNotes })
  broadcasts.length = 0

  const journal2 = createRemoteJournal(notesAddress.sessionId)
  journal2.addMessage('user', '远端超时复核反例。', 100)
  journal2.addMessage('assistant', '准备返回摘要。', 200)
  failHistoryWithTimeout = false
  const baseImpl2 = vi.mocked(callRuntimeEnvironment).getMockImplementation()!
  vi.mocked(callRuntimeEnvironment).mockImplementation(async (...args) => {
    if (failHistoryWithTimeout) {
      throw Object.assign(new Error('Request timed out'), { name: 'TimeoutError' })
    }
    return baseImpl2(...args)
  })
  vi.mocked(runGenerationRequest).mockImplementation(async () => {
    failHistoryWithTimeout = true
    return {
      success: true,
      rawOutput: '未经末次复核不得落盘的旧摘要。',
      canceled: false
    } as never
  })

  const timeoutRes = await service.generate(notesAddress)
  expect(timeoutRes).toMatchObject({ ok: false, errorCode: 'TIMEOUT' })
  expect(broadcasts).toHaveLength(0)
  expect(memos.get(notesAddress).memo).toMatchObject({
    brief: null,
    notes: manualNotes
  })

  // Opposite path: once remote recheck succeeds, brief saves with briefAnchorSequence & briefAnchorEpoch recorded.
  failHistoryWithTimeout = false
  vi.mocked(runGenerationRequest).mockResolvedValue({
    success: true,
    rawOutput: '核验完整后的新简介。',
    canceled: false
  } as never)
  const okRes = await service.generate(notesAddress)
  expect(okRes.ok).toBe(true)
  expect(memos.getClearState(notesAddress)).toMatchObject({
    hasBrief: true,
    briefAnchorSequence: 2,
    briefAnchorEpoch: 'saved'
  })
})
