// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stampBotHost } from '@/lib/bot-catalog-snapshot'
import { botRefKey } from '@/lib/bot-hosts'
import { useAppStore } from '@/store/index'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import type { Worktree } from '../../../../shared/worktree/types'
import type * as MinimalSidebarBotSubscriptionsModule from './MinimalSidebarBotSubscriptions'
import { MinimalSidebarBotChatContextMenu } from './MinimalSidebarBotMenus'
import { MinimalSidebarBotsView } from './MinimalSidebarBotsView'
import { MinimalSidebarSessionContextMenu } from './MinimalSidebarContextMenus'
import { MinimalSidebarDrag } from './MinimalSidebarDrag'
import MinimalSidebar from './MinimalSidebar'
import { MinimalSidebarHeader } from './MinimalSidebarHeader'
import { readMinimalSidebarPrefs, resetMinimalSidebarPrefsForTest } from './minimal-sidebar-prefs'
import type { MinimalSidebarBotGroup, MinimalSidebarRow } from './minimal-sidebar-types'

type BotSubProps = {
  itemsSubscribedBotKeys: ReadonlySet<string>
  chatSubscribedBotKeys: ReadonlySet<string>
}
const { mockBotsState, writeClipboardText, mockOpenBotHomeTab, mockBotSubscriptions } = vi.hoisted(
  () => {
    const mockBotsState: { enabled: boolean; bots: Bot[]; homes: FolderWorkspace[] } = {
      enabled: true,
      bots: [],
      homes: []
    }
    return {
      mockBotsState,
      writeClipboardText: vi.fn<(text: string) => Promise<void>>(() => Promise.resolve()),
      mockOpenBotHomeTab: vi.fn<(bot: Bot) => Promise<boolean>>(() => Promise.resolve(true)),
      mockBotSubscriptions: vi.fn<(props: BotSubProps) => void>()
    }
  }
)

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() }
}))

vi.mock('@/lib/bot-catalog', () => ({
  useBotsEnabled: () => mockBotsState.enabled,
  useBots: () => mockBotsState.bots,
  useBotHomeWorkspaces: () => mockBotsState.homes,
  readBots: () => mockBotsState.bots,
  readBotAvatarPng: () => Promise.resolve(null),
  openBotHomeTab: (bot: Bot) => mockOpenBotHomeTab(bot)
}))

vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => vi.fn(() => Promise.resolve(true))
}))

vi.mock('./MinimalSidebarBotSubscriptions', async (importOriginal) => {
  const actual = await importOriginal<typeof MinimalSidebarBotSubscriptionsModule>()
  return {
    ...actual,
    MinimalSidebarBotSubscriptions: (props: BotSubProps) => {
      mockBotSubscriptions(props)
      return null
    }
  }
})

const NOOP = (): void => {}
const FIXED_NOW = 1_700_000_000_000

function makeFolder(
  id: string,
  name: string,
  folderPath: string,
  lastActivityAt = 1_000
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
    lastActivityAt,
    createdAt: lastActivityAt,
    updatedAt: lastActivityAt
  } as unknown as FolderWorkspace
}

function makeChatTab(id: string, worktreeId: string, sessionId: string, label: string): Tab {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal structured chat Tab fixture.
  return {
    id,
    worktreeId,
    contentType: 'agent-session',
    entityId: sessionId,
    label,
    isPinned: false,
    createdAt: 1_000,
    lastFocusedAt: 1_000
  } as unknown as Tab
}

function makeTerminalTab(id: string, worktreeId: string, entityId: string, label: string): Tab {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal terminal Tab fixture.
  return {
    id,
    worktreeId,
    contentType: 'terminal',
    entityId,
    label,
    isPinned: false,
    createdAt: 1_000,
    lastFocusedAt: 1_000
  } as unknown as Tab
}

function makeChat(overrides: Partial<BotChatTreeChat> & { chatId: string }): BotChatTreeChat {
  return {
    title: overrides.chatId,
    origin: 'side',
    live: 'idle',
    lastActiveAt: 1_000,
    unread: false,
    closed: false,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0,
    ...overrides
  }
}

