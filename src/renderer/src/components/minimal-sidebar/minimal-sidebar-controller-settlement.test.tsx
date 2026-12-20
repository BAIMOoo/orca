// @vitest-environment happy-dom
import { useEffect, useLayoutEffect, useRef } from 'react'
import { act, render, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { botRefKey } from '@/lib/bot-hosts'
import { useAppStore } from '@/store/index'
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
import type { Repo } from '../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../shared/worktree/types'
import {
  MINIMAL_SIDEBAR_PREFS_KEY,
  flushMinimalSidebarPrefsPersist,
  readMinimalSidebarPrefs,
  recordMinimalSidebarSettledBotChats,
  resetMinimalSidebarPrefsForTest,
  selectMinimalSidebarDevice,
  setMinimalSidebarView,
  settleMinimalSidebarRow,
  toggleMinimalSidebarSectionFold
} from './minimal-sidebar-prefs'
import type { PublicKnownRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import { useMinimalSidebarController } from './use-minimal-sidebar-controller'
import { buildDevicePills } from './minimal-sidebar-devices'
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
function makeClosedTopicChat(index: number, closedAt: number): BotChatTreeChat {
  return {
    chatId: `topic-${index}`,
    title: `Settled Topic ${index}`,
    origin: 'side',
    live: 'idle',
    lastActiveAt: closedAt,
    unread: false,
    closed: true,
    closedAt,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0
  }
}
function makeVaultSession(
  overrides: Partial<AiVaultSession> & { sessionId: string }
): AiVaultSession {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal AiVaultSession fixture.
  return {
    id: `v:${overrides.sessionId}`,
    agent: 'claude',
    title: `Title ${overrides.sessionId}`,
    cwd: '/work/orca',
    filePath: `/vault/${overrides.sessionId}.jsonl`,
    executionHostId: 'local',
    messageCount: 2,
    previewMessages: [{ role: 'user', text: 'hello' }],
    queuedMessageCount: 0,
    subagentTranscriptCount: 0,
    resumeCommand: `claude --resume ${overrides.sessionId}`,
    subagent: null,
    updatedAt: new Date(5_000).toISOString(),
    modifiedAt: new Date(5_000).toISOString(),
    ...overrides
  } as unknown as AiVaultSession
}
function useController() {
  const root = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  return useMinimalSidebarController(() => {}, root, search)
}

function resetStoreForControllerTest(): void {
  const statuses = useAppStore.getState().agentStatusByPaneKey
  useAppStore.setState({
    agentStatusByPaneKey: statuses.replace(Array.from(statuses.keys(), (key) => [key, null])),
    unreadAgentCompletionPanes: {},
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
describe('minimal-sidebar controller settlement', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    resetMinimalSidebarPrefsForTest()
    resetStoreForControllerTest()
    mockBotsState.enabled = true
    mockBotsState.bots = []
    mockBotsState.homes = []
    setWindowApi({
      ssh: { listTargets: vi.fn(() => Promise.resolve([])) },
      aiVault: {
        listSessions: vi.fn(() => Promise.resolve({ sessions: [], issues: [], scannedAt: '' })),
        deleteSession: vi.fn(() => Promise.resolve({ outcome: 'deleted' }))
      }
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    window.localStorage.clear()
    resetMinimalSidebarPrefsForTest()
    resetStoreForControllerTest()
  })

  it('P0: real controller renders 200 and 201 settled Bot Topics without a render loop and preserves a stable prefs snapshot', async () => {
    const bot = makeBot('cto', 'local')
    const home = makeFolder('home-cto', 'CTO', '/work/cto')
    const botKey = botRefKey(bot)
    mockBotsState.bots = [bot]
    mockBotsState.homes = [home]

    const runControllerCase = async (topicCount: number) => {
      window.localStorage.clear()
      resetMinimalSidebarPrefsForTest()
      setMinimalSidebarView('bots')
      const chats = Array.from({ length: topicCount }, (_, idx) =>
        makeClosedTopicChat(idx, 10_000 + idx)
      )
      let latestSettledCount = 0

      function Probe() {
        const rootRef = useRef<HTMLDivElement | null>(null)
        const searchRef = useRef<HTMLInputElement | null>(null)
        const controller = useMinimalSidebarController(() => {}, rootRef, searchRef)
        latestSettledCount = controller.botView.settledTopicChats.length
        useEffect(() => {
          controller.liveCache.setChats(botKey, chats, true)
        }, [controller.liveCache])
        return <div ref={rootRef} />
      }

      const view = render(<Probe />)
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })
      view.unmount()
      return {
        drawerCount: latestSettledCount,
        persistedCount: Object.keys(readMinimalSidebarPrefs().settledBotChats).length
      }
    }

    const control200 = await runControllerCase(200)
    expect(control200.drawerCount).toBe(200)
    expect(control200.persistedCount).toBe(200)

    const overflow201 = await runControllerCase(201)
    expect(overflow201.drawerCount).toBe(201)
    expect(overflow201.persistedCount).toBe(200)

    // Repeating identical 201 entries must not publish a new snapshot or touch localStorage.
    const snapshotBefore = readMinimalSidebarPrefs()
    const entries201 = Array.from(
      { length: 201 },
      (_, idx) =>
        [
          `chat:${botKey}:topic-${idx}`,
          {
            chatId: `topic-${idx}`,
            botKey,
            botId: bot.id,
            botName: bot.name,
            hostId: 'local' as const,
            title: `Settled Topic ${idx}`,
            origin: 'side' as const,
            path: '/work/cto',
            settledAt: 10_000 + idx
          }
        ] as const
    )
    recordMinimalSidebarSettledBotChats(entries201)
    expect(readMinimalSidebarPrefs()).toBe(snapshotBefore)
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
      resetStoreForControllerTest()
      seedPrefs(folderBKey, mode)
      const mounted = renderHook(useController)
      await act(async () => {})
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
      expect(mounted.result.current.projectTree.settledRows.map((r) => r.sessionId)).toContain(
        'sess-folder-b'
      )
      expect(
        mounted.result.current.projectTree.projects
          .flatMap((p) => p.sessions)
          .map((r) => r.sessionId)
      ).not.toContain('sess-folder-b')
      mounted.unmount()
    }

    // 4. Independent local Bot control: late-arriving tab:true Topic stays settled in BOTH formats.
    const bot = makeBot('cto', 'local')
    const botKey = botRefKey(bot)
    const botHome = makeFolder('home-cto', 'CTO', '/work/cto')
    const botTopicKey = `chat:${botKey}:topic-open`

    for (const mode of ['v3', 'legacy-v3'] as const) {
      resetStoreForControllerTest()
      mockBotsState.bots = []
      mockBotsState.homes = []
      seedPrefs(botTopicKey, mode)
      setMinimalSidebarView('bots')
      const mounted = renderHook(useController)
      await act(async () => {})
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
        mounted.result.current.liveCache.setChats(botKey, [openTopicChat], true)
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(readMinimalSidebarPrefs().settledRows[botTopicKey]).toBe(50)
      expect(mounted.result.current.botView.settledTopicChats.map((r) => r.id)).toContain(
        botTopicKey
      )
      expect(mounted.result.current.botView.groups[0]?.topicRows).toHaveLength(0)

      // Once fresh chatTree confirms closed=true && !tab, targeted cleanup removes only that key from openSettledKeys.
      await act(async () => {
        mounted.result.current.liveCache.setChats(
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
  it('externally deleted Bot Topic is hidden and pruned from persisted settledBotChats once a fresh live chatTree lands', async () => {
    const bot = makeBot('cto', 'local')
    const home = makeFolder('home-cto', 'CTO', '/work/cto')
    const botKey = botRefKey(bot)
    mockBotsState.bots = [bot]
    mockBotsState.homes = [home]

    const deletedKey = `chat:${botKey}:deleted-externally`
    const keptKey = `chat:${botKey}:still-here`
    const metaBase = {
      botKey,
      botId: bot.id,
      botName: bot.name,
      hostId: 'local' as const,
      origin: 'side' as const
    }
    recordMinimalSidebarSettledBotChats([
      [
        deletedKey,
        { ...metaBase, chatId: 'deleted-externally', title: 'Deleted Externally', settledAt: 9_000 }
      ],
      [keptKey, { ...metaBase, chatId: 'still-here', title: 'Still Here', settledAt: 8_000 }]
    ])
    setMinimalSidebarView('bots')

    let settledTitles: string[] = []
    function FreshTreeProbe() {
      const rootRef = useRef<HTMLDivElement | null>(null)
      const searchRef = useRef<HTMLInputElement | null>(null)
      const controller = useMinimalSidebarController(() => {}, rootRef, searchRef)
      settledTitles = controller.botView.settledTopicChats.map((row) => row.title)
      useEffect(() => {
        controller.liveCache.setChats(
          botKey,
          [{ ...makeClosedTopicChat(1, 8_000), chatId: 'still-here', title: 'Still Here' }],
          true
        )
      }, [controller.liveCache])
      return <div ref={rootRef} />
    }

    const mounted = render(<FreshTreeProbe />)
    await vi.waitFor(() => {
      expect(readMinimalSidebarPrefs().settledBotChats[deletedKey]).toBeUndefined()
    })
    expect(settledTitles).toEqual(['Still Here'])
    expect(readMinimalSidebarPrefs().settledBotChats[keptKey]).toBeDefined()
    mounted.unmount()
  })

  it('scans the local archive when the saved paired device was removed', async () => {
    const localRepo = makeRepo('repo-local', 'Local Repo', '/work/local-only', 'local')
    const localWt = makeWorktree('repo-local::main', 'repo-local', '/work/local-only')
    useAppStore.setState({
      repos: [localRepo],
      worktreesByRepo: { 'repo-local': [localWt] },
      folderWorkspaces: [],
      projectGroups: [],
      runtimeEnvironments: [],
      hydrationSucceeded: true
    })
    selectMinimalSidebarDevice('runtime:removed-mac')
    toggleMinimalSidebarSectionFold('archive')

    const listVault = (args: AiVaultListArgs): Promise<AiVaultListResult> =>
      Promise.resolve({
        sessions:
          args.executionHostScope === 'all' && args.scopePaths?.includes('/work/local-only')
            ? [
                makeVaultSession({
                  sessionId: 'local-hist-1',
                  cwd: '/work/local-only',
                  resumeCommand: 'claude --resume local-hist-1'
                })
              ]
            : [],
        issues: [],
        scannedAt: new Date(10_000).toISOString()
      })
    setWindowApi({
      ssh: { listTargets: vi.fn(() => Promise.resolve([])) },
      aiVault: { listSessions: listVault }
    })

    const mounted = renderHook(useController)
    await vi.waitFor(() => {
      expect(mounted.result.current.projectTree.settledRows.map((row) => row.sessionId)).toEqual([
        'local-hist-1'
      ])
    })
    expect(mounted.result.current.effectiveDevice).toBe('all')
    mounted.unmount()
  })

  it('keeps a new failure visible after an open settled session resurfaces', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(20_500)
    const repo = makeRepo('personal', 'Personal', '/work/personal')
    const workspace = makeWorktree('personal::main', repo.id, repo.path)
    const tab: Tab = {
      id: 'pinned-tab',
      worktreeId: workspace.id,
      contentType: 'agent-session',
      entityId: 'pinned-chat',
      groupId: 'personal-group',
      label: 'Pinned chat',
      customLabel: null,
      color: null,
      sortOrder: 0,
      isPinned: true,
      createdAt: 100,
      lastFocusedAt: 100
    }
    const key = 'session:local\u0000pinned-chat'
    const paneKey = chatPaneKey(tab.entityId)
    useAppStore.setState({
      repos: [repo],
      worktreesByRepo: { [repo.id]: [workspace] },
      unifiedTabsByWorktree: { [workspace.id]: [tab] },
      hydrationSucceeded: true
    })
    settleMinimalSidebarRow(key, 15_000, new Set([key]), { activityEventAt: 10_000 })

    const activeStatus = ({ projectTree }: ReturnType<typeof useController>) =>
      projectTree.personalProjectSessions.find((row) => row.sessionId === tab.entityId)?.status
    const statusesBeforeArchiveSync: string[] = []
    const { result, unmount } = renderHook(() => {
      const controller = useController()
      const status = activeStatus(controller)
      const settledAt = controller.prefs.settledRows[key]
      useLayoutEffect(() => {
        if (status && settledAt !== undefined) {
          statusesBeforeArchiveSync.push(status)
        }
      }, [settledAt, status])
      return controller
    })
    expect(result.current.projectTree.settledRows.map((row) => row.sessionId)).toEqual([
      tab.entityId
    ])

    act(() => {
      useAppStore.setState((state) => ({
        agentStatusByPaneKey: state.agentStatusByPaneKey.replace([
          [
            paneKey,
            {
              paneKey,
              state: 'done',
              updatedAt: 20_000,
              stateStartedAt: 20_000,
              stateHistory: [],
              prompt: '',
              mainAgent: { state: 'done', outcome: 'failure', stateStartedAt: 20_000 }
            }
          ]
        ])
      }))
    })

    unmount()
    expect(statusesBeforeArchiveSync).toContain('failed')
    expect(activeStatus(result.current)).toBe('failed')
    expect(result.current.prefs.settledRows[key]).toBeUndefined()
  })

  it('counts personal completions in Sessions and device totals without inflating Bots', () => {
    const repo = makeRepo('personal', 'Personal', '/work/personal')
    const workspace = makeWorktree('personal::main', repo.id, repo.path)
    const tab: Tab = {
      id: 'personal-tab',
      worktreeId: workspace.id,
      contentType: 'agent-session',
      entityId: 'personal-turn',
      groupId: 'personal-group',
      label: 'Personal chat',
      customLabel: null,
      color: null,
      sortOrder: 0,
      isPinned: false,
      createdAt: 100,
      lastFocusedAt: 100
    }
    useAppStore.setState({
      repos: [repo],
      worktreesByRepo: { [repo.id]: [workspace] },
      unifiedTabsByWorktree: { [workspace.id]: [tab] },
      hydrationSucceeded: true
    })
    window.localStorage.setItem(
      MINIMAL_SIDEBAR_PREFS_KEY,
      JSON.stringify({
        version: 4,
        readLedger: {
          'session:local\u0000personal-turn': { versions: { turn: { at: 100, unread: true } } }
        }
      })
    )
    const mounted = renderHook(useController)
    const { scopedSessionCounts, scopedBotCounts, scopedCounts, devices, projectTree } =
      mounted.result.current
    expect(scopedSessionCounts.doneUnread).toBe(1)
    expect(scopedCounts.doneUnread).toBe(1)
    expect(scopedBotCounts).toMatchObject({ doneUnread: 0, urgent: 0 })
    expect(devices.find(({ id }) => id === 'local')?.counts.doneUnread).toBe(1)
    expect(
      buildDevicePills(
        [],
        projectTree.personalProjectSessions,
        'All',
        'All devices',
        undefined,
        undefined,
        new Map()
      )[0]?.counts.doneUnread
    ).toBe(0)
  })

  it('latches a loaded Topic completion before a batched native acknowledgement', () => {
    const bot = makeBot('native-root')
    const key = botRefKey(bot)
    const paneKey = chatPaneKey('topic-1')
    const topicKey = `chat:${key}:topic-1`
    mockBotsState.bots = [bot]
    mockBotsState.homes = [makeFolder(bot.folderWorkspaceId, bot.name, '/work/bot')]
    const mounted = renderHook(useController)
    act(() => {
      mounted.result.current.liveCache.setChats(
        key,
        [{ ...makeClosedTopicChat(1, 100), closed: false, closedAt: undefined, tab: true }],
        true
      )
    })
    const done = {
      paneKey,
      state: 'done' as const,
      updatedAt: 200,
      stateStartedAt: 200,
      stateHistory: [],
      prompt: '',
      mainAgent: { state: 'done' as const, outcome: 'success' as const, stateStartedAt: 200 }
    }
    act(() => {
      useAppStore.setState((state) => ({
        agentStatusByPaneKey: state.agentStatusByPaneKey.replace([
          [paneKey, { ...done, state: 'working', stateStartedAt: 100, mainAgent: undefined }]
        ])
      }))
      useAppStore.setState((state) => ({
        agentStatusByPaneKey: state.agentStatusByPaneKey.replace([[paneKey, done]])
      }))
    })
    expect(readMinimalSidebarPrefs().readLedger?.[topicKey]?.versions.turn).toMatchObject({
      at: 200,
      unread: true
    })
    expect(mounted.result.current.scopedBotCounts.doneUnread).toBe(1)
  })

  it('shares the local green count across views and resurfaces a no-tab Topic after a new reply', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(20_000)
    const bot = makeBot('read-ledger')
    const key = botRefKey(bot)
    mockBotsState.bots = [bot]
    mockBotsState.homes = [makeFolder(bot.folderWorkspaceId, bot.name, '/work/bot')]
    const mounted = renderHook(useController)
    const ctl = () => mounted.result.current
    const paneKey = chatPaneKey('topic-1')
    const turn = {
      ...makeClosedTopicChat(1, 100),
      closed: false,
      closedAt: undefined,
      tab: true,
      unread: true,
      turnDone: { paneKey, at: 100 }
    }
    const update = (chat: BotChatTreeChat) => act(() => ctl().liveCache.setChats(key, [chat], true))
    const counts = () => [
      ctl().doneUnreadCount,
      ctl().scopedSessionCounts.doneUnread,
      ctl().scopedBotCounts.doneUnread,
      ctl().scopedCounts.doneUnread,
      ctl().devices.find((device) => device.id === 'local')?.counts.doneUnread
    ]
    const topic = () => ctl().botView.groups[0]?.topicRows[0]

    update(turn)
    expect(counts()).toEqual([1, 1, 1, 1, 1])
    update({ ...turn, unread: false, lastActiveAt: 10_000 })
    expect(counts()).toEqual([1, 1, 1, 1, 1])

    const green = topic()
    if (!green) {
      throw new Error('Expected the active Topic')
    }
    act(() => expect(ctl().markRowRead(green)).toBe(true))
    expect(counts()).toEqual([0, 0, 0, 0, 0])
    const gray = topic()
    if (!gray) {
      throw new Error('Expected the read Topic in the active list')
    }
    expect(gray).toMatchObject({ status: 'idle', unread: false, canMarkUnread: true })
    act(() => expect(ctl().markRowUnread(gray)).toBe(true))
    expect(counts()).toEqual([1, 1, 1, 1, 1])

    update({ ...turn, tab: false, unread: false })
    expect(ctl().botView.settledTopicChats[0]?.settledState).toBe('settled')
    expect(counts()).toEqual([0, 0, 0, 0, 0])
    update({ ...turn, tab: true, unread: false })
    expect(ctl().botView.settledTopicChats[0]?.settledState).toBe('settled')
    const future = 30_000
    const replying = { ...turn, live: 'replying' as const, tab: false, lastActiveAt: future }
    update(replying)
    expect(topic()?.status).toBe('working')
    flushMinimalSidebarPrefsPersist()
    resetMinimalSidebarPrefsForTest()
    const completed = {
      ...replying,
      live: 'idle' as const,
      unread: false,
      lastActiveAt: future + 1,
      turnDone: { paneKey, at: future + 1 }
    }
    update(completed)
    expect(topic()).toMatchObject({ status: 'done_unread', unread: true })
    expect(counts()).toEqual([1, 1, 1, 1, 1])

    update({ ...completed, tab: true })
    update(completed)
    update({ ...turn, tab: false })
    expect(counts()).toEqual([0, 0, 0, 0, 0])
    expect(ctl().botView.settledTopicChats[0]?.settledState).toBe('settled')

    update({ ...completed, lastActiveAt: future + 2, turnDone: { paneKey, at: future + 2 } })
    expect(counts()).toEqual([1, 1, 1, 1, 1])
  })
})
