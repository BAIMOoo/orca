// @vitest-environment happy-dom
import React, { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import type * as BotHostsModule from '@/lib/bot-hosts'
import type { AppState } from '@/store/types'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../shared/worktree/types'

const openModalSpy = vi.fn()
const removeProjectSpy = vi.fn<(...args: unknown[]) => Promise<void>>(() => Promise.resolve())
const closeUnifiedTabSpy = vi.fn()
const acknowledgeAgentsSpy = vi.fn()
const setRightSidebarTabSpy = vi.fn()
const setRightSidebarOpenSpy = vi.fn()
const confirmSpy = vi.fn<(...args: unknown[]) => Promise<boolean>>(() => Promise.resolve(true))
const deleteOrcaChatSpy = vi.fn<(...args: unknown[]) => Promise<boolean>>(() =>
  Promise.resolve(true)
)
const runWorktreeDeleteSpy = vi.fn()
const runWorktreeBatchDeleteSpy = vi.fn<(...args: unknown[]) => boolean>(() => true)
const closeItemSpy = vi.fn<(...args: unknown[]) => void>()
const openBotHomeSpy = vi.fn<(_bot: Bot) => boolean>(() => true)
const openBotChatTabSpy = vi.fn<(_b: Bot, _id: string) => Promise<boolean>>(() =>
  Promise.resolve(true)
)
const callBotRpcSpy = vi.fn<(...args: unknown[]) => Promise<unknown>>(() => Promise.resolve({}))
const setBotSettingsPlaceSpy = vi.fn()
const sharedAgentRowsMock = vi.fn<() => unknown[]>(() => [])
let mockSettings: { skipDeleteChatConfirm?: boolean; skipDeleteWorktreeConfirm?: boolean } = {}
let mockRepos: Repo[] = []
let mockWorktreesByRepo: Record<string, Worktree[]> = {}
let mockUnifiedTabs: Record<string, unknown[]> = {}
let mockBotItemsHookState: {
  read: { items: BotItem[]; seenEventId?: string } | null
  landed: boolean
  refreshFailed: boolean
} = { read: null, landed: false, refreshFailed: false }

vi.mock('@/store/index', () => ({
  useAppStore: Object.assign(
    (selector: (s: unknown) => unknown) =>
      selector({
        activeView: 'terminal',
        settings: mockSettings,
        repos: mockRepos,
        unifiedTabsByWorktree: mockUnifiedTabs
      }),
    {
      getState: () => ({
        activeView: 'terminal',
        settings: mockSettings,
        repos: mockRepos,
        unifiedTabsByWorktree: mockUnifiedTabs,
        botItemActivityMarks: {},
        agentStatusByPaneKey: new Map(),
        openModal: (...args: unknown[]) => openModalSpy(...args),
        removeProject: (...args: unknown[]) => removeProjectSpy(...args),
        closeUnifiedTab: (...args: unknown[]) => closeUnifiedTabSpy(...args),
        acknowledgeAgents: (...args: unknown[]) => acknowledgeAgentsSpy(...args),
        applyBotItemActivityMarks: vi.fn(),
        setWorkspaceUnreadByUser: vi.fn(),
        setRightSidebarTab: (...args: unknown[]) => setRightSidebarTabSpy(...args),
        setRightSidebarOpen: (...args: unknown[]) => setRightSidebarOpenSpy(...args),
        openSettingsTarget: vi.fn(),
        openSettingsPage: vi.fn()
      }),
      subscribe: () => () => {}
    }
  )
}))
vi.mock('@/store/workspaces/catalog/workspace-record-fields', () => ({
  selectWorktreesByRepo: () => mockWorktreesByRepo,
  selectFolderWorkspaces: () => []
}))
vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => confirmSpy
}))
vi.mock('@/lib/agent-session/chat-deletion/orca-chat-delete', () => ({
  useDeleteOrcaChat: () => deleteOrcaChatSpy
}))
vi.mock('@/components/sidebar/workspace-actions/deletion/delete-worktree-flow', () => ({
  runWorktreeDelete: (...args: unknown[]) => runWorktreeDeleteSpy(...args),
  runWorktreeBatchDelete: (...args: unknown[]) => runWorktreeBatchDeleteSpy(...args)
}))
vi.mock('@/lib/workspace/tabs/close/workspace-tab-close-commands', () => ({
  createWorkspaceTabCloseCommands: () => ({
    closeItem: (...args: unknown[]) => closeItemSpy(...args)
  })
}))
vi.mock('@/lib/bot-catalog', () => ({
  openBotHome: (bot: Bot) => openBotHomeSpy(bot),
  openBotHomeTab: () => Promise.resolve(true),
  updateBot: vi.fn(() => Promise.resolve())
}))
vi.mock('@/components/bots/bot-session-open', () => ({
  openBotChatTab: (bot: Bot, chatId: string) => openBotChatTabSpy(bot, chatId),
  openWorkspaceChatRow: vi.fn()
}))
vi.mock('@/components/bots/settings-view/bot-settings-place', () => ({
  setBotSettingsPlace: (...args: unknown[]) => setBotSettingsPlaceSpy(...args)
}))
vi.mock('@/components/bots/items/use-bot-items', () => ({
  KEPT_ITEM_LISTS: 20,
  isBotItemsReadCurrent: () => false,
  useBotItems: () => mockBotItemsHookState
}))
vi.mock('@/components/bots/use-bot-chat-tree', () => ({
  useBotOwnChatTree: () => ({ state: 'idle', landed: false, refreshFailed: false, chats: [] })
}))
vi.mock('@/lib/bot-hosts', async (importOriginal) => {
  const actual = await importOriginal<typeof BotHostsModule>()
  return { ...actual, callBotRpc: (...args: unknown[]) => callBotRpcSpy(...args) }
})
vi.mock('@/components/sidebar/workspace-card/activity/worktree-agent-rows-projection', () => ({
  getSharedWorktreeAgentRowsSelector: () => () => sharedAgentRowsMock()
}))
vi.mock('@/components/sidebar/workspace-card/activity/use-worktree-agent-activation', () => ({
  activateWorktreeAgentPane: vi.fn()
}))
vi.mock('@/lib/workspace/ownership/qualified-worktree-execution-owner', () => ({
  isExecutionHostForWorktree: () => true
}))

