// @vitest-environment happy-dom
import { useRef } from 'react'
import { act, cleanup, render, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { botRefKey } from '@/lib/bot-hosts'
import { useAppStore } from '@/store/index'
import { makeStructuredChatTab } from '@/store/slices/tabs/tab-group.test-fixture'
import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type {
  AiVaultListArgs,
  AiVaultListResult,
  AiVaultSession
} from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { PublicKnownRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { WorktreeStatus } from '../../../../shared/worktree/row-display/worktree-status-rollup'
import type { Worktree } from '../../../../shared/worktree/types'
import { buildBotViewGroups } from './minimal-sidebar-bot-groups'
import { sumBotGroupStatusCounts } from './minimal-sidebar-bot-subscriptions-plan'
import {
  buildBotSummaries,
  buildHostScopedBotPreviewFacts,
  createBotWorktreeFailedAtSelector
} from './minimal-sidebar-bot-summaries'
import {
  buildDeviceDescriptors,
  buildDevicePills,
  buildMinimalSidebarRepoIndex
} from './minimal-sidebar-devices'
import {
  MINIMAL_SIDEBAR_PREFS_KEY,
  buildSettledBotChatMetaEntry,
  readMinimalSidebarPrefs,
  recordMinimalSidebarClosedSessions,
  recordMinimalSidebarSettledBotChats,
  resetMinimalSidebarPrefsForTest,
  setMinimalSidebarView,
  settleMinimalSidebarRow
} from './minimal-sidebar-prefs'
import type { MinimalSidebarProjectDescriptor } from './minimal-sidebar-project-catalog'
import { assembleBotConversationRows } from './minimal-sidebar-rows'
import type { MinimalSidebarClosedSession } from './minimal-sidebar-types'
import {
  mergeBatchedVaultResults,
  reconcileClosedSessionsAgainstVault
} from './minimal-sidebar-vault-reconciliation'
import { createMinimalSidebarLiveBotCache } from './MinimalSidebarBotSubscriptions'
import { useMinimalSidebarAiVaultClosedSessions } from './use-minimal-sidebar-ai-vault-sessions'
import { useMinimalSidebarController } from './use-minimal-sidebar-controller'

const { mockBotsState } = vi.hoisted(() => {
  const state: { enabled: boolean; bots: Bot[]; homes: FolderWorkspace[] } = {
    enabled: true,
    bots: [],
    homes: []
  }
  return { mockBotsState: state }
})

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() }
}))

vi.mock('@/lib/bot-catalog', () => ({
  useBotsEnabled: () => mockBotsState.enabled,
  useBots: () => mockBotsState.bots,
  useBotHomeWorkspaces: () => mockBotsState.homes,
  readBots: () => mockBotsState.bots
}))

vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => vi.fn(() => Promise.resolve(true))
}))

function setWindowApi(api: Record<string, unknown>): void {
  Object.defineProperty(window, 'api', { configurable: true, value: api })
}

function makeBot(id: string, hostId: ExecutionHostId = 'local'): Bot {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Bot fixture.
  return {
    id,
    name: `Bot ${id}`,
    hostId,
    folderWorkspaceId: `home-${id}`,
    agent: 'codex',
    createdAt: 100
  } as unknown as Bot
}

function makeFolder(
  id: string,
  name: string,
  folderPath: string,
  extra: Partial<FolderWorkspace> = {}
): FolderWorkspace {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal FolderWorkspace fixture.
  return {
    id,
    name,
    folderPath,
    comment: '',
    isUnread: false,
    isPinned: false,
    isArchived: false,
    lastActivityAt: 100,
    createdAt: 100,
    updatedAt: 100,
    ...extra
  } as unknown as FolderWorkspace
}

function makeRepo(id: string, name: string, path: string, hostId: ExecutionHostId = 'local'): Repo {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Repo fixture.
  return {
    id,
    displayName: name,
    path,
    executionHostId: hostId === 'local' ? undefined : hostId,
    addedAt: 100
  } as unknown as Repo
}

