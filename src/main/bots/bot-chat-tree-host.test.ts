import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import {
  agentSessionConversationView,
  type AgentSessionConversationView
} from '../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { formatOrcaSessionAddress } from '../../shared/agent-session/identity/orca-session-address'
import { testOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address-test-fixture'
import { chatPaneKey } from '../../shared/agent-session/view/structured-agent-session-projection'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { ExternalConversationLink } from '../../shared/connectors/external-conversation-link'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import '../runtime/orchestration/db/contract-constants'
import '../runtime/orchestration/db/messages/mailbox-routing-page'
import '../runtime/orchestration/db/dispatch-row-writer'
import '../runtime/orchestration/db/attempt-outcome-projection'
import { makeTestBot } from './bot.test-fixture'
import { searchBotChats } from './bot-chat-search-host'
import { readBotChatTree, readBotChatTreeParts, type BotChatTreeHost } from './bot-chat-tree-host'
import { createBotChatTreeIndex } from './bot-chat-tree-index'
import { createStructuredChatNamingHandler } from '../native-chat/structured-chat-naming'
import { createStructuredAgentSessionLogger } from '../native-chat/agent-session-wire/host/structured-agent-session-logger'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { createManualConversationNameOutcomeStore } from '../native-chat/conversation-naming/structured-chat-manual-naming-diagnostics'
import {
  closeTestAgentSessionRecordStores,
  openTestAgentSessionRecordStore
} from '../runtime/agent-session/records/agent-session-record-store-test-harness'
import { readAgentSessionRecordStore } from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import { structuredConversationTabNamer } from '../runtime/session-tabs/chat/structured-conversation-tab-namer'
import {
  retitleStructuredConversationTabs,
  structuredConversationForked
} from '../runtime/session-tabs/chat/structured-conversation-tab-title'
import type { RuntimeMobileSessionTabsSnapshot } from '../../shared/remote-runtime/session-graph/runtime-session-contracts'

const CHAT = testOrcaSessionId('parent-chat')
const KEPT = testOrcaSessionId('kept-worker')
const DELETED = testOrcaSessionId('deleted-worker')

let dir: string | undefined
let db: OrchestrationDb | undefined
afterEach(async () => {
  setStructuredAgentSessionHost(null)
  await closeTestAgentSessionRecordStores()
  db?.close()
  db = undefined
  if (dir) {
    rmSync(dir, { recursive: true, force: true })
    dir = undefined
  }
})

/** A settled Dispatch `creator` started, whose worker ran in its own chat in `worktreeId`. */
function chatWorker(
  orchestration: OrchestrationDb,
  worker: typeof KEPT,
  worktreeId: string,
  { creator = CHAT, spec = worker }: { creator?: typeof CHAT; spec?: string } = {}
): string {
  const dispatch = orchestration.createDispatchContext({
    taskId: orchestration.createTask({ runId: 'run_legacy_local', spec }).id,
    assigneeHandle: formatOrcaSessionAddress(worker),
    creator: { kind: 'session', orcaSessionId: creator },
    maxDepth: Number.MAX_SAFE_INTEGER
  })
  orchestration.db
    .prepare(
      "INSERT INTO worker_dispatches (dispatch_id, state, worktree_id) VALUES (?, 'stopped', ?)"
    )
    .run(dispatch.id, worktreeId)
  orchestration.failDispatch(dispatch.id, 'stopped')
  return dispatch.id
}

const parentChatLink: ExternalConversationLink = {
  source: 'slack',
  externalId: 'x',
  sessionId: CHAT,
  agent: 'codex',
  paneKey: chatPaneKey(CHAT),
  createdAt: 0
}

it("drops a deleted chat's worker from its parent chat, keeping its workspace there", async () => {
  dir = mkdtempSync(join(tmpdir(), 'orca-bot-chat-tree-host-'))
  const orchestration = new OrchestrationDb(join(dir, 'orchestration.db'))
  db = orchestration
  chatWorker(orchestration, KEPT, 'wt-kept')
  chatWorker(orchestration, DELETED, 'wt-deleted')
  const bot = makeTestBot()
  const host: BotChatTreeHost = {
    bots: () => [bot],
    // The parent chat's link makes it one of the bot's, so its Dispatches are the bot's.
    externalConversations: () => [parentChatLink],
    chatTabs: async () => [],
    statusRows: () => [],
    automations: () => [],
    automationRuns: () => new Map(),
    recordedWorkers: async () => [],
    sessionRecords: async () => null,
    db: () => orchestration,
    dispatchWorkers: async () => [],
    backgroundRuns: { botOfLook: () => null, botOfTidyUp: () => null },
    chatDeleted: (sessionId) => sessionId === DELETED
  }

  const tree = await readBotChatTree(host, { botId: bot.id })

  const workers = tree.chats.flatMap((chat) => chat.finished)
  expect(workers.map((worker) => worker.title)).toEqual([KEPT])
  expect(tree.chats.reduce((total, chat) => total + chat.finishedTotal, 0)).toBe(1)
  expect(tree.workspaceChats).toEqual({ 'wt-kept': '', 'wt-deleted': '' })
})

it('tells the bot a deleted worker chat in its own workspace worked for', () => {
  dir = mkdtempSync(join(tmpdir(), 'orca-bot-chat-tree-index-'))
  const orchestration = new OrchestrationDb(join(dir, 'orchestration.db'))
  db = orchestration
  chatWorker(orchestration, DELETED, 'wt-deleted')
  const bot = makeTestBot()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the index reads only the id and workspace of a record outside the bot's home.
  const worker = {
    sessionId: DELETED,
    location: { workspaceId: 'wt-deleted' }
  } as unknown as AgentSessionConversationView
  const records = new Map<string, AgentSessionConversationView>([[DELETED, worker]])
  let committed: (ids: readonly string[], tabsChanged: boolean) => void = () => {}
  const changed = vi.fn()
  const index = createBotChatTreeIndex({
    bots: () => [bot],
    records: () => ({
      getRecord: (id) => records.get(id) ?? null,
      listRecords: () => [...records.values()],
      onRecordsChanged: (listener) => {
        committed = listener
        return () => {}
      }
    }),
    db: () => orchestration,
    backgroundRuns: { botOfLook: () => null, botOfTidyUp: () => null },
    inputs: () => ({
      bot,
      workspaceId: folderWorkspaceKey(bot.folderWorkspaceId),
      links: [parentChatLink],
      automationById: new Map(),
      runs: []
    }),
    changed
  })
  index.base(bot)

  records.delete(DELETED)
  committed([DELETED], false)

  expect(changed).toHaveBeenCalledWith({ botIds: [bot.id], kinds: ['chats'] })
  index.dispose()
})

it("tells the bot when its chat's tab moves to or from the background, and not on a commit that moved none", () => {
  dir = mkdtempSync(join(tmpdir(), 'orca-bot-chat-tree-index-'))
  const orchestration = new OrchestrationDb(join(dir, 'orchestration.db'))
  db = orchestration
  const bot = makeTestBot()
  const home = folderWorkspaceKey(bot.folderWorkspaceId)
  const base = agentSessionRecordFixture(agentSessionLeaseFixture({ sessionId: CHAT }))
  const chat = agentSessionConversationView({
    ...base,
    location: { ...base.location, workspaceId: home }
  })
  const retired = new Set<string>()
  const background = new Set<string>()
  let committed: (ids: readonly string[], tabsChanged: boolean) => void = () => {}
  const changed = vi.fn()
  const index = createBotChatTreeIndex({
    bots: () => [bot],
    records: () => ({
      getRecord: (id) => (id === CHAT ? chat : null),
      listRecords: () => [chat],
      isSessionTabRetired: (id) => retired.has(id),
      isSessionInBackground: (id) => background.has(id),
      onRecordsChanged: (listener) => {
        committed = listener
        return () => {}
      }
    }),
    db: () => orchestration,
    backgroundRuns: { botOfLook: () => null, botOfTidyUp: () => null },
    inputs: () => ({ bot, workspaceId: home, links: [], automationById: new Map(), runs: [] }),
    changed
  })
  index.base(bot)

  committed([], true)
  expect(changed).not.toHaveBeenCalled()

  retired.add(CHAT)
  background.add(CHAT)
  committed([], true)
  expect(changed).toHaveBeenCalledWith({ botIds: [bot.id], kinds: ['chats'] })

  retired.clear()
  background.clear()
  committed([], true)
  expect(changed).toHaveBeenCalledTimes(2)
  expect(changed).toHaveBeenLastCalledWith({ botIds: [bot.id], kinds: ['chats'] })
  index.dispose()
})

it('matches deduplicated home worker chats by chat title, preview, and transcript without duplicating shown chats', async () => {
  dir = mkdtempSync(join(tmpdir(), 'orca-bot-chat-search-'))
  const orchestration = new OrchestrationDb(join(dir, 'orchestration.db'))
  db = orchestration
  const bot = makeTestBot()
  const home = folderWorkspaceKey(bot.folderWorkspaceId)
  const parentWorker = testOrcaSessionId('parent-worker')
  const grandchildWorker = testOrcaSessionId('grandchild-worker')

  const olderLeafDispatchId = chatWorker(orchestration, KEPT, home, { spec: 'Earlier audit pass' })
  orchestration.db
    .prepare("UPDATE dispatch_contexts SET completed_at = '2026-01-01 00:00:00' WHERE id = ?")
    .run(olderLeafDispatchId)
  const leafDispatchId = chatWorker(orchestration, KEPT, home, { spec: 'Audit login flow' })
  chatWorker(orchestration, DELETED, home, { spec: 'Deleted task' })
  chatWorker(orchestration, parentWorker, home, { spec: 'Parent worker task' })
  const grandchildDispatchId = chatWorker(orchestration, grandchildWorker, home, {
    creator: parentWorker,
    spec: 'Grandchild task'
  })

  const makeRecord = (
    sessionId: typeof CHAT,
    conversationName: string,
    reply: string,
    at: number
  ): AgentSessionConversationView => {
    const base = agentSessionRecordFixture(agentSessionLeaseFixture({ sessionId }))
    return agentSessionConversationView({
      ...base,
      conversationName,
      lastTurn: { prompt: 'Run', reply, at, state: 'settled' },
      location: { ...base.location, workspaceId: home }
    })
  }
  const records = new Map<string, AgentSessionConversationView>(
    [
      makeRecord(CHAT, 'Sprint planning', 'Starting workers', 100),
      makeRecord(KEPT, 'OAuth refresh fix', 'Found PKCE verifier mismatch', 200),
      makeRecord(parentWorker, 'Parent worker chat', 'Delegating sub-check', 300),
      makeRecord(grandchildWorker, 'Grandchild chat title', 'Sub-check done', 400)
    ].map((record) => [record.sessionId, record])
  )

  const treeHost: BotChatTreeHost = {
    bots: () => [bot],
    externalConversations: () => [],
    chatTabs: async () => [],
    statusRows: () => [],
    automations: () => [],
    automationRuns: () => new Map(),
    recordedWorkers: async () => [],
    sessionRecords: async () => ({
      getRecord: (id) => records.get(id) ?? null,
      listRecords: () => [...records.values()]
    }),
    db: () => orchestration,
    dispatchWorkers: async () => [],
    backgroundRuns: { botOfLook: () => null, botOfTidyUp: () => null },
    chatDeleted: (sessionId) => sessionId === DELETED
  }

  const parts = await readBotChatTreeParts(treeHost, { botId: bot.id })
  // Leaf worker chats are deduplicated from the tree; a worker chat with its own worker stays shown.
  expect(parts.tree.chats.map((chat) => chat.chatId)).toEqual(
    expect.arrayContaining([CHAT, parentWorker])
  )
  expect(parts.tree.chats.map((chat) => chat.chatId)).not.toContain(KEPT)
  expect(parts.tree.chats.map((chat) => chat.chatId)).not.toContain(grandchildWorker)

  const searchWith = (query: string, contentHits: readonly string[] = []) =>
    searchBotChats(
      {
        bots: treeHost.bots,
        treeParts: async () => parts,
        contentMatches: async () => contentHits,
        dispatchWorkers: treeHost.dispatchWorkers
      },
      { botId: bot.id, query }
    )

  // Worker-chat-specific title (distinct from task title) matches its worker row under the parent chat.
  const byTitle = await searchWith('OAuth refresh')
  expect(byTitle.matches).toEqual([{ chatId: CHAT, workerKeys: [`worker:${leafDispatchId}`] }])
  expect(byTitle.chats[0]?.finished.map((worker) => worker.key)).toEqual([
    `worker:${leafDispatchId}`
  ])

  // Worker-chat preview matches even when the transcript index returns nothing.
  const byPreview = await searchWith('PKCE verifier')
  expect(byPreview.matches).toEqual([{ chatId: CHAT, workerKeys: [`worker:${leafDispatchId}`] }])

  // Worker-chat transcript match resolves to its worker row under the parent chat.
  const byTranscript = await searchWith('nonce-rotation-token', [KEPT])
  expect(byTranscript.matches).toEqual([{ chatId: CHAT, workerKeys: [`worker:${leafDispatchId}`] }])

  // Nested hidden worker chat matches under the worker chat that started it.
  const byNestedTranscript = await searchWith('grandchild-token', [grandchildWorker])
  expect(byNestedTranscript.matches).toEqual([
    { chatId: parentWorker, workerKeys: [`worker:${grandchildDispatchId}`] }
  ])

  // A deleted worker chat never leaks back into search results.
  const deletedHit = await searchWith('deleted-token', [DELETED])
  expect(deletedHit.matches).toEqual([])

  // A worker chat that stays shown in the tree matches once as a chat row, not twice as a worker row.
  const shownWorkerHit = await searchWith('Parent worker chat', [parentWorker])
  expect(shownWorkerHit.matches).toEqual([{ chatId: parentWorker, workerKeys: null }])
})

it('exposes persisted Topic Chat failure verdict and time from session record lastTurn after tab close or restart without statusRows (B5)', async () => {
  dir = mkdtempSync(join(tmpdir(), 'orca-bot-chat-tree-b5-'))
  const orchestration = new OrchestrationDb(join(dir, 'orchestration.db'))
  db = orchestration
  const bot = makeTestBot()
  const home = folderWorkspaceKey(bot.folderWorkspaceId)
  const failedAt = 2_100
  const base = agentSessionRecordFixture(agentSessionLeaseFixture({ sessionId: CHAT }))
  let topicRecord = agentSessionConversationView({
    ...base,
    conversationName: 'Deploy check',
    lastTurn: {
      state: 'settled',
      outcome: 'failure',
      at: failedAt,
      prompt: 'check deploy',
      reply: 'provider error'
    },
    location: { ...base.location, workspaceId: home }
  })
  let committed: (ids: readonly string[], tabsChanged: boolean) => void = () => {}
  const reader = {
    getRecord: (id: string) => (id === CHAT ? topicRecord : null),
    listRecords: () => [topicRecord],
    onRecordsChanged: (listener: (ids: readonly string[], tabsChanged: boolean) => void) => {
      committed = listener
      return () => {}
    }
  }
  const index = createBotChatTreeIndex({
    bots: () => [bot],
    records: () => reader,
    db: () => orchestration,
    backgroundRuns: { botOfLook: () => null, botOfTidyUp: () => null },
    inputs: () => ({ bot, workspaceId: home, links: [], automationById: new Map(), runs: [] }),
    changed: () => {}
  })
  const host: BotChatTreeHost = {
    bots: () => [bot],
    externalConversations: () => [],
    chatTabs: async () => [],
    statusRows: () => [],
    automations: () => [],
    automationRuns: () => new Map(),
    recordedWorkers: async () => [],
    sessionRecords: async () => reader,
    db: () => orchestration,
    dispatchWorkers: async () => [],
    backgroundRuns: { botOfLook: () => null, botOfTidyUp: () => null },
    index
  }

  // Tab closed / cold host with no statusRows still exposes persisted failure verdict without turnDone.
  const firstRead = await readBotChatTree(host, { botId: bot.id })
  const topic = firstRead.chats.find((entry) => entry.chatId === CHAT)
  expect(topic).toMatchObject({
    chatId: CHAT,
    live: 'idle',
    tab: false,
    unread: false,
    turnVerdict: 'failure',
    turnVerdictAt: failedAt
  })
  expect(topic?.turnDone).toBeUndefined()

  // Incremental index commit clearing failure into a new open turn drops the stale failure verdict.
  topicRecord = agentSessionConversationView({
    ...base,
    conversationName: 'Deploy check',
    lastTurn: { state: 'open', at: 3_000, prompt: 'retry deploy' },
    location: { ...base.location, workspaceId: home }
  })
  committed([CHAT], false)
  const afterRetry = await readBotChatTree(host, { botId: bot.id })
  const retriedTopic = afterRetry.chats.find((entry) => entry.chatId === CHAT)
  expect(retriedTopic?.turnVerdict).toBeUndefined()
  expect(retriedTopic?.turnVerdictAt).toBeUndefined()
  expect(index.verify(bot.id).drift).toBe(false)
  index.dispose()
})

it('refreshes a non-Home unlocked local folder Bot topic title through the real SQLite record store, BotChatTreeIndex commit hook, and open-tab retitling pipeline', async () => {
  dir = mkdtempSync(join(tmpdir(), 'orca-bot-chat-tree-regen-'))
  const orchestration = new OrchestrationDb(join(dir, 'orchestration.db'))
  db = orchestration
  const homeSession = testOrcaSessionId('bot-home-root')
  const topicSession = testOrcaSessionId('bot-topic-item87')
  const bot = makeTestBot({ chatSessionId: homeSession })
  const homeWorkspace = folderWorkspaceKey(bot.folderWorkspaceId)

  // Real SQLite-backed AgentSessionRecordStore emits onRecordsChanged on durable commits.
  const store = await openTestAgentSessionRecordStore(dir, { hostId: 'local' })
  const location = {
    workspaceKind: 'folder' as const,
    workspaceId: homeWorkspace,
    executionHostId: 'local' as const,
    wslDistro: null
  }
  const seedNow = 1_800_000_000_000
  await store.reserveOwner({
    sessionId: homeSession,
    location,
    provider: 'antigravity',
    accountHome: { variable: 'GEMINI_HOME', path: join(dir, 'home-account') },
    expectedFence: null,
    spawnToken: 'spawn-home',
    claimKeyId: 'key-1',
    handoffOperationId: null,
    probe: { outcome: 'indeterminate', reason: 'initial' },
    operation: {
      callerKey: 'test',
      operationId: `${seedNow}-${'1'.padStart(32, '0')}`,
      fingerprint: 'fp-home'
    },
    now: seedNow
  })
  await store.reserveOwner({
    sessionId: topicSession,
    location,
    provider: 'antigravity',
    accountHome: { variable: 'GEMINI_HOME', path: join(dir, 'home-account') },
    expectedFence: null,
    spawnToken: 'spawn-topic',
    claimKeyId: 'key-1',
    handoffOperationId: null,
    probe: { outcome: 'indeterminate', reason: 'initial' },
    operation: {
      callerKey: 'test',
      operationId: `${seedNow + 100}-${'2'.padStart(32, '0')}`,
      fingerprint: 'fp-topic'
    },
    now: seedNow + 100
  })
  await store.setConversationName(topicSession, '查看当前待办事项')

  // Wire the real host registry store so production readAgentSessionRecordStore and structuredConversationTabNamer read from SQLite.
  setStructuredAgentSessionHost(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: tab namer, fork check, and record reader read only deps.store.
    { deps: { store } } as unknown as StructuredAgentSessionHost
  )

  const changed = vi.fn()
  const index = createBotChatTreeIndex({
    bots: () => [bot],
    records: readAgentSessionRecordStore,
    db: () => orchestration,
    backgroundRuns: { botOfLook: () => null, botOfTidyUp: () => null },
    inputs: () => ({
      bot,
      workspaceId: homeWorkspace,
      links: [],
      automationById: new Map(),
      runs: []
    }),
    changed
  })

  // Open tab snapshot starts with the stale old title; chatTabs reads ONLY this tab snapshot (never store directly).
  let tabOpen = true
  let tabSnapshot: RuntimeMobileSessionTabsSnapshot = {
    worktree: homeWorkspace,
    publicationEpoch: 'epoch-1',
    snapshotVersion: 1,
    activeGroupId: null,
    activeTabId: 'tab-topic-item87',
    activeTabType: 'agent-session',
    tabs: [
      {
        id: 'tab-topic-item87',
        type: 'agent-session',
        sessionId: topicSession,
        agent: 'antigravity',
        title: '查看当前待办事项',
        isActive: true
      }
    ]
  }
  const onNamed = vi.fn((workspaceId: string, sessionId: string) => {
    const nameFor = structuredConversationTabNamer(workspaceId, () => undefined)
    const next = retitleStructuredConversationTabs(
      tabSnapshot,
      new Map([[sessionId, nameFor(sessionId)]]),
      structuredConversationForked
    )
    if (next) {
      tabSnapshot = next
    }
  })

  const host: BotChatTreeHost = {
    bots: () => [bot],
    externalConversations: () => [],
    chatTabs: async () =>
      tabOpen
        ? tabSnapshot.tabs.flatMap((tab) =>
            tab.type === 'agent-session' ? [{ sessionId: tab.sessionId, title: tab.title }] : []
          )
        : [],
    statusRows: () => [],
    automations: () => [],
    automationRuns: () => new Map(),
    recordedWorkers: async () => [],
    sessionRecords: async () => readAgentSessionRecordStore(),
    db: () => orchestration,
    dispatchWorkers: async () => [],
    backgroundRuns: { botOfLook: () => null, botOfTidyUp: () => null },
    index
  }
  const outcomes = createManualConversationNameOutcomeStore()
  let nextGenerated = '查看当前待办事项'
  const naming = createStructuredChatNamingHandler({
    getStore: () => store,
    getSettings: () => ({}),
    readFirstPrompt: async () => '帮我看一下当前待办事项并整理优先级',
    readJournalFirstPrompt: async () => '帮我看一下当前待办事项并整理优先级',
    workerTaskTitle: () => null,
    isBotHomeChat: (record) => record.sessionId === homeSession,
    isWorkerChat: () => false,
    generate: async () => ({ name: nextGenerated }),
    onNamed,
    logger: createStructuredAgentSessionLogger(),
    manualOutcomes: outcomes
  })

  const beforeTree = await readBotChatTree(host, { botId: bot.id })
  expect(beforeTree.chats.find((chat) => chat.chatId === topicSession)?.title).toBe(
    '查看当前待办事项'
  )

  // 1. Same title -> unchanged outcome, zero SQLite rewrite / BotChatTreeIndex invalidation, tab version unchanged.
  expect(naming.regenerate(topicSession)).toBe(true)
  await vi.waitFor(() => expect(outcomes.get(topicSession)?.seq).toBe(1))
  expect(outcomes.get(topicSession)).toMatchObject({ kind: 'unchanged', reason: 'same-title' })
  expect(changed).not.toHaveBeenCalled()
  expect(tabSnapshot.snapshotVersion).toBe(1)

  // 2. Different title -> real SQLite CAS commit -> real onRecordsChanged -> BotChatTreeIndex invalidation + real open-tab retitling.
  nextGenerated = '整理待办事项与优先级'
  expect(naming.regenerate(topicSession)).toBe(true)
  await vi.waitFor(() => expect(outcomes.get(topicSession)?.seq).toBe(2))
  expect(outcomes.get(topicSession)).toMatchObject({ kind: 'updated' })
  expect(store.getRecord(topicSession)?.conversationName).toBe('整理待办事项与优先级')
  expect(store.getRecord(topicSession)?.conversationNameSource).toBeUndefined()
  expect(onNamed).toHaveBeenCalledWith(homeWorkspace, topicSession)
  expect(changed).toHaveBeenCalledWith({ botIds: [bot.id], kinds: ['chats'] })
  expect(tabSnapshot.snapshotVersion).toBe(2)

  // Open-tab overlay reads the retitled tab snapshot (would stay stale if retitleStructuredConversationTabs did not run).
  const afterOpenTabTree = await readBotChatTree(host, { botId: bot.id })
  expect(afterOpenTabTree.chats.find((chat) => chat.chatId === topicSession)?.title).toBe(
    '整理待办事项与优先级'
  )

  // Closed-tab read relies purely on BotChatTreeIndex updated by the real SQLite store commit.
  tabOpen = false
  const afterClosedTabTree = await readBotChatTree(host, { botId: bot.id })
  expect(afterClosedTabTree.chats.find((chat) => chat.chatId === topicSession)?.title).toBe(
    '整理待办事项与优先级'
  )
  expect(index.verify(bot.id).drift).toBe(false)
  index.dispose()
})