import { botRefKey } from '@/lib/bot-hosts'
import {
  createMinimalSidebarLiveBotCache,
  MinimalSidebarBotSubscriptions
} from './MinimalSidebarBotSubscriptions'
import { MinimalSidebarHoverPeek } from './MinimalSidebarHoverPeek'
import { MinimalSidebarRowItem } from './MinimalSidebarRow'
import { buildBotViewGroups } from './minimal-sidebar-bot-groups'
import { readMinimalSidebarPrefs, resetMinimalSidebarPrefsForTest } from './minimal-sidebar-prefs'
import { useMinimalSidebarActions } from './use-minimal-sidebar-actions'
import {
  openBotSettingsForEntity,
  useMinimalSidebarBotActions
} from './use-minimal-sidebar-bot-actions'
import { useMinimalSidebarAiVaultClosedSessions } from './use-minimal-sidebar-closed-sessions'
import { useMinimalSidebarDeviceActions } from './use-minimal-sidebar-device-actions'
import { useMinimalSidebarPeek } from './use-minimal-sidebar-peek'
import { useMinimalSidebarProjectActions } from './use-minimal-sidebar-project-actions'
import { useMinimalSidebarSessionActions } from './use-minimal-sidebar-session-actions'
import { readWorkspaceOpenSessions } from './use-minimal-sidebar-workspace-sessions'
import type {
  MinimalSidebarAttributedItem,
  MinimalSidebarBotGroup,
  MinimalSidebarDevice,
  MinimalSidebarProject,
  MinimalSidebarRow
} from './minimal-sidebar-types'

function makeBot(id: string, hostId: ExecutionHostId = 'local'): Bot {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Bot test fixture.
  return {
    id,
    name: `Bot ${id}`,
    hostId,
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'claude',
    paused: false,
    createdAt: 100
  } as unknown as Bot
}