function makeWorktree(
  id: string,
  repoId: string,
  path: string,
  extra: Partial<Worktree> = {}
): Worktree {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Worktree fixture.
  return {
    id,
    repoId,
    path,
    branch: 'main',
    displayName: 'main',
    comment: '',
    isMainWorktree: true,
    isArchived: false,
    lastActivityAt: 100,
    ...extra
  } as unknown as Worktree
}

function makeProjectDescriptor(
  id: string,
  path: string,
  hostId: ExecutionHostId = 'local'
): MinimalSidebarProjectDescriptor {
  return {
    projectKey: `repo:${hostId}\u0000${id}`,
    sourceKind: 'repo',
    name: id,
    path,
    hostId,
    hostLabel: hostId === 'local' ? 'Local' : hostId,
    primaryWorktreeId: `${id}::main`,
    emptyChildWorktrees: [],
    lastActivityAt: 100
  }
}

function makeVaultSession(
  overrides: Partial<AiVaultSession> & { sessionId: string }
): AiVaultSession {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal AiVaultSession fixture.
  return {
    id: `v:${overrides.sessionId}`,
    agent: 'codex',
    title: `Title ${overrides.sessionId}`,
    cwd: '/work/orca',
    filePath: `/vault/${overrides.sessionId}.jsonl`,
    executionHostId: 'local',
    messageCount: 2,
    previewMessages: [{ role: 'user', text: 'hello' }],
    queuedMessageCount: 0,
    subagentTranscriptCount: 0,
    resumeCommand: `codex resume ${overrides.sessionId}`,
    subagent: null,
    updatedAt: new Date(5_000).toISOString(),
    modifiedAt: new Date(5_000).toISOString(),
    ...overrides
  } as unknown as AiVaultSession
}

function makeClosedSession(
  sessionId: string,
  path: string,
  ts: number,
  extra: Partial<MinimalSidebarClosedSession> = {}
): MinimalSidebarClosedSession {
  return {
    sessionId,
    workspaceId: 'orca::main',
    hostId: 'local',
    projectKey: 'repo:local\u0000orca',
    projectName: 'orca',
    title: `Title ${sessionId}`,
    path,
    lastActivityAt: ts,
    closedAt: ts,
    ...extra
  }
}

function resetStore(): void {
  useAppStore.setState({
    repos: [],
    worktreesByRepo: {},
    folderWorkspaces: [],
    projectGroups: [],
    runtimeEnvironments: [],
    unifiedTabsByWorktree: {},
    tabsByWorktree: {},
    hydrationSucceeded: false
  })
}