function resetStore(): void {
  const { agentStatusByPaneKey, removeAgentStatus } = useAppStore.getState()
  for (const key of Array.from(agentStatusByPaneKey.keys())) {
    removeAgentStatus(key)
  }
  useAppStore.setState({
    repos: [],
    worktreesByRepo: {},
    folderWorkspaces: [],
    projectGroups: [],
    runtimeEnvironments: [],
    unifiedTabsByWorktree: {},
    tabsByWorktree: {},
    activeRepoId: null,
    activeWorktreeId: null,
    activeWorkspaceKey: null,
    activeWorkspaceExecutionHostId: null,
    hydrationSucceeded: true
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(Date, 'now').mockReturnValue(FIXED_NOW)
  window.localStorage.clear()
  resetMinimalSidebarPrefsForTest()
  resetStore()
  mockBotsState.enabled = true
  mockBotsState.bots = []
  mockBotsState.homes = []
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      ui: { writeClipboardText },
      gh: { enqueuePRRefresh: vi.fn(() => Promise.resolve(false)) },
      ssh: { listTargets: vi.fn(() => Promise.resolve([])) },
      aiVault: {
        listSessions: vi.fn(() => Promise.resolve({ sessions: [], issues: [], scannedAt: '' }))
      }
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

describe('MinimalSidebar v3.2 UI integration', () => {
  it('switches to Working tab with Option B sections, hides collapse-all and drawers on Working, and toggles collapse-all on directory views', async () => {
    const now = FIXED_NOW
    const folderA = makeFolder('fw-a', 'Alpha', '/work/alpha', now - 1_000)
    const folderB = makeFolder('fw-b', 'Beta', '/work/beta', now - 2_000)
    const botHome = makeFolder('fw-bot', 'CTO Home', '/work/cto', now - 500)
    const ctoBot = makeTestBot({
      id: 'cto',
      name: 'CTO Bot',
      folderWorkspaceId: 'fw-bot',
      chatSessionId: 'sess-home-cto'
    })
    const keyA = folderWorkspaceKey('fw-a')
    const keyB = folderWorkspaceKey('fw-b')
    mockBotsState.bots = [ctoBot]
    mockBotsState.homes = [botHome]
    useAppStore.setState({
      folderWorkspaces: [folderA, folderB],
      unifiedTabsByWorktree: {
        [keyA]: [
          makeChatTab('tab-need', keyA, 'sess-need', 'Approve release'),
          makeChatTab('tab-work', keyA, 'sess-work', 'Build bundle')
        ],
        [keyB]: [makeChatTab('tab-fail', keyB, 'sess-fail', 'Fix broken migration')]
      }
    })
    const { setAgentStatus } = useAppStore.getState()
    const metaOpts = { structuredHostOwned: true, terminalResumeEligible: false } as const
    setAgentStatus(
      chatPaneKey('sess-need'),
      {
        state: 'waiting',
        agentType: 'codex',
        prompt: 'Approve release?',
        mainAgent: { state: 'waiting', stateStartedAt: now - 1_000 }
      },
      'Approve release',
      { updatedAt: now - 1_000, stateStartedAt: now - 1_000 },
      { tabId: 'tab-need', worktreeId: keyA },
      metaOpts
    )
    setAgentStatus(
      chatPaneKey('sess-fail'),
      {
        state: 'done',
        agentType: 'codex',
        prompt: 'Migration failed',
        mainAgent: { state: 'done', stateStartedAt: now - 2_000, outcome: 'failure' }
      },
      'Fix broken migration',
      { updatedAt: now - 2_000, stateStartedAt: now - 2_000 },
      { tabId: 'tab-fail', worktreeId: keyB },
      metaOpts
    )
    setAgentStatus(
      chatPaneKey('sess-work'),
      {
        state: 'working',
        agentType: 'codex',
        prompt: 'Compiling renderer',
        mainAgent: { state: 'working', stateStartedAt: now - 3_000 }
      },
      'Build bundle',
      { updatedAt: now - 3_000, stateStartedAt: now - 3_000 },
      { tabId: 'tab-work', worktreeId: keyA },
      metaOpts
    )

    const { container } = render(<MinimalSidebar onOpenTarget={NOOP} />)

    // Row 1 renders all three tabs with true counts and accessible labels.
    const tabs = screen.getAllByRole('tab')
    expect(tabs).toHaveLength(3)
    const sessionsTab = screen.getByRole('tab', { name: /^Sessions,/ })
    const botsTab = screen.getByRole('tab', { name: /^Bots,/ })
    const workingTab = screen.getByRole('tab', { name: /^Working, 3 active to follow up/ })
    expect(sessionsTab.getAttribute('aria-selected')).toBe('true')
    expect(workingTab.querySelector('.orca-ms-view-cnt')?.textContent).toBe('3')
    expect(workingTab.querySelector('.orca-ms-view-cnt')?.classList.contains('is-yellow')).toBe(
      true
    )

    // Sessions directory view exposes collapse-all toggle and toggles all collapsible projects atomically.
    const collapseBtn = screen.getByRole('button', { name: 'Collapse all' })
    expect(collapseBtn.hasAttribute('disabled')).toBe(false)
    fireEvent.click(collapseBtn)
    expect(Object.values(readMinimalSidebarPrefs().folds.collapsedProjectKeys).every(Boolean)).toBe(
      true
    )
    const expandBtn = screen.getByRole('button', { name: 'Expand all' })
    fireEvent.click(expandBtn)
    expect(
      Object.values(readMinimalSidebarPrefs().folds.collapsedProjectKeys).every((v) => v === false)
    ).toBe(true)

    // Typing a search query disables collapse-all on directory views.
    const searchInput = screen.getByRole('textbox', { name: 'Filter minimal sidebar' })
    fireEvent.change(searchInput, { target: { value: 'Alpha' } })
    expect(screen.getByRole('button', { name: 'Collapse all' }).hasAttribute('disabled')).toBe(true)
    fireEvent.change(searchInput, { target: { value: '' } })

    // Switching to Bots view keeps collapse-all active and renders split pane with Personal project sessions.
    fireEvent.click(botsTab)
    expect(botsTab.getAttribute('aria-selected')).toBe('true')
    const botsCollapseBtn = screen.getByRole('button', { name: 'Collapse all' })
    expect(botsCollapseBtn.hasAttribute('disabled')).toBe(false)
    fireEvent.click(botsCollapseBtn)
    expect(readMinimalSidebarPrefs().folds.openBotKeys[botRefKey(ctoBot)]).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }))
    expect(readMinimalSidebarPrefs().folds.openBotKeys[botRefKey(ctoBot)]).toBe(true)
    expect(container.querySelector('.orca-ms-split-pane')).toBeTruthy()
    expect(screen.getByRole('separator')).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Settled' })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Inactive bots' })).toBeTruthy()

    // Remember both upper and lower (.orca-ms-fallback-body) scrollTop on Bots view before switching to Working (B1).
    fireEvent.click(screen.getByRole('button', { name: /Personal project sessions/ }))
    const botsScroll = container.querySelector<HTMLElement>(
      '.orca-ms-split-upper, .orca-ms-split-single'
    )
    const botsLowerOuter = container.querySelector<HTMLElement>(
      '.orca-ms-split-lower:not(.is-collapsed)'
    )
    const botsFallbackBody = container.querySelector<HTMLElement>('.orca-ms-fallback-body')
    expect(botsScroll).toBeTruthy()
    expect(botsLowerOuter).toBeTruthy()
    expect(botsFallbackBody).toBeTruthy()
    botsScroll!.scrollTop = 48
    botsLowerOuter!.scrollTop = 0
    botsFallbackBody!.scrollTop = 246
    fireEvent.scroll(botsScroll!)
    fireEvent.scroll(botsFallbackBody!)

    // Switching to Working renders yellow -> red -> blue sections, hides collapse-all, split pane, and drawers.
    fireEvent.click(workingTab)
    expect(workingTab.getAttribute('aria-selected')).toBe('true')
    expect(container.querySelector('[data-collapse-all-btn]')).toBeNull()
    expect(container.querySelector('.orca-ms-split-pane')).toBeNull()
    expect(screen.queryByRole('region', { name: 'Settled' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Inactive bots' })).toBeNull()

    const sectionOrder = [...container.querySelectorAll('[data-working-section]')].map((el) =>
      el.getAttribute('data-working-section')
    )
    expect(sectionOrder).toEqual(['needs_you', 'failed', 'working'])
    const workingSection = container.querySelector<HTMLElement>('[data-working-section="working"]')!
    expect(within(workingSection).getByText('Build bundle')).toBeTruthy()
    expect(workingSection.querySelector('.orca-ms-dot.is-working')).toBeTruthy()

    // Searching in Working shows Matched x / y with clear button and keeps header badge at totalCount.
    fireEvent.change(searchInput, { target: { value: 'migration' } })
    expect(container.querySelector('[data-working-search-summary]')?.textContent).toContain(
      'Matched 1 / 3'
    )
    expect(workingTab.querySelector('.orca-ms-view-cnt')?.textContent).toBe('3')
    fireEvent.click(
      within(container.querySelector<HTMLElement>('[data-working-search-summary]')!).getByRole(
        'button',
        { name: 'Clear search' }
      )
    )
    expect(container.querySelectorAll('[data-working-section]')).toHaveLength(3)

    // Returning to Bots restores both upper and lower (.orca-ms-fallback-body) scrollTop (B1).
    fireEvent.click(botsTab)
    const restoredBotsScroll = container.querySelector<HTMLElement>(
      '.orca-ms-split-upper, .orca-ms-split-single'
    )
    const restoredLowerOuter = container.querySelector<HTMLElement>(
      '.orca-ms-split-lower:not(.is-collapsed)'
    )
    const restoredFallbackBody = container.querySelector<HTMLElement>('.orca-ms-fallback-body')
    expect(restoredBotsScroll?.scrollTop).toBe(48)
    expect(restoredFallbackBody?.scrollTop).toBe(246)
    expect(restoredLowerOuter?.scrollTop).toBe(0)

    // Compact width (220px): directory unread caps at 99 (11->10 stays distinct, 100->99+), Working caps at 9+, 0 Bots unread announces 0 active.
    const compactInputRef = { current: null }
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 220, 96)
    )
    const compactHeader = (sessionDoneUnreadCount: number, botDoneUnreadCount: number) => (
      <MinimalSidebarHeader
        view="status"
        sessionDoneUnreadCount={sessionDoneUnreadCount}
        sessionUrgentCount={12}
        botDoneUnreadCount={botDoneUnreadCount}
        botUrgentCount={0}
        workingCount={14}
        workingBadgeStatus="working"
        canCollapseAll
        allCollapsed={false}
        onToggleCollapseAll={NOOP}
        devices={[]}
        activeDevice="all"
        query=""
        searchInputRef={compactInputRef}
        onSelectView={NOOP}
        onSelectDevice={NOOP}
        onQueryChange={NOOP}
        onOpenPalette={NOOP}
        onOpenAddProject={NOOP}
        onOpenNewWorkspace={NOOP}
        onOpenNewBot={NOOP}
        deviceMenuHandlers={{
          hiddenDeviceCount: 0,
          onRenameDevice: NOOP,
          onResetDeviceAlias: NOOP,
          onToggleDeviceConnection: NOOP,
          onHideDevice: NOOP,
          onRemoveDevice: NOOP,
          onOpenHiddenDevices: NOOP,
          onOpenRemoteSettings: NOOP
        }}
      />
    )
    const headerView = render(compactHeader(12, 11))
    const q = within(headerView.container)
    const badgeOf = (name: string) =>
      q.getByRole('tab', { name }).querySelector('.orca-ms-view-cnt')?.textContent ?? null
    expect([
      badgeOf('Sessions, 12 unread'),
      badgeOf('Bots, 11 unread'),
      badgeOf('Working, 14 active to follow up')
    ]).toEqual(['12', '11', '9+'])
    expect(
      q.getByRole('textbox', { name: 'Filter minimal sidebar' }).getAttribute('placeholder')
    ).toBe('Search…')

    headerView.rerender(compactHeader(11, 10))
    expect([badgeOf('Sessions, 11 unread'), badgeOf('Bots, 10 unread')]).toEqual(['11', '10'])

    headerView.rerender(compactHeader(10, 100))
    expect([badgeOf('Sessions, 10 unread'), badgeOf('Bots, 100 unread')]).toEqual(['10', '99+'])

    headerView.rerender(compactHeader(100, 0))
    expect([badgeOf('Sessions, 100 unread'), badgeOf('Bots, 0 active')]).toEqual(['99+', null])
  })

  it('wires CopyTabIdMenuItem on Bot menus, omits copy on uninitialized Bot Home, and renders flat alignment for Bot Home and Topic rows', async () => {
    const initializedBot = makeTestBot({
      id: 'bot-init',
      name: 'Reviewer',
      folderWorkspaceId: 'fw-bot-init',
      chatSessionId: 'sess-home-init'
    })
    const uninitializedBot = makeTestBot({
      id: 'bot-new',
      name: 'Fresh Bot',
      folderWorkspaceId: 'fw-bot-new',
      chatSessionId: null
    })
    const botHomeWsKey = folderWorkspaceKey('fw-bot-init')
    useAppStore.setState({
      folderWorkspaces: [
        makeFolder('fw-bot-init', 'Reviewer', '/work/reviewer'),
        makeFolder('fw-bot-new', 'Fresh', '/work/fresh')
      ],
      unifiedTabsByWorktree: {
        [botHomeWsKey]: [
          makeChatTab('agent-chat-tab-v1-reopened', botHomeWsKey, 'sess-topic-1', 'Topic One')
        ],
        'folder:fw-pty': [makeTerminalTab('tab-pty-1', 'folder:fw-pty', 'pty-entity-9', 'Shell')]
      }
    })

    const onCopyText = vi.fn()
    const botChatHandlers = {
      onRenameSession: NOOP,
      onMarkRowRead: NOOP,
      onMarkRowUnread: NOOP,
      onSettleRow: NOOP,
      onRestoreRow: NOOP,
      onCopyText,
      onDeleteSession: NOOP
    }
    const sessionHandlers = {
      ...botChatHandlers,
      onTogglePinSession: NOOP,
      onCloseSessionTab: NOOP,
      onDeleteSessionBranch: NOOP
    }

    const topicRow: MinimalSidebarRow = {
      id: 'chat:local\u0000bot-init:topic-1',
      kind: 'chat',
      isTopicChat: true,
      origin: 'side',
      botKey: botRefKey(initializedBot),
      botId: initializedBot.id,
      botName: initializedBot.name,
      hostId: 'local',
      hostLabel: 'Local',
      title: 'Topic One',
      summary: '',
      status: 'done_unread',
      unread: true,
      lastActivityAt: 1_000,
      repoName: '',
      branch: '',
      path: '/work/reviewer',
      selected: false,
      target: {
        kind: 'chat',
        bot: initializedBot,
        chat: makeChat({
          chatId: 'topic-1',
          liveSessionId: 'sess-topic-1',
          title: 'Topic One'
        })
      }
    }
    const initHomeRow: MinimalSidebarRow = {
      ...topicRow,
      id: `bot-home:${botRefKey(initializedBot)}`,
      kind: 'bot_home',
      isHomeChat: true,
      isTopicChat: false,
      origin: 'home',
      title: 'Home Chat',
      status: 'idle',
      unread: false,
      target: { kind: 'bot_home', bot: initializedBot }
    }
    const uninitHomeRow: MinimalSidebarRow = {
      ...initHomeRow,
      id: `bot-home:${botRefKey(uninitializedBot)}`,
      botKey: botRefKey(uninitializedBot),
      botId: uninitializedBot.id,
      botName: uninitializedBot.name,
      title: 'Home Chat',
      target: { kind: 'bot_home', bot: uninitializedBot }
    }
    const closedPtyRow: MinimalSidebarRow = {
      id: 'closed-pty-1',
      kind: 'closed_session',
      botKey: null,
      botName: null,
      hostId: 'local',
      hostLabel: 'Local',
      title: 'Old PTY',
      summary: '',
      status: 'idle',
      unread: false,
      lastActivityAt: 1_000,
      repoName: 'Alpha',
      branch: '',
      path: '/work/alpha',
      selected: false,
      sessionId: 'pty-hist-1',
      target: {
        kind: 'closed_session',
        sessionId: 'pty-hist-1',
        workspaceId: 'folder:fw-pty',
        hostId: 'local',
        isStructuredChat: false
      }
    }
    const openPtyNoSessionRow: MinimalSidebarRow = {
      ...closedPtyRow,
      id: 'open-pty-1',
      kind: 'session',
      title: 'Live PTY',
      sessionId: null,
      target: {
        kind: 'session',
        worktreeId: 'folder:fw-pty',
        hostId: 'local',
        tabId: 'tab-pty-1',
        paneKey: 'pane-1',
        sessionId: null,
        isStructuredChat: false
      }
    }

    // 1. Live Bot Topic menu renders Copy Tab ID (with real reopened unifiedTab.id) and Copy session ID.
    const topicView = render(
      <MinimalSidebarBotChatContextMenu row={topicRow} handlers={botChatHandlers}>
        <button type="button">Open Topic Menu</button>
      </MinimalSidebarBotChatContextMenu>
    )
    fireEvent.contextMenu(screen.getByText('Open Topic Menu'))
    const copyTabItem = await screen.findByRole('menuitem', { name: 'Copy Tab ID' })
    expect(screen.getByRole('menuitem', { name: 'Copy session ID' })).toBeTruthy()
    await act(async () => {
      fireEvent.click(copyTabItem)
      await Promise.resolve()
    })
    expect(writeClipboardText).toHaveBeenCalledWith(
      'orcaTabId: agent-chat-tab-v1-reopened\ntabKind: chat\norcaSessionId: sess-topic-1'
    )
    fireEvent.contextMenu(screen.getByText('Open Topic Menu'))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Copy session ID' }))
    expect(onCopyText).toHaveBeenCalledWith('sess-topic-1')
    topicView.unmount()

    // 2. Uninitialized idle Bot Home menu omits read/unread, Copy Tab ID, Copy session ID, and keeps no dangling separator.
    const uninitView = render(
      <MinimalSidebarBotChatContextMenu row={uninitHomeRow} handlers={botChatHandlers}>
        <button type="button">Open Uninit Home Menu</button>
      </MinimalSidebarBotChatContextMenu>
    )
    fireEvent.contextMenu(screen.getByText('Open Uninit Home Menu'))
    expect(await screen.findByRole('menuitem', { name: 'Bot settings…' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Mark as read' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'Mark as unread' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'Copy Tab ID' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'Copy session ID' })).toBeNull()
    expect(document.querySelector('[data-slot="context-menu-separator"]')).toBeNull()
    uninitView.unmount()

    // 3. Closed PTY omits Copy Tab ID and keeps Copy session ID; open PTY without sessionId shows Copy Tab ID only.
    const closedPtyView = render(
      <MinimalSidebarSessionContextMenu row={closedPtyRow} settled handlers={sessionHandlers}>
        <button type="button">Open Closed PTY</button>
      </MinimalSidebarSessionContextMenu>
    )
    fireEvent.contextMenu(screen.getByText('Open Closed PTY'))
    expect(await screen.findByRole('menuitem', { name: 'Copy session ID' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Copy Tab ID' })).toBeNull()
    closedPtyView.unmount()

    const openPtyView = render(
      <MinimalSidebarSessionContextMenu row={openPtyNoSessionRow} handlers={sessionHandlers}>
        <button type="button">Open Live PTY</button>
      </MinimalSidebarSessionContextMenu>
    )
    fireEvent.contextMenu(screen.getByText('Open Live PTY'))
    const ptyCopyTab = await screen.findByRole('menuitem', { name: 'Copy Tab ID' })
    expect(screen.queryByRole('menuitem', { name: 'Copy session ID' })).toBeNull()
    await act(async () => {
      fireEvent.click(ptyCopyTab)
      await Promise.resolve()
    })
    expect(writeClipboardText).toHaveBeenLastCalledWith(
      'orcaTabId: tab-pty-1\ntabKind: terminal\nterminalTabId: pty-entity-9'
    )
    openPtyView.unmount()

    // 4. Flat Bot alignment (#7) + Fallback body scrollbar (F4): Home Chat and Topic Chat share one indent level.
    const group: MinimalSidebarBotGroup = {
      bot: {
        botKey: botRefKey(initializedBot),
        bot: initializedBot,
        name: initializedBot.name,
        hostId: 'local',
        hostLabel: 'Local',
        offline: false,
        sidebarIndex: 0,
        listedNeedsOwner: 0,
        fallbackStatus: 'idle',
        homeStatus: 'idle',
        fallbackUnread: false,
        active: false
      },
      homeRow: initHomeRow,
      topicRows: [topicRow],
      rows: [initHomeRow, topicRow],
      counts: { needsYou: 0, failed: 0, working: 0, doneUnread: 1, urgent: 1 },
      dotStatus: 'done_unread',
      countTone: 'green',
      priority: 1,
      lastActivityAt: 1_000
    }
    const { container } = render(
      <MinimalSidebarDrag disabled={false} onReorder={NOOP} onSettle={NOOP} onRestore={NOOP}>
        <MinimalSidebarBotsView
          groups={[group]}
          personalProjectSessions={[openPtyNoSessionRow]}
          personalSessionsOpen
          onTogglePersonalSessions={NOOP}
          expandedBotKeys={new Set([botRefKey(initializedBot)])}
          query=""
          now={2_000}
          onToggleBot={NOOP}
          onSelectBot={NOOP}
          onSelectRow={NOOP}
          onSettleRow={NOOP}
          onHoverStart={NOOP}
          onHoverEnd={NOOP}
          sessionMenuHandlers={sessionHandlers}
          botMenuHandlers={{
            onRenameBot: NOOP,
            onToggleBotPaused: NOOP,
            onMarkBotRead: NOOP,
            onCopyText,
            onShareBot: NOOP,
            onOpenBotSettings: NOOP
          }}
          botChatMenuHandlers={botChatHandlers}
        />
      </MinimalSidebarDrag>
    )

    const childrenContainer = container.querySelector<HTMLElement>('[data-bot-conversations]')!
    expect(childrenContainer.querySelector('[data-bot-topic-indent]')).toBeNull()
    expect(childrenContainer.querySelector('.orca-ms-bot-topics')).toBeNull()
    expect(childrenContainer.firstElementChild?.hasAttribute('data-bot-home-row')).toBe(true)
    const topicEl = childrenContainer.querySelector<HTMLElement>('[data-bot-topic-row]')!
    // Topic row sits directly inside its drag item wrapper as a direct sibling of Home Chat (no nested indent container).
    expect(topicEl.parentElement?.classList.contains('orca-ms-drag-item')).toBe(true)
    expect(topicEl.parentElement?.parentElement).toBe(childrenContainer)
    expect(childrenContainer.firstElementChild?.querySelector('[aria-roledescription]')).toBeNull()
    expect(topicEl.querySelector('[aria-roledescription="sortable"]')).toBeTruthy()
    // Follow-up F4: expanded fallback group body owns .scrollbar-sleek independently of its sticky header.
    const fallbackBody = container.querySelector<HTMLElement>('.orca-ms-fallback-body')
    expect(fallbackBody?.classList.contains('scrollbar-sleek')).toBe(true)
  })

  it('opens failed background worker workspace in Working view and falls back to Bot Home when unavailable (B3)', () => {
    const now = FIXED_NOW
    const botHome = makeFolder('fw-cto-b3', 'CTO Home', '/work/cto', now - 1_000)
    const ctoBot = makeTestBot({
      id: 'cto-b3',
      name: 'CTO Bot',
      folderWorkspaceId: 'fw-cto-b3',
      chatSessionId: 'sess-cto-b3'
    })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Repo fixture.
    const repo = {
      id: 'repo-b3',
      path: '/work/repo-b3',
      displayName: 'Repo B3',
      connectionId: null
    } as unknown as Repo
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Worktree fixture.
    const workerWorktree = {
      id: 'repo-b3::/work/repo-b3-worker',
      repoId: 'repo-b3',
      path: '/work/repo-b3-worker',
      branch: 'worker-fix',
      displayName: 'worker-fix',
      isMainWorktree: false,
      isArchived: false,
      hostId: 'local',
      lastActivityAt: now - 500,
      botOwner: { botId: ctoBot.id, installationId: 'inst-local' }
    } as unknown as Worktree
    const workerTab: Tab = {
      ...makeChatTab('tab-worker-fail', workerWorktree.id, 'sess-worker-fail', 'Worker crash'),
      agentSessionAgent: 'codex'
    }

    mockBotsState.bots = [ctoBot]
    mockBotsState.homes = [botHome]
    useAppStore.setState({
      repos: [repo],
      worktreesByRepo: { [repo.id]: [workerWorktree] },
      unifiedTabsByWorktree: { [workerWorktree.id]: [workerTab] },
      activeWorktreeId: null,
      activeWorkspaceExecutionHostId: null
    })
    useAppStore.getState().setAgentStatus(
      chatPaneKey('sess-worker-fail'),
      {
        state: 'done',
        agentType: 'codex',
        prompt: 'Worker failed',
        mainAgent: { state: 'done', stateStartedAt: now - 400, outcome: 'failure' }
      },
      'Worker crash',
      { updatedAt: now - 400, stateStartedAt: now - 400 },
      { tabId: workerTab.id, worktreeId: workerWorktree.id },
      { structuredHostOwned: true, terminalResumeEligible: false }
    )

    const onOpenTarget = vi.fn()
    const { container } = render(<MinimalSidebar onOpenTarget={onOpenTarget} />)
    fireEvent.click(screen.getByRole('tab', { name: /^Working,/ }))

    const failedWorkerBtn = container.querySelector<HTMLButtonElement>(
      '[data-working-bg-source="failed_worker"]'
    )
    expect(failedWorkerBtn).toBeTruthy()
    fireEvent.click(failedWorkerBtn!)

    expect(useAppStore.getState().activeWorktreeId).toBe(workerWorktree.id)
    expect(useAppStore.getState().activeWorkspaceExecutionHostId).toBe('local')
    expect(onOpenTarget).toHaveBeenCalledTimes(1)
    expect(mockOpenBotHomeTab).not.toHaveBeenCalled()

    // Counterexample: when worker worktree is unavailable, clicking falls back to Bot Home.
    const lookupSpy = vi
      .spyOn(useAppStore.getState(), 'getKnownWorktreeById')
      .mockReturnValue(undefined)
    fireEvent.click(failedWorkerBtn!)
    lookupSpy.mockRestore()
    expect(mockOpenBotHomeTab).toHaveBeenCalledWith(ctoBot)
  })

  function seedMixedOfflineBots() {
    const localHome = makeFolder('fw-online-bot', 'Online Home', '/work/online', FIXED_NOW - 1_000)
    const remoteHome: FolderWorkspace = {
      ...makeFolder('fw-offline-bot', 'Offline Home', '/remote/offline', FIXED_NOW - 1_000),
      executionHostId: 'runtime:offline-env'
    }
    const onlineBot = makeTestBot({
      id: 'online-bot',
      name: 'Online Bot',
      folderWorkspaceId: 'fw-online-bot',
      chatSessionId: 'sess-online'
    })
    const offlineBot = stampBotHost(
      'runtime:offline-env',
      makeTestBot({
        id: 'offline-bot',
        name: 'Offline Remote Bot',
        folderWorkspaceId: 'fw-offline-bot',
        chatSessionId: 'sess-offline'
      })
    )
    mockBotsState.bots = [onlineBot, offlineBot]
    mockBotsState.homes = [localHome, remoteHome]
    useAppStore.setState({
      activeWorktreeId: folderWorkspaceKey(remoteHome.id),
      activeWorkspaceExecutionHostId: 'runtime:offline-env'
    })
    return {
      onlineKey: botRefKey(onlineBot),
      offlineKey: botRefKey(offlineBot),
      offlineBot,
      remoteHome
    }
  }

  it('includes active offline Bots in Bots view collapse-all and expand-all toggles (B5)', () => {
    const { onlineKey, offlineKey, offlineBot, remoteHome } = seedMixedOfflineBots()
    const { container } = render(<MinimalSidebar onOpenTarget={NOOP} />)
    fireEvent.click(screen.getByRole('tab', { name: /^Bots,/ }))

    expect(container.querySelector(`[data-bot-conversations="${offlineKey}"]`)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }))
    expect(readMinimalSidebarPrefs().folds.openBotKeys[onlineKey]).toBe(false)
    expect(readMinimalSidebarPrefs().folds.openBotKeys[offlineKey]).toBe(false)
    expect(container.querySelector(`[data-bot-conversations="${offlineKey}"]`)).toBeNull()
    expect(container.querySelector(`[data-bot-conversations="${onlineKey}"]`)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }))
    expect(readMinimalSidebarPrefs().folds.openBotKeys[onlineKey]).toBe(true)
    expect(readMinimalSidebarPrefs().folds.openBotKeys[offlineKey]).toBe(true)
    expect(container.querySelector(`[data-bot-conversations="${offlineKey}"]`)).toBeTruthy()
    expect(container.querySelector(`[data-bot-conversations="${onlineKey}"]`)).toBeTruthy()

    cleanup()
    mockBotsState.bots = [offlineBot]
    mockBotsState.homes = [remoteHome]
    render(<MinimalSidebar onOpenTarget={NOOP} />)
    const onlyOfflineCollapse = screen.getByRole('button', { name: 'Collapse all' })
    expect(onlyOfflineCollapse.hasAttribute('disabled')).toBe(false)
    fireEvent.click(onlyOfflineCollapse)
    expect(readMinimalSidebarPrefs().folds.openBotKeys[offlineKey]).toBe(false)
    expect(screen.getByRole('button', { name: 'Expand all' })).toBeTruthy()
  })

  it('shows HoverPeek on expanded offline active Bot rows', () => {
    const { onlineKey, offlineKey } = seedMixedOfflineBots()
    const { container } = render(<MinimalSidebar onOpenTarget={NOOP} />)
    fireEvent.click(screen.getByRole('tab', { name: /^Bots,/ }))

    const homeRow = (key: string) =>
      container.querySelector<HTMLElement>(
        `[data-bot-conversations="${key}"] [data-bot-home-row] .orca-ms-row`
      )
    fireEvent.mouseEnter(homeRow(offlineKey)!)
    expect(document.querySelector('.orca-ms-peek')?.textContent).toContain('Offline Remote Bot')

    fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }))
    expect(document.querySelector('.orca-ms-peek')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }))

    fireEvent.mouseEnter(homeRow(onlineKey)!)
    expect(document.querySelector('.orca-ms-peek')?.textContent).toContain('Online Bot')
    fireEvent.mouseEnter(homeRow(offlineKey)!)
    expect(document.querySelector('.orca-ms-peek')?.textContent).toContain('Offline Remote Bot')

    expect(mockBotSubscriptions).toHaveBeenCalled()
    for (const [props] of mockBotSubscriptions.mock.calls) {
      expect(props.itemsSubscribedBotKeys.has(offlineKey)).toBe(false)
      expect(props.chatSubscribedBotKeys.has(offlineKey)).toBe(false)
    }
  })
})
