// @vitest-environment happy-dom
import { useEffect, useRef } from 'react'
import { act, render, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { botRefKey } from '@/lib/bot-hosts'
import { useAppStore } from '@/store/index'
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
import { buildBotViewGroups } from './minimal-sidebar-bot-groups'
import { openMinimalSidebarClosedSession } from './minimal-sidebar-closed-session-resume'
import {
  buildDeviceDescriptors,
  buildDevicePills,
  buildMinimalSidebarRepoIndex
} from './minimal-sidebar-devices'
import { parseMinimalSidebarPrefs } from './minimal-sidebar-prefs-codec'
import {
  MINIMAL_SIDEBAR_PREFS_KEY,
  readMinimalSidebarPrefs,
  recordMinimalSidebarClosedSessions,
  recordMinimalSidebarSettledBotChats,
  resetMinimalSidebarPrefsForTest,
  selectMinimalSidebarDevice,
  setMinimalSidebarView,
  settleMinimalSidebarRow,
  toggleMinimalSidebarSectionFold
} from './minimal-sidebar-prefs'
import type { MinimalSidebarProjectDescriptor } from './minimal-sidebar-project-catalog'
import type {
  MinimalSidebarBotSummary,
  MinimalSidebarClosedSession,
  MinimalSidebarRow
} from './minimal-sidebar-types'
import { deleteTerminalAiVaultRecord } from './minimal-sidebar-vault-reconciliation'
import { useMinimalSidebarAiVaultClosedSessions } from './use-minimal-sidebar-ai-vault-sessions'
import { useMinimalSidebarController } from './use-minimal-sidebar-controller'

const {
  activateAndRevealWorkspaceSpy,
  activateAiVaultStructuredSessionSpy,
  launchAiVaultSessionInNewTabSpy,
  notifyAiVaultSessionQueuedSpy,
  toastErrorSpy,
  mockBotsState
} = vi.hoisted(() => {
  const state: { enabled: boolean; bots: Bot[]; homes: FolderWorkspace[] } = {
    enabled: true,
    bots: [],
    homes: []
  }
  return {
    activateAndRevealWorkspaceSpy: vi.fn(() => true),
    activateAiVaultStructuredSessionSpy: vi.fn(() => Promise.resolve(true)),
    launchAiVaultSessionInNewTabSpy: vi.fn(() => ({
      tabId: 'tab-new',
      runtimeLaunch: Promise.resolve({ status: 'created' as const })
    })),
    notifyAiVaultSessionQueuedSpy: vi.fn(),
    toastErrorSpy: vi.fn(),
    mockBotsState: state
  }
})

vi.mock('sonner', () => ({
  toast: { error: toastErrorSpy, info: vi.fn(), success: vi.fn() }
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

vi.mock('@/lib/workspace/activation/worktree-activation', () => ({
  activateAndRevealWorkspace: activateAndRevealWorkspaceSpy
}))

vi.mock('@/lib/agent-session/open/activate-ai-vault-structured-session', () => ({
  activateAiVaultStructuredSession: activateAiVaultStructuredSessionSpy
}))

vi.mock('@/lib/agent-session/resume/history/launch-ai-vault-session', () => ({
  launchAiVaultSessionInNewTab: launchAiVaultSessionInNewTabSpy
}))

vi.mock(
  '@/components/right-sidebar/ai-vault/session-actions/ai-vault-session-launch-feedback',
  () => ({
    notifyAiVaultSessionQueued: notifyAiVaultSessionQueuedSpy
  })
)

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
    agent: 'claude',
    createdAt: 100
  } as unknown as Bot
}

function makeFolder(id: string, name: string, folderPath: string): FolderWorkspace {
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
    updatedAt: 100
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

function makeWorktree(id: string, repoId: string, path: string): Worktree {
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
    lastActivityAt: 100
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

function resetStoreForControllerTest(): void {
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

describe('minimal-sidebar T6-A R3 regressions (P0, B5, B6, B7, N2, B17, B27, deleted Bot Topics)', () => {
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
    window.localStorage.clear()
    resetMinimalSidebarPrefsForTest()
    resetStoreForControllerTest()
  })

  it('P0: real controller renders 200 and 201 settled Bot Topics with bounded renders, shows 201 in drawer, caches 200, and stops writing on identical input', async () => {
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
      let renderCount = 0
      let latestSettledCount = 0

      function Probe() {
        renderCount += 1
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
        renderCount,
        drawerCount: latestSettledCount,
        persistedCount: Object.keys(readMinimalSidebarPrefs().settledBotChats).length
      }
    }

    const control200 = await runControllerCase(200)
    expect(control200.drawerCount).toBe(200)
    expect(control200.persistedCount).toBe(200)
    expect(control200.renderCount).toBeLessThanOrEqual(4)

    const overflow201 = await runControllerCase(201)
    expect(overflow201.drawerCount).toBe(201)
    expect(overflow201.persistedCount).toBe(200)
    expect(overflow201.renderCount).toBeLessThanOrEqual(4)

    // Repeating identical 201 entries must not publish a new snapshot or touch localStorage.
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')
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
    expect(setItemSpy).not.toHaveBeenCalled()
    expect(readMinimalSidebarPrefs()).toBe(snapshotBefore)
  })

  it('B5: missing CLI resumeCommand on Vault read failure or miss preserves closed session and never calls onOpened; delete returns false on read failure', async () => {
    const readFailureResult: AiVaultListResult = {
      sessions: [],
      issues: [
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal AiVaultScanIssue fixture.
        {
          agent: 'codex',
          kind: 'host',
          path: '/work/orca',
          message: 'Vault read failed'
        } as unknown as AiVaultListResult['issues'][number]
      ],
      scannedAt: ''
    }
    const listSessionsSpy = vi.fn(() => Promise.resolve(readFailureResult))
    const deleteSessionSpy = vi.fn(() => Promise.resolve({ outcome: 'deleted' }))
    setWindowApi({
      aiVault: { listSessions: listSessionsSpy, deleteSession: deleteSessionSpy }
    })

    const closedKey = 'session:local\u0000cli-missing-cmd'
    recordMinimalSidebarClosedSessions([
      [
        closedKey,
        makeClosedSession('cli-missing-cmd', '/work/orca', 5_000, {
          providerSessionId: 'cli-missing-cmd',
          agent: 'codex',
          isStructuredChat: false
        })
      ]
    ])

    const onOpened = vi.fn()
    const onAfterOpen = vi.fn()
    const onCancelled = vi.fn()
    openMinimalSidebarClosedSession(
      {
        kind: 'closed_session',
        sessionId: 'cli-missing-cmd',
        providerSessionId: 'cli-missing-cmd',
        workspaceId: 'repo::main',
        hostId: 'local',
        agent: 'codex',
        isStructuredChat: false,
        cwd: '/work/orca'
      },
      onAfterOpen,
      onOpened,
      onCancelled
    )
    await vi.waitFor(() => {
      expect(onCancelled).toHaveBeenCalledTimes(1)
    })
    expect(activateAndRevealWorkspaceSpy).not.toHaveBeenCalled()
    expect(launchAiVaultSessionInNewTabSpy).not.toHaveBeenCalled()
    expect(activateAiVaultStructuredSessionSpy).not.toHaveBeenCalled()
    expect(onOpened).not.toHaveBeenCalled()
    expect(onAfterOpen).not.toHaveBeenCalled()
    expect(readMinimalSidebarPrefs().closedSessions[closedKey]).toBeDefined()

    // Delete with the same read-failure result OR rejection must return false and never call deleteSession.
    const deletedOnIssue = await deleteTerminalAiVaultRecord({
      sessionId: 'cli-missing-cmd',
      providerSessionId: 'cli-missing-cmd',
      hostId: 'local',
      path: '/work/orca',
      agent: 'codex'
    })
    expect(deletedOnIssue).toBe(false)
    expect(deleteSessionSpy).not.toHaveBeenCalled()

    listSessionsSpy.mockRejectedValueOnce(new Error('IPC down'))
    const deletedOnReject = await deleteTerminalAiVaultRecord({
      sessionId: 'cli-missing-cmd',
      providerSessionId: 'cli-missing-cmd',
      hostId: 'local',
      path: '/work/orca',
      agent: 'codex'
    })
    expect(deletedOnReject).toBe(false)
    expect(deleteSessionSpy).not.toHaveBeenCalled()
  })

  it('B6: scans all 513 workspace paths across 9 <=64-path chunks and falls back stale removed prefs.activeDevice to all before querying Vault', async () => {
    const projects513 = Array.from({ length: 513 }, (_, idx) =>
      makeProjectDescriptor(`proj-${idx}`, `/work/proj-${idx}`, 'local')
    )
    const seenPaths = new Set<string>()
    const listSessionsSpy = vi.fn((args: AiVaultListArgs): Promise<AiVaultListResult> => {
      for (const scopePath of args.scopePaths ?? []) {
        seenPaths.add(scopePath)
      }
      const includes513 = (args.scopePaths ?? []).includes('/work/proj-512')
      return Promise.resolve({
        sessions: includes513
          ? [
              makeVaultSession({
                sessionId: 'sess-513',
                cwd: '/work/proj-512',
                resumeCommand: 'claude --resume sess-513'
              })
            ]
          : [],
        issues: [],
        scannedAt: new Date(10_000).toISOString()
      })
    })
    setWindowApi({ aiVault: { listSessions: listSessionsSpy } })

    const emptyDeleted = new Set<string>()
    const { result, unmount } = renderHook(() =>
      useMinimalSidebarAiVaultClosedSessions({
        enabled: true,
        activeDevice: 'all',
        projects: projects513,
        deletedSessionKeys: emptyDeleted
      })
    )
    await vi.waitFor(() => {
      expect(listSessionsSpy).toHaveBeenCalledTimes(9)
    })
    expect(seenPaths.size).toBe(513)
    expect(seenPaths.has('/work/proj-64')).toBe(true)
    expect(seenPaths.has('/work/proj-512')).toBe(true)
    await vi.waitFor(() => {
      expect(result.current.vaultSessions.map((s) => s.sessionId)).toEqual(['sess-513'])
    })
    unmount()

    // Stale removed paired device persisted in prefs.activeDevice must fall back to 'all' for Vault queries in real controller.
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

    const controllerListSpy = vi.fn((): Promise<AiVaultListResult> =>
      Promise.resolve({
        sessions: [
          makeVaultSession({
            sessionId: 'local-hist-1',
            cwd: '/work/local-only',
            resumeCommand: 'claude --resume local-hist-1'
          })
        ],
        issues: [],
        scannedAt: new Date(10_000).toISOString()
      })
    )
    setWindowApi({
      ssh: { listTargets: vi.fn(() => Promise.resolve([])) },
      aiVault: { listSessions: controllerListSpy }
    })

    let effectiveDevice: string = ''
    let settledSessionIds: string[] = []
    function ControllerProbe() {
      const rootRef = useRef<HTMLDivElement | null>(null)
      const searchRef = useRef<HTMLInputElement | null>(null)
      const controller = useMinimalSidebarController(() => {}, rootRef, searchRef)
      effectiveDevice = controller.effectiveDevice
      settledSessionIds = controller.projectTree.settledRows.map((row) => row.sessionId ?? '')
      return <div ref={rootRef} />
    }
    const mounted = render(<ControllerProbe />)
    await vi.waitFor(() => {
      expect(controllerListSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          executionHostScope: 'all',
          scopePaths: ['/work/local-only'],
          scopeOnly: true
        })
      )
    })
    await vi.waitFor(() => {
      expect(settledSessionIds).toContain('local-hist-1')
    })
    expect(effectiveDevice).toBe('all')
    mounted.unmount()
  })

  it('N2 + B7: preserves unloaded Folder B during cold-start Repo A scan, and accurately identifies both newer & older externally deleted sessions alongside 201 live records', async () => {
    const repoA = makeProjectDescriptor('repo-a', '/work/repo-a', 'local')
    const repoADeletedKey = 'session:local\u0000repo-a-gone'
    const folderBKeepKey = 'session:local\u0000folder-b-unloaded'
    const storedPartial: Record<string, MinimalSidebarClosedSession> = {
      [repoADeletedKey]: makeClosedSession('repo-a-gone', '/work/repo-a', 4_000, {
        workspaceId: 'repo-a::main',
        projectKey: repoA.projectKey,
        projectName: 'repo-a'
      }),
      [folderBKeepKey]: makeClosedSession('folder-b-unloaded', '/work/folder-b', 4_000, {
        workspaceId: 'folder:fw-b',
        projectKey: 'folder:local\u0000fw-b',
        projectName: 'Folder B'
      })
    }
    recordMinimalSidebarClosedSessions(Object.entries(storedPartial))

    const partialListSpy = vi.fn((): Promise<AiVaultListResult> =>
      Promise.resolve({ sessions: [], issues: [], scannedAt: new Date(10_000).toISOString() })
    )
    setWindowApi({ aiVault: { listSessions: partialListSpy } })
    const emptyDeleted = new Set<string>()
    const partialHook = renderHook(() =>
      useMinimalSidebarAiVaultClosedSessions({
        enabled: true,
        activeDevice: 'all',
        projects: [repoA],
        deletedSessionKeys: emptyDeleted,
        storedClosedSessions: storedPartial
      })
    )
    await vi.waitFor(() => {
      expect(partialHook.result.current.reconciledDropKeys.has(repoADeletedKey)).toBe(true)
    })
    expect(partialHook.result.current.reconciledDropKeys.has(folderBKeepKey)).toBe(false)
    expect(readMinimalSidebarPrefs().closedSessions[repoADeletedKey]).toBeUndefined()
    expect(readMinimalSidebarPrefs().closedSessions[folderBKeepKey]).toBeDefined()
    partialHook.unmount()

    // B7: Same project has 201 live records + 1 newer deleted + 1 older deleted + 1 older still-alive record.
    window.localStorage.clear()
    resetMinimalSidebarPrefsForTest()
    const orcaProject = makeProjectDescriptor('orca', '/work/orca', 'local')
    const live201 = Array.from({ length: 201 }, (_, idx) =>
      makeVaultSession({
        sessionId: `alive-${idx}`,
        cwd: '/work/orca',
        updatedAt: new Date(5_000 + idx * 10).toISOString(),
        modifiedAt: new Date(5_000 + idx * 10).toISOString()
      })
    )
    const aliveOldSession = makeVaultSession({
      sessionId: 'alive-old',
      cwd: '/work/orca',
      updatedAt: new Date(900).toISOString(),
      modifiedAt: new Date(900).toISOString()
    })
    const deletedNewKey = 'session:local\u0000deleted-new'
    const deletedOldKey = 'session:local\u0000deleted-old'
    const aliveOldKey = 'session:local\u0000alive-old'
    const storedB7: Record<string, MinimalSidebarClosedSession> = {
      [deletedNewKey]: makeClosedSession('deleted-new', '/work/orca', 9_000),
      [deletedOldKey]: makeClosedSession('deleted-old', '/work/orca', 1_000),
      [aliveOldKey]: makeClosedSession('alive-old', '/work/orca', 900)
    }
    recordMinimalSidebarClosedSessions(Object.entries(storedB7))

    const b7ListSpy = vi.fn((args: AiVaultListArgs): Promise<AiVaultListResult> =>
      Promise.resolve({
        sessions: args.unlimited ? [...live201, aliveOldSession] : live201,
        issues: [],
        scannedAt: new Date(12_000).toISOString()
      })
    )
    setWindowApi({ aiVault: { listSessions: b7ListSpy } })
    const b7Hook = renderHook(() =>
      useMinimalSidebarAiVaultClosedSessions({
        enabled: true,
        activeDevice: 'all',
        projects: [orcaProject],
        deletedSessionKeys: emptyDeleted,
        storedClosedSessions: storedB7
      })
    )
    await vi.waitFor(() => {
      expect(b7Hook.result.current.reconciledDropKeys.has(deletedOldKey)).toBe(true)
    })
    expect(b7Hook.result.current.reconciledDropKeys.has(deletedNewKey)).toBe(true)
    expect(b7Hook.result.current.reconciledDropKeys.has(aliveOldKey)).toBe(false)
    expect(readMinimalSidebarPrefs().closedSessions[deletedNewKey]).toBeUndefined()
    expect(readMinimalSidebarPrefs().closedSessions[deletedOldKey]).toBeUndefined()
    expect(readMinimalSidebarPrefs().closedSessions[aliveOldKey]).toBeDefined()
    b7Hook.unmount()
  })

  it('B17: explicitly settling a failed Bot Topic zeroes counts.failed AND clears Bot dotStatus so Bot, Device, and Header stay identical', () => {
    const bot = makeBot('cto', 'runtime:mac')
    const botKey = botRefKey(bot)
    const summary: MinimalSidebarBotSummary = {
      botKey,
      bot,
      name: bot.name,
      hostId: 'runtime:mac',
      hostLabel: 'Mac',
      offline: false,
      paused: false,
      lastActivityAt: 1_000,
      sidebarIndex: 0,
      listedNeedsOwner: 0,
      fallbackStatus: 'failed',
      homeStatus: 'idle',
      fallbackUnread: false,
      fallbackWorkerCounts: { needsYou: 0, failed: 1, working: 0 },
      active: false
    }
    const failedTopicRow: MinimalSidebarRow = {
      id: `chat:${botKey}:topic-fail`,
      settlementKey: `chat:${botKey}:topic-fail`,
      kind: 'chat',
      origin: 'side',
      isHomeChat: false,
      isTopicChat: true,
      botKey,
      botId: bot.id,
      botName: bot.name,
      hostId: 'runtime:mac',
      hostLabel: 'Mac',
      title: 'Failed Topic',
      summary: '',
      status: 'failed',
      unread: false,
      lastActivityAt: 500,
      repoName: '',
      branch: '',
      path: '/mac/cto',
      selected: false,
      target: {
        kind: 'chat',
        bot,
        chat: {
          ...makeClosedTopicChat(1, 500),
          chatId: 'topic-fail',
          closed: false,
          failedTotal: 1
        }
      }
    }
    const settlement = { settledRows: { [`chat:${botKey}:topic-fail`]: 1_000 } }
    const view = buildBotViewGroups([summary], [failedTopicRow], {
      activeDevice: 'all',
      query: '',
      now: 1_500,
      settlement
    })
    expect(view.settledTopicChats).toHaveLength(1)
    expect(view.groups[0]?.counts.failed).toBe(0)
    expect(view.groups[0]?.counts.urgent).toBe(0)
    expect(view.groups[0]?.dotStatus).toBe('idle')

    const repoIndex = buildMinimalSidebarRepoIndex([])
    const { visible } = buildDeviceDescriptors({
      environments: [
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal runtime environment fixture.
        { id: 'mac', name: 'Mac' } as unknown as Parameters<
          typeof buildDeviceDescriptors
        >[0]['environments'][number]
      ],
      sshTargetLabels: new Map(),
      bots: [summary],
      worktrees: [],
      repoIndex,
      hostLabels: new Map([['runtime:mac', 'Mac']]),
      offlineHostIds: new Set(),
      localDeviceLabel: 'Local'
    })
    const pills = buildDevicePills(visible, [], 'All', 'All devices', settlement, view.groups)
    const macPill = pills.find((p) => p.id === 'runtime:mac')
    expect(macPill?.counts.failed).toBe(0)
    expect(macPill?.urgentCount).toBe(0)
    expect(macPill?.dotTone).toBe('online')
  })

  it('B27: real controller cold-start empty mount preserves earliest open settled key across 201 keys, and legacy v3 prefs without openSettledKeys keep all 201 entries on upgrade', async () => {
    const earliestOpenKey = 'tab:local\u0000wt-1\u0000t-open\u0000t-open:main'
    const openSet = new Set([earliestOpenKey])
    settleMinimalSidebarRow(earliestOpenKey, 10, openSet)
    for (let idx = 0; idx < 200; idx += 1) {
      settleMinimalSidebarRow(`chat:local:bot:hist-${idx}`, 1_000 + idx, openSet)
    }
    expect(Object.keys(readMinimalSidebarPrefs().settledRows)).toHaveLength(201)

    // Mount real controller with empty catalog + unhydrated store (simulating cold-start Frame 1).
    function EmptyColdMountProbe() {
      const rootRef = useRef<HTMLDivElement | null>(null)
      const searchRef = useRef<HTMLInputElement | null>(null)
      useMinimalSidebarController(() => {}, rootRef, searchRef)
      return <div ref={rootRef} />
    }
    const mounted = render(<EmptyColdMountProbe />)
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(readMinimalSidebarPrefs().settledRows[earliestOpenKey]).toBe(10)
    expect(readMinimalSidebarPrefs().openSettledKeys).toContain(earliestOpenKey)
    mounted.unmount()

    // Legacy R2 v3 prefs JSON (valid version 3, missing openSettledKeys) must NOT drop the earliest entry on cold decode.
    const legacySettledRows: Record<string, number> = { [earliestOpenKey]: 10 }
    for (let idx = 0; idx < 200; idx += 1) {
      legacySettledRows[`chat:local:bot:legacy-${idx}`] = 1_000 + idx
    }
    const legacyJson = JSON.stringify({
      version: 3,
      view: 'status',
      fuseProjectBots: true,
      activeDevice: 'all',
      folds: { archive: false, settledBotChats: false, inactiveBots: false },
      settledRows: legacySettledRows
    })
    const decodedLegacy = parseMinimalSidebarPrefs(legacyJson)
    expect(Object.keys(decodedLegacy.settledRows)).toHaveLength(201)
    expect(decodedLegacy.settledRows[earliestOpenKey]).toBe(10)

    // Mounting the real controller cold on legacy prefs also preserves the earliest key before hydration lands.
    window.localStorage.setItem(MINIMAL_SIDEBAR_PREFS_KEY, legacyJson)
    resetMinimalSidebarPrefsForTest()
    const legacyMounted = render(<EmptyColdMountProbe />)
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(readMinimalSidebarPrefs().settledRows[earliestOpenKey]).toBe(10)
    legacyMounted.unmount()
  })

  it('R3 non-blocking: externally deleted Bot Topic is hidden and pruned from persisted settledBotChats once a fresh live chatTree lands', async () => {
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
})