describe('minimal-sidebar T6-A R1 regression suite — actions, multi-pane, retry, items & keyboard a11y (B1–B3, B5, B7, B15, B19–B23, B25)', () => {
  beforeEach(() => {
    resetMinimalSidebarPrefsForTest()
    vi.clearAllMocks()
    mockSettings = {}
    mockRepos = []
    mockWorktreesByRepo = {}
    mockUnifiedTabs = {}
    sharedAgentRowsMock.mockReturnValue([])
    mockBotItemsHookState = { read: null, landed: false, refreshFailed: false }
  })

  afterEach(() => {
    cleanup()
  })

  it('B1/B2/B3/B23: opens native confirm-remove-folder for repos, enforces confirm despite skip prefs, uses native tab close command, and blocks Delete branch on plain folders', async () => {
    // B1: Removing a repo project opens Orca's native RemoveFolderDialog modal (Recipe VM warning + unsaved notice).
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Repo fixture.
    const vmRepo = {
      id: 'repo-vm',
      displayName: 'VM App',
      path: '/vm/app',
      executionHostId: 'runtime:vm-1'
    } as unknown as Repo
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal child branch Worktree fixture.
    const branchWt = {
      id: 'repo-vm::v0-1',
      repoId: 'repo-vm',
      branch: 'v0-1',
      displayName: 'v0-1',
      isMainWorktree: false,
      hostId: 'local'
    } as unknown as Worktree
    const project: MinimalSidebarProject = {
      projectKey: 'repo:runtime:vm-1\u0000repo-vm',
      sourceKind: 'repo',
      repo: vmRepo,
      name: 'VM App',
      path: '/vm/app',
      hostId: 'runtime:vm-1',
      hostLabel: 'VM 1',
      primaryWorktreeId: 'repo-vm::/vm/app',
      emptyChildWorktrees: [branchWt],
      sessions: [],
      highestStatus: 'idle',
      counts: { needsYou: 0, failed: 0, working: 0, doneUnread: 0, urgent: 0 },
      lastActivityAt: 100
    }
    const { result: projActions } = renderHook(() => useMinimalSidebarProjectActions())
    await act(async () => {
      await projActions.current.handleRemoveProject(project)
    })
    expect(openModalSpy).toHaveBeenCalledWith('confirm-remove-folder', {
      repoId: 'repo-vm',
      displayName: 'VM App',
      hostId: 'runtime:vm-1'
    })
    expect(removeProjectSpy).not.toHaveBeenCalled()

    // B2 (single branch): routes through runWorktreeBatchDelete with forceConfirm: true even when skipDeleteWorktreeConfirm is true.
    mockSettings = { skipDeleteChatConfirm: true, skipDeleteWorktreeConfirm: true }
    act(() => {
      projActions.current.handleCleanupEmptyBranch(project, branchWt)
    })
    expect(runWorktreeBatchDeleteSpy).toHaveBeenCalledWith(
      [{ id: branchWt.id, hostId: project.hostId, instanceId: branchWt.instanceId }],
      { forceConfirm: true }
    )
    expect(runWorktreeDeleteSpy).not.toHaveBeenCalled()

    // B2 (chat delete) + B3 (tab close) + B23 (folder guard)
    const { result: sessActions } = renderHook(() =>
      useMinimalSidebarSessionActions({
        onMarkSessionDeleted: vi.fn(),
        promptRename: vi.fn(() => Promise.resolve(null))
      })
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Folder synthetic Worktree fixture.
    const folderWt = {
      id: 'folder:fw-1',
      repoId: 'folder-workspace:g',
      branch: '',
      displayName: 'Docs',
      isMainWorktree: false,
      hostId: 'local'
    } as unknown as Worktree
    const structuredRow: MinimalSidebarRow = {
      id: 'session:local\u0000s-1',
      settlementKey: 'session:local\u0000s-1',
      kind: 'session',
      sessionId: 's-1',
      botKey: null,
      botName: null,
      hostId: 'local',
      hostLabel: 'Local',
      title: 'Fix bug',
      summary: '',
      status: 'working',
      unread: false,
      lastActivityAt: 100,
      repoName: 'Docs',
      branch: '',
      path: '/docs',
      selected: false,
      target: {
        kind: 'session',
        worktreeId: 'folder:fw-1',
        hostId: 'local',
        tabId: 'tab-1',
        paneKey: 'chat:s-1',
        sessionId: 's-1',
        isStructuredChat: true,
        worktree: folderWt
      }
    }

    // B2: With skipDeleteChatConfirm=true, cancelling our mandatory confirmation blocks deleteOrcaChat!
    confirmSpy.mockResolvedValueOnce(false)
    await act(async () => {
      await sessActions.current.handleDeleteSession(structuredRow)
    })
    expect(confirmSpy).toHaveBeenCalledTimes(1)
    expect(deleteOrcaChatSpy).not.toHaveBeenCalled()

    // B3: Closing tab uses native createWorkspaceTabCloseCommands().closeItem instead of raw closeUnifiedTab!
    mockUnifiedTabs = { 'folder:fw-1': [{ id: 'tab-1', contentType: 'agent-session' }] }
    act(() => {
      sessActions.current.handleCloseSessionTab(structuredRow)
    })
    expect(closeItemSpy).toHaveBeenCalledWith('tab-1')
    expect(closeUnifiedTabSpy).not.toHaveBeenCalled()

    // B23: Delete branch on a plain FolderWorkspace is a strict no-op!
    runWorktreeBatchDeleteSpy.mockClear()
    act(() => {
      sessActions.current.handleDeleteSessionBranch(structuredRow)
    })
    expect(runWorktreeBatchDeleteSpy).not.toHaveBeenCalled()
    expect(runWorktreeDeleteSpy).not.toHaveBeenCalled()
  })

  it('B5: preserves multiple CLI agent split panes in one terminal tab with distinct paneKeys & real orcaSessionId and deletes AI Vault CLI record', async () => {
    sharedAgentRowsMock.mockReturnValue([
      {
        paneKey: 'term-1:leaf-a',
        tab: { id: 'term-1', title: 'CLI' },
        entry: {
          state: 'waiting',
          agentType: 'claude',
          orcaSessionId: 'cli-sess-a',
          prompt: 'Pane A prompt',
          updatedAt: 2_000
        }
      },
      {
        paneKey: 'term-1:leaf-b',
        tab: { id: 'term-1', title: 'CLI' },
        entry: {
          state: 'done',
          agentType: 'codex',
          orcaSessionId: 'cli-sess-b',
          prompt: 'Pane B prompt',
          updatedAt: 1_500
        }
      }
    ])
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal AppState fixture for readWorkspaceOpenSessions.
    const state = {
      unifiedTabsByWorktree: {
        'repo::main': [
          {
            id: 'term-1',
            entityId: 'term-1',
            contentType: 'terminal',
            label: 'Terminal',
            createdAt: 100
          }
        ]
      },
      agentStatusByPaneKey: new Map(),
      acknowledgedAgentsByPaneKey: {},
      unreadAgentCompletionPanes: {},
      unreadTerminalTabs: {},
      manuallyUnreadTurnsByPaneKey: {}
    } as unknown as AppState

    const snapshots = readWorkspaceOpenSessions(state, 'repo::main', 'local', 'New chat', 3_000)
    expect(snapshots).toHaveLength(2)
    expect(
      snapshots.map((s) => ({ paneKey: s.paneKey, sessionId: s.sessionId, status: s.status }))
    ).toEqual([
      { paneKey: 'term-1:leaf-a', sessionId: 'cli-sess-a', status: 'needs_you' },
      { paneKey: 'term-1:leaf-b', sessionId: 'cli-sess-b', status: 'idle' }
    ])

    // Deleting a terminal agent session with sessionId also invokes window.api.aiVault.deleteSession.
    const deleteSessionSpy = vi.fn(() => Promise.resolve({ outcome: 'deleted' }))
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        aiVault: {
          listSessions: vi.fn(() =>
            Promise.resolve({
              sessions: [{ sessionId: 'cli-sess-a', agent: 'claude', filePath: '/vault/a.jsonl' }],
              issues: [],
              scannedAt: '2026-12-11T00:00:00Z'
            })
          ),
          deleteSession: deleteSessionSpy
        }
      }
    })
    const { result: sessActions } = renderHook(() =>
      useMinimalSidebarSessionActions({
        onMarkSessionDeleted: vi.fn(),
        promptRename: vi.fn(() => Promise.resolve(null))
      })
    )
    confirmSpy.mockResolvedValueOnce(true)
    await act(async () => {
      await sessActions.current.handleDeleteSession({
        id: 'session:local\u0000cli-sess-a',
        settlementKey: 'session:local\u0000cli-sess-a',
        kind: 'session',
        sessionId: 'cli-sess-a',
        botKey: null,
        botName: null,
        hostId: 'local',
        hostLabel: 'Local',
        title: 'Pane A prompt',
        summary: '',
        status: 'idle',
        unread: false,
        lastActivityAt: 2_000,
        repoName: 'Orca',
        branch: 'main',
        path: '/work/orca',
        selected: false,
        target: {
          kind: 'session',
          worktreeId: 'repo::main',
          hostId: 'local',
          tabId: 'term-1',
          paneKey: 'term-1:leaf-a',
          sessionId: 'cli-sess-a',
          isStructuredChat: false,
          agent: 'claude'
        }
      })
    })
    expect(deleteSessionSpy).toHaveBeenCalledWith({
      agent: 'claude',
      sessionId: 'cli-sess-a',
      filePath: '/vault/a.jsonl',
      executionHostId: 'local'
    })
  })

  it('B7/B15: retries cancelled AI Vault fetch on reopen and isolates stale Bot items when refreshFailed is true', async () => {
    let resolveFirst!: (val: unknown) => void
    const listSessionsSpy = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve
          })
      )
      .mockResolvedValueOnce({
        sessions: [
          {
            id: 'v1',
            executionHostId: 'local',
            agent: 'claude',
            sessionId: 's-recovered',
            title: 'Recovered',
            cwd: '/work/orca',
            branch: null,
            filePath: '/f',
            updatedAt: '2026-12-11T00:00:00Z',
            modifiedAt: '2026-12-11T00:00:00Z',
            messageCount: 1,
            previewMessages: [],
            resumeCommand: '',
            structuredSession: { sessionId: 's-recovered', workspaceId: 'repo::main' }
          }
        ],
        issues: [],
        scannedAt: '2026-12-11T00:00:00Z'
      })
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: { aiVault: { listSessions: listSessionsSpy } }
    })
    const catalog = [
      {
        projectKey: 'repo:local\u0000repo',
        sourceKind: 'repo' as const,
        name: 'Orca',
        path: '/work/orca',
        hostId: 'local' as const,
        hostLabel: 'Local',
        primaryWorktreeId: 'repo::main',
        emptyChildWorktrees: [],
        lastActivityAt: 100
      }
    ]
    const emptySet = new Set<string>()
    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useMinimalSidebarAiVaultClosedSessions({
          enabled,
          projects: catalog,
          deletedSessionKeys: emptySet
        }),
      { initialProps: { enabled: true } }
    )
    expect(listSessionsSpy).toHaveBeenCalledTimes(1)
    expect(listSessionsSpy).toHaveBeenCalledWith(
      expect.objectContaining({ executionHostScope: 'all' })
    )
    // Collapse before promise resolves, then resolve the stale first request.
    rerender({ enabled: false })
    await act(async () => {
      resolveFirst({ sessions: [], issues: [], scannedAt: '' })
      await Promise.resolve()
    })
    // Reopen MUST retry and populate results!
    rerender({ enabled: true })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(listSessionsSpy).toHaveBeenCalledTimes(2)
    expect(result.current.vaultSessions.map((s) => s.sessionId)).toEqual(['s-recovered'])

    // B15: BotItemsSubscriber marks bot items unfresh when refreshFailed flips true even if last-good read remains.
    const bot = makeBot('b-items', 'local')
    const botKey = botRefKey(bot)
    const cache = createMinimalSidebarLiveBotCache()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal BotItem.
    const item = {
      uid: 'i1',
      status: 'needs_you',
      chat: { id: 'c1', kind: 'home' }
    } as unknown as BotItem
    mockBotItemsHookState = { read: { items: [item] }, landed: true, refreshFailed: false }
    const { rerender: rerenderSub } = render(
      <MinimalSidebarBotSubscriptions
        bots={[
          {
            botKey,
            bot,
            name: bot.name,
            hostId: 'local',
            hostLabel: 'Local',
            offline: false,
            sidebarIndex: 0,
            listedNeedsOwner: 0,
            fallbackStatus: 'idle',
            homeStatus: 'idle',
            fallbackUnread: false,
            active: false
          }
        ]}
        itemsSubscribedBotKeys={new Set([botKey])}
        chatSubscribedBotKeys={new Set()}
        cache={cache}
      />
    )
    expect(cache.getSnapshot().liveItemBotKeys.has(botKey)).toBe(true)

    mockBotItemsHookState = { read: { items: [item] }, landed: true, refreshFailed: true }
    rerenderSub(
      <MinimalSidebarBotSubscriptions
        bots={[
          {
            botKey,
            bot,
            name: bot.name,
            hostId: 'local',
            hostLabel: 'Local',
            offline: false,
            sidebarIndex: 0,
            listedNeedsOwner: 0,
            fallbackStatus: 'idle',
            homeStatus: 'idle',
            fallbackUnread: false,
            active: false
          }
        ]}
        itemsSubscribedBotKeys={new Set([botKey])}
        chatSubscribedBotKeys={new Set()}
        cache={cache}
      />
    )
    expect(cache.getSnapshot().liveItemBotKeys.has(botKey)).toBe(false)
  })

  it('B19/B20/B21/B22/B25: restores closed Bot Topic into active list, settles failed turns, routes in-use SSH delete to HostRemoveDialog, scopes Bot actions to exact entity, and provides keyboard-accessible linked-items popover', async () => {
    const bot = makeBot('same-id', 'runtime:mac-2')
    const botKey = botRefKey(bot)
    const closedTopic: BotChatTreeChat = {
      chatId: 't-closed',
      title: 'Old Topic',
      origin: 'side',
      live: 'idle',
      lastActiveAt: 1_000,
      closedAt: 1_200,
      unread: false,
      closed: true,
      running: [],
      runningTotal: 0,
      finished: [],
      finishedTotal: 0,
      failedTotal: 0
    }
    const closedTopicRow: MinimalSidebarRow = {
      id: `chat:${botKey}:t-closed`,
      kind: 'chat',
      origin: 'side',
      isTopicChat: true,
      botKey,
      botId: bot.id,
      botName: bot.name,
      hostId: bot.hostId,
      hostLabel: 'Mac 2',
      title: 'Old Topic',
      summary: '',
      status: 'idle',
      unread: false,
      lastActivityAt: 1_000,
      repoName: '',
      branch: '',
      path: '/mac/bot',
      selected: false,
      target: { kind: 'chat', bot, chat: closedTopic }
    }
    const { result: actions } = renderHook(() =>
      useMinimalSidebarActions({
        onOpenTarget: vi.fn(),
        hidePeekImmediate: vi.fn(),
        liveCache: createMinimalSidebarLiveBotCache(),
        scopedBotRows: [closedTopicRow],
        inactiveBotKeys: new Set(),
        inactiveBotsFoldOpen: false,
        defaultOpenBotKey: null,
        isFilterAutoExpandActive: false,
        setFilterBotCollapsed: vi.fn(),
        setQuery: vi.fn()
      })
    )

    // B19: Restore closed Bot Topic calls openBotChatTab AND moves it out of settledTopicChats into topicRows!
    await act(async () => {
      actions.current.handleRestoreRow(closedTopicRow)
      await Promise.resolve()
    })
    expect(openBotChatTabSpy).toHaveBeenCalledWith(bot, 't-closed')
    const prefsAfterRestore = readMinimalSidebarPrefs()
    const grouped = buildBotViewGroups(
      [
        {
          botKey,
          bot,
          name: bot.name,
          hostId: bot.hostId,
          hostLabel: 'Mac 2',
          offline: false,
          sidebarIndex: 0,
          listedNeedsOwner: 0,
          fallbackStatus: 'idle',
          homeStatus: 'idle',
          fallbackUnread: false,
          active: false
        }
      ],
      [closedTopicRow],
      {
        activeDevice: 'all',
        query: '',
        settlement: {
          unsettledRows: prefsAfterRestore.unsettledRows,
          settledRows: prefsAfterRestore.settledRows
        }
      }
    )
    expect(grouped.settledTopicChats).toHaveLength(0)
    expect(grouped.groups[0]?.topicRows.map((r) => r.title)).toEqual(['Old Topic'])

    // B20: handleSettleRow accepts terminated failed session row.
    const failedTopic: MinimalSidebarRow = {
      ...closedTopicRow,
      id: `chat:${botKey}:t-failed`,
      status: 'failed',
      target: { kind: 'chat', bot, chat: { ...closedTopic, chatId: 't-failed', closed: false } }
    }
    act(() => {
      actions.current.handleSettleRow(failedTopic)
    })
    expect(readMinimalSidebarPrefs().settledRows[`chat:${botKey}:t-failed`]).toBeGreaterThan(0)

    // B21: Deleting an in-use SSH target with workspaces routes to HostRemoveDialog instead of raw removeTarget.
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal SSH Repo fixture.
    const sshRepo = {
      id: 'r-ssh',
      connectionId: 'prod-ssh',
      displayName: 'Prod',
      path: '/srv'
    } as unknown as Repo
    mockRepos = [sshRepo]
    const onOpenSshRemoveDialog = vi.fn()
    const { result: devActions } = renderHook(() =>
      useMinimalSidebarDeviceActions({
        hidePeekImmediate: vi.fn(),
        onOpenNewBotDialog: vi.fn(),
        onOpenHiddenDevicesDialog: vi.fn(),
        onOpenSshRemoveDialog,
        onOpenManagedSshRemoveDialog: vi.fn(),
        promptRename: vi.fn(() => Promise.resolve(null))
      })
    )
    const sshDevice: MinimalSidebarDevice = {
      id: 'ssh:prod-ssh',
      kind: 'ssh',
      label: 'Prod SSH',
      defaultLabel: 'Prod SSH',
      fullName: 'Prod SSH',
      hasAlias: false,
      online: true,
      sshTargetId: 'prod-ssh',
      counts: { needsYou: 0, failed: 0, working: 0, doneUnread: 0, urgent: 0 },
      urgentCount: 0,
      dotTone: 'online',
      countTone: null
    }
    await act(async () => {
      await devActions.current.handleRemoveDevice(sshDevice)
    })
    expect(onOpenSshRemoveDialog).toHaveBeenCalledWith({ targetId: 'prod-ssh', label: 'Prod SSH' })

    // B22: Mark Bot read clears unread Topics too, and openBotSettingsForEntity opens exact host-qualified Bot!
    const unreadTopicRow: MinimalSidebarRow = {
      ...closedTopicRow,
      id: `chat:${botKey}:t-unread`,
      unread: true,
      status: 'done_unread',
      target: {
        kind: 'chat',
        bot,
        chat: { ...closedTopic, chatId: 't-unread', closed: false, unread: true }
      }
    }
    const { result: botActions } = renderHook(() =>
      useMinimalSidebarBotActions({
        liveCache: createMinimalSidebarLiveBotCache(),
        onShareBot: vi.fn(),
        promptRename: vi.fn(() => Promise.resolve(null))
      })
    )
    const group: MinimalSidebarBotGroup = {
      bot: {
        botKey,
        bot,
        name: bot.name,
        hostId: bot.hostId,
        hostLabel: 'Mac 2',
        homePath: '/remote/kept/path',
        offline: false,
        sidebarIndex: 0,
        listedNeedsOwner: 0,
        fallbackStatus: 'idle',
        homeStatus: 'idle',
        fallbackUnread: false,
        active: false
      },
      homeRow: null,
      topicRows: [unreadTopicRow],
      rows: [unreadTopicRow],
      counts: { needsYou: 0, failed: 0, working: 0, doneUnread: 1, urgent: 1 },
      dotStatus: 'done_unread',
      countTone: 'green',
      priority: 1,
      lastActivityAt: 1_000
    }
    act(() => {
      botActions.current.handleMarkBotRead(group)
    })
    expect(callBotRpcSpy).toHaveBeenCalledWith(bot, 'bots.chats.seen', { sessionIds: ['t-unread'] })
    openBotSettingsForEntity(bot, 'sharing')
    expect(openBotHomeSpy).toHaveBeenCalledWith(bot)
    expect(setBotSettingsPlaceSpy).toHaveBeenCalledWith('panel', {
      botId: 'same-id',
      page: 'sharing'
    })

    // B25: Interactive attributed-item badge button stops propagation, opens role="dialog" popover, focuses item button, and restores focus on Escape!
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal BotItem.
    const linkedItem = {
      uid: 'item-a11y',
      number: 5,
      title: 'Review PR',
      status: 'needs_you',
      chat: { id: 't-unread', kind: 'side' }
    } as unknown as BotItem
    const attributed: MinimalSidebarAttributedItem = {
      uid: 'item-a11y',
      number: 5,
      title: 'Review PR',
      itemStatus: 'needs_you',
      status: 'needs_you',
      summary: 'Please review',
      unread: true,
      lastActivityAt: 1_000,
      item: linkedItem
    }
    const rowWithItems: MinimalSidebarRow = {
      ...unreadTopicRow,
      status: 'needs_you',
      attributedItems: [attributed]
    }
    const onSelectRow = vi.fn()
    const onOpenItem = vi.fn()
    function PeekHarness(): React.JSX.Element {
      const rootRef = useRef<HTMLDivElement | null>(null)
      const peek = useMinimalSidebarPeek(rootRef, {
        contextKey: 'bots',
        visibleRowIds: new Set([rowWithItems.id])
      })
      return (
        <div ref={rootRef}>
          <MinimalSidebarRowItem
            row={rowWithItems}
            query=""
            now={2_000}
            pinnedPeekRowId={peek.peek?.pinned ? peek.peek.row.id : null}
            onSelect={onSelectRow}
            onHoverStart={peek.handleHoverStart}
            onHoverEnd={peek.handleHoverEnd}
            onInspectAttributedItems={peek.handleTogglePinnedPeek}
          />
          <MinimalSidebarHoverPeek
            peek={peek.peek}
            onOpenAttributedItem={onOpenItem}
            onMouseEnter={peek.handlePeekMouseEnter}
            onMouseLeave={peek.handlePeekMouseLeave}
            onFocusIn={peek.handlePeekFocusIn}
            onFocusOut={peek.handlePeekFocusOut}
          />
        </div>
      )
    }
    render(<PeekHarness />)
    // Accessible status text is present on the row.
    expect(screen.getByText(/Needs you/i)).toBeTruthy()
    const badgeBtn = screen.getByRole('button', { name: /1 linked items/i })
    fireEvent.click(badgeBtn)
    expect(onSelectRow).not.toHaveBeenCalled()
    const dialog = screen.getByRole('dialog', { name: 'Old Topic' })
    const itemBtn = screen.getByRole('button', { name: /Review PR/i })
    expect(dialog.contains(itemBtn)).toBe(true)
    expect(document.activeElement).toBe(itemBtn)
    fireEvent.click(itemBtn)
    expect(onOpenItem).toHaveBeenCalledWith(bot, 'item-a11y')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(badgeBtn)
  })
})