describe('minimal-sidebar T6-A R4 final regressions (B7, B17, B27)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    resetMinimalSidebarPrefsForTest()
    resetStore()
    mockBotsState.enabled = true
    mockBotsState.bots = []
    mockBotsState.homes = []
    setWindowApi({
      gh: { enqueuePRRefresh: vi.fn(() => Promise.resolve()) },
      ssh: { listTargets: vi.fn(() => Promise.resolve([])) },
      aiVault: {
        listSessions: vi.fn(() => Promise.resolve({ sessions: [], issues: [], scannedAt: '' })),
        deleteSession: vi.fn(() => Promise.resolve({ outcome: 'deleted' }))
      }
    })
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    window.localStorage.clear()
    resetMinimalSidebarPrefsForTest()
    resetStore()
  })

  it('B7: mixed-provider finite scan (200 Codex + 1 earlier Claude = 201) defers missing 201st Codex to unlimited verification, keeps surviving Codex, and deletes only truly absent keys', async () => {
    const project = makeProjectDescriptor('orca', '/work/orca', 'local')
    const nov1Start = Date.parse('2026-11-01T10:00:00.000Z')
    const oct31 = Date.parse('2026-10-31T10:00:00.000Z')

    // 201 live Codex sessions (codex-0 is earliest at Nov 1 10:00 UTC) + 1 earlier Claude at Oct 31 10:00 UTC.
    const codex201 = Array.from({ length: 201 }, (_, idx) => {
      const iso = new Date(nov1Start + idx * 60_000).toISOString()
      return makeVaultSession({
        sessionId: `codex-${idx}`,
        agent: 'codex',
        cwd: '/work/orca',
        updatedAt: iso,
        modifiedAt: iso
      })
    })
    const claudeEarlier = makeVaultSession({
      sessionId: 'claude-earlier',
      agent: 'claude',
      cwd: '/work/orca',
      resumeCommand: 'claude --resume claude-earlier',
      updatedAt: new Date(oct31).toISOString(),
      modifiedAt: new Date(oct31).toISOString()
    })

    // Finite scan returns newest 200 Codex (codex-1..200) + 1 earlier Claude = 201 rows; codex-0 is omitted.
    const finiteSessions = [...codex201.slice(1), claudeEarlier]
    const unlimitedSessions = [...codex201, claudeEarlier]

    const survivingCodexKey = 'session:local\u0000codex-0'
    const deletedCodexKey = 'session:local\u0000codex-deleted'
    const stored: Record<string, MinimalSidebarClosedSession> = {
      [survivingCodexKey]: makeClosedSession('codex-0', '/work/orca', nov1Start, {
        agent: 'codex',
        providerSessionId: 'codex-0'
      }),
      [deletedCodexKey]: makeClosedSession('codex-deleted', '/work/orca', nov1Start + 120_000, {
        agent: 'codex',
        providerSessionId: 'codex-deleted'
      })
    }
    recordMinimalSidebarClosedSessions(Object.entries(stored))

    // Stage 1 directly: finite 201-row result must NEVER prune surviving codex-0 using Claude's Oct 31 timestamp.
    const mergedStage1 = mergeBatchedVaultResults(
      [
        {
          sessions: finiteSessions,
          issues: [],
          scannedAt: new Date(nov1Start + 999_000).toISOString()
        }
      ],
      200
    )
    const stage1 = reconcileClosedSessionsAgainstVault({
      storedClosedSessions: stored,
      authoritativeResult: mergedStage1.merged,
      limit: 200,
      scannedHostIds: new Set(['local']),
      scannedScopePathsByHost: new Map([['local', ['/work/orca']]]),
      cappedHostCutoffByHost: mergedStage1.cappedHostCutoffByHost,
      cappedHostIds: mergedStage1.cappedHostIds,
      anyBatchHitCap: mergedStage1.anyBatchHitCap
    })
    expect(stage1.staleKeys).toEqual([])
    expect(stage1.unverifiedOlder.map((u) => u.key).sort()).toEqual(
      [deletedCodexKey, survivingCodexKey].sort()
    )

    // Real hook: runs [finite, unlimited], preserves surviving codex-0, and deletes only truly absent codex-deleted.
    const requests: string[] = []
    const listSessionsSpy = vi.fn((args: AiVaultListArgs): Promise<AiVaultListResult> => {
      requests.push(args.unlimited ? 'unlimited' : 'finite')
      return Promise.resolve({
        sessions: args.unlimited ? unlimitedSessions : finiteSessions,
        issues: [],
        scannedAt: new Date(nov1Start + 999_000).toISOString()
      })
    })
    setWindowApi({ aiVault: { listSessions: listSessionsSpy } })

    const emptyDeleted = new Set<string>()
    const projects = [project]
    const hook = renderHook(() =>
      useMinimalSidebarAiVaultClosedSessions({
        enabled: true,
        activeDevice: 'all',
        projects,
        deletedSessionKeys: emptyDeleted,
        storedClosedSessions: stored
      })
    )
    await vi.waitFor(() => {
      expect(requests).toEqual(['finite', 'unlimited'])
      expect(hook.result.current.reconciledDropKeys.has(deletedCodexKey)).toBe(true)
    })
    expect(hook.result.current.reconciledDropKeys.has(survivingCodexKey)).toBe(false)
    expect(readMinimalSidebarPrefs().closedSessions[survivingCodexKey]).toBeDefined()
    expect(readMinimalSidebarPrefs().closedSessions[deletedCodexKey]).toBeUndefined()
    hook.unmount()

    // Error safety: if unlimited verification reports a host issue, neither key is pruned.
    window.localStorage.clear()
    resetMinimalSidebarPrefsForTest()
    recordMinimalSidebarClosedSessions(Object.entries(stored))
    const errSpy = vi.fn((args: AiVaultListArgs): Promise<AiVaultListResult> =>
      Promise.resolve({
        sessions: args.unlimited ? [] : finiteSessions,
        issues: args.unlimited
          ? [
              // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal scan issue fixture.
              {
                agent: 'codex',
                kind: 'host',
                executionHostId: 'local',
                path: '/work/orca',
                message: 'read failed'
              } as unknown as AiVaultListResult['issues'][number]
            ]
          : [],
        scannedAt: new Date(nov1Start + 999_000).toISOString()
      })
    )
    setWindowApi({ aiVault: { listSessions: errSpy } })
    const errHook = renderHook(() =>
      useMinimalSidebarAiVaultClosedSessions({
        enabled: true,
        activeDevice: 'all',
        projects,
        deletedSessionKeys: emptyDeleted,
        storedClosedSessions: stored
      })
    )
    await vi.waitFor(() => {
      expect(errSpy).toHaveBeenCalledTimes(2)
    })
    expect(readMinimalSidebarPrefs().closedSessions[survivingCodexKey]).toBeDefined()
    expect(readMinimalSidebarPrefs().closedSessions[deletedCodexKey]).toBeDefined()
    errHook.unmount()
  })

  it('B17: settling a failed Bot Topic keeps Bot dot, group, device pill, and header failed=0 after folding and cold reload, and restores red on newer failure', () => {
    const bot = makeBot('cto', 'local')
    const botKey = botRefKey(bot)
    const home = makeFolder('home-cto', 'CTO', '/work/cto', { lastActivityAt: 500 })
    const worker1 = makeWorktree('repo::worker-1', 'repo-1', '/work/w1', { lastActivityAt: 500 })
    const repoIndex = buildMinimalSidebarRepoIndex([makeRepo('repo-1', 'Repo 1', '/work/repo-1')])
    const labels = {
      localDevice: 'Local',
      homeChat: 'Home chat',
      untitledChat: 'New chat',
      botHomeSummary: 'Bot home'
    }
    const activeSelection = {
      activeWorktreeId: null,
      activeWorkspaceExecutionHostId: null,
      selectedTabId: null,
      activeSessionId: null,
      activeSessionWorkspaceId: null,
      activeSessionHostId: null
    }
    const failedTopicChat: BotChatTreeChat = {
      chatId: 'topic-fail',
      title: 'Failed Topic',
      origin: 'side',
      live: 'idle',
      lastActiveAt: 500,
      unread: false,
      closed: false,
      running: [
        {
          key: 'w1',
          title: 'Worker 1',
          state: 'failed',
          startedAt: 400,
          settledAt: 500,
          worktreeId: worker1.id
        }
      ],
      runningTotal: 1,
      finished: [],
      finishedTotal: 0,
      failedTotal: 1
    }

    const projectAll = (input: {
      readonly workers: readonly Worktree[]
      readonly statusMap: ReadonlyMap<string, WorktreeStatus>
      readonly liveSnap: ReturnType<
        ReturnType<typeof createMinimalSidebarLiveBotCache>['getSnapshot']
      >
      readonly failedAtByWorktreeIdentity?: ReadonlyMap<string, number>
    }) => {
      const prefs = readMinimalSidebarPrefs()
      const settlement = { unsettledRows: prefs.unsettledRows, settledRows: prefs.settledRows }
      const previewByBotKey = buildHostScopedBotPreviewFacts({
        pairs: [{ bot, home }],
        statusWorkersByHome: [input.workers],
        statusByWorktreeIdentity: input.statusMap,
        repoIndex,
        failedAtByWorktreeIdentity: input.failedAtByWorktreeIdentity
      })
      const summaries = buildBotSummaries({
        orderedBots: [bot],
        botMetaSnapshot: '0:0:0',
        previewByBotKey,
        activeSelection,
        hostLabels: new Map(),
        localDeviceLabel: 'Local',
        offlineHostIds: new Set(),
        homeByBotKey: new Map([[botKey, home]]),
        ...(input.failedAtByWorktreeIdentity ? { siblingChatHomeKeys: new Set([botKey]) } : {}),
        now: 1_500
      })
      const botRows = assembleBotConversationRows({
        bots: summaries,
        homeByBotKey: new Map([[botKey, home]]),
        itemsByBotKey: new Map(),
        liveItemBotKeys: new Set(),
        botSeenCursorByBotKey: new Map(),
        botItemActivityMarks: {},
        chatsByBotKey: input.liveSnap.chatsByBotKey,
        liveChatBotKeys: input.liveSnap.liveChatBotKeys,
        active: activeSelection,
        labels,
        now: 1_500
      })
      const botView = buildBotViewGroups(summaries, botRows, {
        activeDevice: 'all',
        query: '',
        now: 1_500,
        settlement,
        persistedSettledBotChats: prefs.settledBotChats,
        freshChatBotKeys: input.liveSnap.freshChatBotKeys
      })
      const { visible } = buildDeviceDescriptors({
        environments: [],
        sshTargetLabels: new Map(),
        bots: summaries,
        worktrees: input.workers,
        repoIndex,
        hostLabels: new Map(),
        offlineHostIds: new Set(),
        localDeviceLabel: 'Local'
      })
      const pills = buildDevicePills(visible, [], 'All', 'All devices', settlement, botView.groups)
      const localPill = pills.find((p) => p.id === 'local')!
      const headerCounts = sumBotGroupStatusCounts(botView.groups)
      return { botRows, botView, group: botView.groups[0]!, localPill, headerCounts }
    }

    const liveCache = createMinimalSidebarLiveBotCache()
    liveCache.setChats(botKey, [failedTopicChat], true)
    const worker1Id = composeWorktreeHostIdentity('local', worker1.id)
    const statusFail1 = new Map<string, WorktreeStatus>([[worker1Id, 'failed']])

    // 1. Before settle (expanded): failed=1 everywhere.
    const before = projectAll({
      workers: [worker1],
      statusMap: statusFail1,
      liveSnap: liveCache.getSnapshot()
    })
    expect(before.botView.settledTopicChats).toHaveLength(0)
    expect(before.group.dotStatus).toBe('failed')
    expect(before.group.counts.failed).toBe(1)
    expect(before.localPill.counts.failed).toBe(1)
    expect(before.headerCounts.failed).toBe(1)

    // 2. Explicit settle while expanded: failed=0 everywhere.
    const topicRow = before.botRows.find((r) => r.id === `chat:${botKey}:topic-fail`)!
    expect(topicRow.status).toBe('failed')
    settleMinimalSidebarRow(topicRow.id, 1_000, new Set([topicRow.id]))
    const metaEntry = buildSettledBotChatMetaEntry(topicRow, 1_000)!
    recordMinimalSidebarSettledBotChats([metaEntry])

    const settledExpanded = projectAll({
      workers: [worker1],
      statusMap: statusFail1,
      liveSnap: liveCache.getSnapshot()
    })
    expect(settledExpanded.botView.settledTopicChats).toHaveLength(1)
    expect(settledExpanded.group.dotStatus).toBe('idle')
    expect(settledExpanded.group.counts.failed).toBe(0)
    expect(settledExpanded.localPill.counts.failed).toBe(0)
    expect(settledExpanded.headerCounts.failed).toBe(0)

    // 3. Only fold Bot (no new activity): failed MUST remain 0 across Bot dot, group, device pill, and header!
    liveCache.markChatsFolded(botKey)
    const settledFolded = projectAll({
      workers: [worker1],
      statusMap: statusFail1,
      liveSnap: liveCache.getSnapshot()
    })
    expect(settledFolded.botView.settledTopicChats).toHaveLength(1)
    expect(settledFolded.group.dotStatus).toBe('idle')
    expect(settledFolded.group.counts.failed).toBe(0)
    expect(settledFolded.localPill.counts.failed).toBe(0)
    expect(settledFolded.headerCounts.failed).toBe(0)

    // 4. Cold reload while still folded (empty liveCache, prefs re-decoded from localStorage): still 0 everywhere!
    resetMinimalSidebarPrefsForTest()
    const emptyCache = createMinimalSidebarLiveBotCache()
    const coldFolded = projectAll({
      workers: [worker1],
      statusMap: statusFail1,
      liveSnap: emptyCache.getSnapshot()
    })
    expect(coldFolded.botView.settledTopicChats).toHaveLength(1)
    expect(coldFolded.group.dotStatus).toBe('idle')
    expect(coldFolded.group.counts.failed).toBe(0)
    expect(coldFolded.localPill.counts.failed).toBe(0)
    expect(coldFolded.headerCounts.failed).toBe(0)

    // 5a. Newer failure on the same worker (lastActivityAt > settledAt) restores red!
    const worker1Refailed = makeWorktree('repo::worker-1', 'repo-1', '/work/w1', {
      lastActivityAt: 2_000
    })
    const refailed = projectAll({
      workers: [worker1Refailed],
      statusMap: statusFail1,
      liveSnap: liveCache.getSnapshot()
    })
    expect(refailed.group.dotStatus).toBe('failed')
    expect(refailed.group.counts.failed).toBe(1)
    expect(refailed.localPill.counts.failed).toBe(1)
    expect(refailed.headerCounts.failed).toBe(1)

    // 5b. Different worker fails after settledAt (even if worker1 was removed) restores red!
    const worker2 = makeWorktree('repo::worker-2', 'repo-1', '/work/w2', { lastActivityAt: 2_000 })
    const statusFail2 = new Map<string, WorktreeStatus>([
      [composeWorktreeHostIdentity('local', worker2.id), 'failed']
    ])
    const newWorkerFailed = projectAll({
      workers: [worker2],
      statusMap: statusFail2,
      liveSnap: liveCache.getSnapshot()
    })
    expect(newWorkerFailed.group.dotStatus).toBe('failed')
    expect(newWorkerFailed.group.counts.failed).toBe(1)
    expect(newWorkerFailed.localPill.counts.failed).toBe(1)
    expect(newWorkerFailed.headerCounts.failed).toBe(1)

    // 6. R5 folded retry with stale lastActivityAt=500: pane stateStartedAt>settledAt restores red (Home root & bound worker).
    const nowSpy = vi.spyOn(Date, 'now')
    const metaOpts = { structuredHostOwned: true, terminalResumeEligible: false } as const
    const { setAgentStatus, removeAgentStatus } = useAppStore.getState()
    useAppStore.setState({
      repos: [makeRepo('repo-1', 'Repo 1', '/work/repo-1')],
      worktreesByRepo: { 'repo-1': [worker1] },
      folderWorkspaces: [{ ...home, isUnread: true }]
    })
    for (const [withWorker, wtId, entityId, tabId] of [
      [false, 'folder:home-cto', 'topic-root-retry', 't-root'],
      [true, worker1.id, 'sess-w1-retry', 't-w1']
    ] as const) {
      window.localStorage.clear()
      resetMinimalSidebarPrefsForTest()
      const wtKey = composeWorktreeHostIdentity('local', wtId)
      const paneKey = chatPaneKey(entityId)
      const tab = makeStructuredChatTab({ id: tabId, worktreeId: wtId, entityId })
      useAppStore.setState({ unifiedTabsByWorktree: { [wtId]: [tab] } })
      settleMinimalSidebarRow(topicRow.id, 1_000, new Set([topicRow.id]))
      const meta = { ...metaEntry[1], settledFailedWorkerIds: withWorker ? [wtKey] : undefined }
      recordMinimalSidebarSettledBotChats([[topicRow.id, meta]])
      const selectFailedAt = createBotWorktreeFailedAtSelector([{ id: wtId, hostId: 'local' }])
      const setPane = (at: number, state: 'working' | 'done') => {
        nowSpy.mockReturnValue(at)
        const outcome = state === 'done' ? { outcome: 'failure' as const } : {}
        const mainAgent = { state, stateStartedAt: at, ...outcome }
        const payload = { state, agentType: 'codex' as const, prompt: 'retry', mainAgent }
        const timing = { updatedAt: at, stateStartedAt: at }
        setAgentStatus(paneKey, payload, 'Chat', timing, { tabId, worktreeId: wtId }, metaOpts)
      }
      const snap = () => {
        const res = projectAll({
          workers: withWorker ? [worker1] : [],
          statusMap: new Map([[wtKey, 'failed']]),
          liveSnap: emptyCache.getSnapshot(),
          failedAtByWorktreeIdentity: selectFailedAt(useAppStore.getState())
        })
        const { group: g, localPill: p, headerCounts: h } = res
        return [g.dotStatus, g.counts.failed, p.counts.failed, h.failed]
      }
      setPane(500, 'done')
      expect(snap()).toEqual(['idle', 0, 0, 0])
      setPane(2_000, 'working')
      setPane(3_000, 'done')
      expect(snap()).toEqual(['failed', 1, 1, 1])
      removeAgentStatus(paneKey)
    }
  })

  it('B27: phased cold start (both v3 with openSettledKeys and legacy v3 without it) preserves earliest paired Folder tab and late local Bot tab:true Topic without leaking back to main list', async () => {
    const repoA = makeRepo('repo-a', 'Repo A', '/work/repo-a', 'local')
    const wtA = makeWorktree('repo-a::main', 'repo-a', '/work/repo-a')
    const folderB = makeFolder('fw-b', 'Folder B', '/mac/folder-b', {
      executionHostId: 'runtime:mac',
      lastActivityAt: 40
    })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal runtime environment fixture.
    const macEnv = { id: 'mac', name: 'Mac' } as unknown as PublicKnownRuntimeEnvironment
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal structured chat Tab fixture.
    const folderBTab = {
      id: 'tab-folder-b',
      worktreeId: 'folder:fw-b',
      contentType: 'agent-session',
      entityId: 'sess-folder-b',
      label: 'Folder B Chat',
      executionHostId: 'runtime:mac',
      isPinned: false,
      createdAt: 40,
      lastFocusedAt: 40
    } as unknown as Tab
    const folderBKey = 'session:runtime:mac\u0000sess-folder-b'

    const seedPrefs = (targetKey: string, mode: 'v3' | 'legacy-v3'): void => {
      window.localStorage.clear()
      resetMinimalSidebarPrefsForTest()
      if (mode === 'v3') {
        const openSet = new Set([targetKey])
        settleMinimalSidebarRow(targetKey, 50, openSet)
        for (let idx = 0; idx < 200; idx += 1) {
          settleMinimalSidebarRow(`chat:local\u0000hist:h-${idx}`, 1_000 + idx, openSet)
        }
        return
      }
      const settledRows: Record<string, number> = { [targetKey]: 50 }
      for (let idx = 0; idx < 200; idx += 1) {
        settledRows[`chat:local\u0000hist:h-${idx}`] = 1_000 + idx
      }
      window.localStorage.setItem(
        MINIMAL_SIDEBAR_PREFS_KEY,
        JSON.stringify({
          version: 3,
          view: 'status',
          fuseProjectBots: true,
          activeDevice: 'all',
          folds: { archive: false, settledBotChats: false, inactiveBots: false },
          settledRows
        })
      )
      resetMinimalSidebarPrefsForTest()
    }

    for (const mode of ['v3', 'legacy-v3'] as const) {
      resetStore()
      seedPrefs(folderBKey, mode)

      let latestCtrl: ReturnType<typeof useMinimalSidebarController> | null = null
      function FolderPhasedProbe() {
        const rootRef = useRef<HTMLDivElement | null>(null)
        const searchRef = useRef<HTMLInputElement | null>(null)
        latestCtrl = useMinimalSidebarController(() => {}, rootRef, searchRef)
        return <div ref={rootRef} />
      }

      // 1. Empty cold start Frame 1.
      const mounted = render(<FolderPhasedProbe />)
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(readMinimalSidebarPrefs().settledRows[folderBKey]).toBe(50)

      // 2. Repo A + hydrationSucceeded=true + restored Folder B tab (Folder B catalog NOT arrived yet!).
      await act(async () => {
        useAppStore.setState({
          repos: [repoA],
          worktreesByRepo: { 'repo-a': [wtA] },
          folderWorkspaces: [],
          runtimeEnvironments: [macEnv],
          unifiedTabsByWorktree: { 'folder:fw-b': [folderBTab] },
          hydrationSucceeded: true
        })
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(readMinimalSidebarPrefs().settledRows[folderBKey]).toBe(50)

      // Settling a local Repo A row during phased startup must also keep Folder B's protected key intact.
      await act(async () => {
        settleMinimalSidebarRow(
          'session:local\u0000repo-a-s1',
          2_000,
          new Set(['session:local\u0000repo-a-s1'])
        )
        await Promise.resolve()
      })
      expect(readMinimalSidebarPrefs().settledRows[folderBKey]).toBe(50)

      // 3. Folder B catalog arrives: session stays in settledRows and does NOT leak back to main list.
      await act(async () => {
        useAppStore.setState({ folderWorkspaces: [folderB] })
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(readMinimalSidebarPrefs().settledRows[folderBKey]).toBe(50)
      expect(latestCtrl!.projectTree.settledRows.map((r) => r.sessionId)).toContain('sess-folder-b')
      expect(
        latestCtrl!.projectTree.projects.flatMap((p) => p.sessions).map((r) => r.sessionId)
      ).not.toContain('sess-folder-b')
      mounted.unmount()
    }

    // 4. Independent local Bot control: late-arriving tab:true Topic stays settled in BOTH formats.
    const bot = makeBot('cto', 'local')
    const botKey = botRefKey(bot)
    const botHome = makeFolder('home-cto', 'CTO', '/work/cto')
    const botTopicKey = `chat:${botKey}:topic-open`

    for (const mode of ['v3', 'legacy-v3'] as const) {
      resetStore()
      mockBotsState.bots = []
      mockBotsState.homes = []
      seedPrefs(botTopicKey, mode)
      setMinimalSidebarView('bots')

      let latestCtrl: ReturnType<typeof useMinimalSidebarController> | null = null
      function BotPhasedProbe() {
        const rootRef = useRef<HTMLDivElement | null>(null)
        const searchRef = useRef<HTMLInputElement | null>(null)
        latestCtrl = useMinimalSidebarController(() => {}, rootRef, searchRef)
        return <div ref={rootRef} />
      }

      const mounted = render(<BotPhasedProbe />)
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(readMinimalSidebarPrefs().settledRows[botTopicKey]).toBe(50)

      // Repo A + Bot + hydrationSucceeded=true BEFORE Bot chatTree lands.
      mockBotsState.bots = [bot]
      mockBotsState.homes = [botHome]
      await act(async () => {
        useAppStore.setState({
          repos: [repoA],
          worktreesByRepo: { 'repo-a': [wtA] },
          hydrationSucceeded: true
        })
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(readMinimalSidebarPrefs().settledRows[botTopicKey]).toBe(50)

      // Bot chatTree lands with tab:true Topic: stays in settledTopicChats, never leaks to main topicRows.
      const openTopicChat: BotChatTreeChat = {
        chatId: 'topic-open',
        title: 'Open Settled Topic',
        origin: 'side',
        live: 'idle',
        lastActiveAt: 40,
        unread: false,
        closed: false,
        tab: true,
        running: [],
        runningTotal: 0,
        finished: [],
        finishedTotal: 0,
        failedTotal: 0
      }
      await act(async () => {
        latestCtrl!.liveCache.setChats(botKey, [openTopicChat], true)
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(readMinimalSidebarPrefs().settledRows[botTopicKey]).toBe(50)
      expect(latestCtrl!.botView.settledTopicChats.map((r) => r.id)).toContain(botTopicKey)
      expect(latestCtrl!.botView.groups[0]?.topicRows).toHaveLength(0)

      // Once fresh chatTree confirms closed=true && !tab, targeted cleanup removes only that key from openSettledKeys.
      await act(async () => {
        latestCtrl!.liveCache.setChats(
          botKey,
          [{ ...openTopicChat, closed: true, closedAt: 60, tab: false }],
          true
        )
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(readMinimalSidebarPrefs().openSettledKeys).not.toContain(botTopicKey)
      mounted.unmount()
    }
  })
})
