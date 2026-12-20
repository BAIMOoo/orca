// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { flushSync } from 'react-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { botRefKey } from '@/lib/bot-hosts'
import { useAppStore } from '@/store/index'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import type * as MinimalSidebarBotSubscriptionsModule from './MinimalSidebarBotSubscriptions'
import MinimalSidebar from './MinimalSidebar'
import { resetMinimalSidebarPrefsForTest } from './minimal-sidebar-prefs'

type BotSubProps = {
  cache: MinimalSidebarBotSubscriptionsModule.MinimalSidebarLiveBotCache
}

const { mockBotsState, mockOpenBotHomeTab, mockOpenBotChatTab, cacheRef } = vi.hoisted(() => {
  const mockBotsState: { enabled: boolean; bots: Bot[]; homes: FolderWorkspace[] } = {
    enabled: true,
    bots: [],
    homes: []
  }
  const cacheRef: {
    current: MinimalSidebarBotSubscriptionsModule.MinimalSidebarLiveBotCache | null
  } = { current: null }
  return {
    mockBotsState,
    mockOpenBotHomeTab: vi.fn<(bot: Bot) => Promise<boolean>>(() => Promise.resolve(true)),
    mockOpenBotChatTab: vi.fn<() => Promise<boolean>>(() => Promise.resolve(true)),
    cacheRef
  }
})

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() }
}))

vi.mock('@/lib/bot-catalog', () => ({
  useBotsEnabled: () => mockBotsState.enabled,
  readBotsEnabled: () => mockBotsState.enabled,
  useBots: () => mockBotsState.bots,
  useBotHomeWorkspaces: () => mockBotsState.homes,
  readBots: () => mockBotsState.bots,
  readBotAvatarPng: () => Promise.resolve(null),
  openBotHomeTab: (bot: Bot) => mockOpenBotHomeTab(bot)
}))

vi.mock('@/components/bots/bot-session-open', () => ({
  openBotChatTab: () => mockOpenBotChatTab()
}))

vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => vi.fn(() => Promise.resolve(true))
}))

vi.mock('./MinimalSidebarBotSubscriptions', async (importOriginal) => {
  const actual = await importOriginal<typeof MinimalSidebarBotSubscriptionsModule>()
  return {
    ...actual,
    MinimalSidebarBotSubscriptions: (props: BotSubProps) => {
      cacheRef.current = props.cache
      return null
    }
  }
})

const FIXED_NOW = 1_700_000_050_000

function makeFolder(
  id: string,
  name: string,
  folderPath: string,
  at = FIXED_NOW - 1_000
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
    lastActivityAt: at,
    createdAt: at,
    updatedAt: at
  } as unknown as FolderWorkspace
}

function makeChatTab(
  id: string,
  worktreeId: string,
  sessionId: string,
  label: string,
  isPinned = false
): Tab {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal structured chat Tab fixture.
  return {
    id,
    worktreeId,
    contentType: 'agent-session',
    entityId: sessionId,
    label,
    isPinned,
    createdAt: FIXED_NOW - 5_000,
    lastFocusedAt: FIXED_NOW - 5_000
  } as unknown as Tab
}

function makeChat(overrides: Partial<BotChatTreeChat> & { chatId: string }): BotChatTreeChat {
  return {
    title: overrides.chatId,
    origin: 'side',
    live: 'idle',
    lastActiveAt: FIXED_NOW - 1_000,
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

function rowElementByTitle(scope: HTMLElement, title: string): HTMLElement {
  const titleEl = within(scope).getByText(title)
  const rowEl = titleEl.closest<HTMLElement>('.orca-ms-row')
  if (!rowEl) {
    throw new Error(`Missing .orca-ms-row for ${title}`)
  }
  return rowEl
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(Date, 'now').mockReturnValue(FIXED_NOW)
  window.localStorage.clear()
  resetMinimalSidebarPrefsForTest()
  resetStore()
  cacheRef.current = null
  mockBotsState.enabled = true
  mockBotsState.bots = []
  mockBotsState.homes = []
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      ui: { writeClipboardText: vi.fn(() => Promise.resolve()) },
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

describe('MinimalSidebar v3.3 6-state UI wiring', () => {
  it('wires mark-read, mark-unread, independent header badges, non-clearing row clicks, and settling read rows', async () => {
    const folderA = makeFolder('fw-alpha', 'Alpha', '/work/alpha')
    const ctoHome = makeFolder('fw-cto', 'CTO Home', '/work/cto')
    const helperHome = makeFolder('fw-helper', 'Helper Home', '/work/helper')
    const ctoBot = makeTestBot({
      id: 'cto',
      name: 'CTO Bot',
      folderWorkspaceId: 'fw-cto',
      chatSessionId: 'home-cto'
    })
    const helperBot = makeTestBot({
      id: 'helper',
      name: 'Helper Bot',
      folderWorkspaceId: 'fw-helper',
      chatSessionId: 'home-helper'
    })
    const alphaKey = folderWorkspaceKey('fw-alpha')
    mockBotsState.bots = [ctoBot, helperBot]
    mockBotsState.homes = [ctoHome, helperHome]
    useAppStore.setState({
      folderWorkspaces: [folderA],
      unifiedTabsByWorktree: {
        [alphaKey]: [
          makeChatTab('tab-done', alphaKey, 'sess-done', 'Done Session', true),
          makeChatTab('tab-work', alphaKey, 'sess-work', 'Running Session'),
          makeChatTab('tab-blank', alphaKey, 'sess-blank', 'Blank Session'),
          makeChatTab('tab-stop', alphaKey, 'sess-stop', 'Stopped Session')
        ]
      }
    })
    const { setAgentStatus } = useAppStore.getState()
    const metaOpts = { structuredHostOwned: true, terminalResumeEligible: false } as const
    setAgentStatus(
      chatPaneKey('sess-done'),
      {
        state: 'done',
        agentType: 'codex',
        prompt: 'All checks passed',
        mainAgent: { state: 'done', stateStartedAt: FIXED_NOW - 2_000, outcome: 'success' }
      },
      'Done Session',
      { updatedAt: FIXED_NOW - 2_000, stateStartedAt: FIXED_NOW - 2_000 },
      { tabId: 'tab-done', worktreeId: alphaKey },
      metaOpts
    )
    setAgentStatus(
      chatPaneKey('sess-work'),
      {
        state: 'working',
        agentType: 'codex',
        prompt: 'Running build',
        mainAgent: { state: 'working', stateStartedAt: FIXED_NOW - 1_500 }
      },
      'Running Session',
      { updatedAt: FIXED_NOW - 1_500, stateStartedAt: FIXED_NOW - 1_500 },
      { tabId: 'tab-work', worktreeId: alphaKey },
      metaOpts
    )
    setAgentStatus(
      chatPaneKey('sess-stop'),
      {
        state: 'done',
        agentType: 'codex',
        prompt: 'Stopped by user',
        mainAgent: {
          state: 'done',
          stateStartedAt: FIXED_NOW - 1_000,
          outcome: 'cancellation'
        }
      },
      'Stopped Session',
      { updatedAt: FIXED_NOW - 1_000, stateStartedAt: FIXED_NOW - 1_000 },
      { tabId: 'tab-stop', worktreeId: alphaKey },
      metaOpts
    )

    const onOpenTarget = vi.fn()
    const { container } = render(<MinimalSidebar onOpenTarget={onOpenTarget} />)
    const ctoKey = botRefKey(ctoBot)
    act(() => {
      cacheRef.current?.setChats(
        ctoKey,
        [
          makeChat({
            chatId: 'home-cto',
            origin: 'home',
            title: 'Home Chat',
            unread: true,
            turnVerdict: 'success',
            turnVerdictAt: FIXED_NOW - 1_200,
            turnDone: { paneKey: chatPaneKey('home-cto'), at: FIXED_NOW - 1_200 }
          })
        ],
        true
      )
    })

    const sessionsTab = () => screen.getByRole('tab', { name: /^Sessions,/ })
    const botsTab = () => screen.getByRole('tab', { name: /^Bots,/ })
    const workingTab = () => screen.getByRole('tab', { name: /^Working,/ })
    const footerGreenCount = () => container.querySelector('.orca-ms-stat.is-green')?.textContent

    // 1. Sessions shows total scoped green unread (2) while Bots reflects pure Bot green unread (1); Working shows 1 blue.
    expect(sessionsTab().getAttribute('aria-label')).toBe('Sessions, 2 unread')
    expect(sessionsTab().querySelector('.orca-ms-view-cnt.is-green')?.textContent).toBe('2')
    expect(botsTab().getAttribute('aria-label')).toBe('Bots, 1 unread')
    expect(botsTab().querySelector('.orca-ms-view-cnt.is-green')?.textContent).toBe('1')
    expect(workingTab().querySelector('.orca-ms-view-cnt.is-blue')?.textContent).toBe('1')
    expect(footerGreenCount()).toBe('2')

    // 2. Clicking a green session row navigates without clearing green or decrementing unread count.
    const doneRowBefore = rowElementByTitle(container, 'Done Session')
    const doneDotBefore = doneRowBefore.querySelector('.orca-ms-dot.is-done-unread')
    expect(doneDotBefore).toBeTruthy()
    expect(doneDotBefore?.getAttribute('data-minimal-settled-symbol')).toBeNull()
    expect(doneDotBefore?.querySelector('svg.orca-ms-settled-check')).toBeNull()
    expect(doneRowBefore.textContent).toContain('Done · unread')
    expect(doneRowBefore.querySelector('button[data-minimal-mark-read]')).toBeTruthy()
    expect(doneRowBefore.querySelector('button[data-minimal-settle]')).toBeTruthy()

    fireEvent.click(doneRowBefore.querySelector<HTMLButtonElement>('.orca-ms-row-main')!)
    expect(onOpenTarget).toHaveBeenCalledTimes(1)
    expect(
      rowElementByTitle(container, 'Done Session').querySelector('.orca-ms-dot.is-done-unread')
    ).toBeTruthy()
    expect(sessionsTab().querySelector('.orca-ms-view-cnt.is-green')?.textContent).toBe('2')
    expect(botsTab().querySelector('.orca-ms-view-cnt.is-green')?.textContent).toBe('1')

    // 3. Clicking trailing [data-minimal-mark-read] on personal project decrements Sessions without changing Bots.
    onOpenTarget.mockClear()
    const markReadBtn = rowElementByTitle(
      container,
      'Done Session'
    ).querySelector<HTMLButtonElement>('button[data-minimal-mark-read]')!
    expect(markReadBtn.getAttribute('aria-label')).toBe('Mark as read')
    expect(markReadBtn.getAttribute('title')).toBe('Mark as read')
    fireEvent.click(markReadBtn)
    expect(onOpenTarget).not.toHaveBeenCalled()

    const doneRowGray = rowElementByTitle(container, 'Done Session')
    const doneDotGray = doneRowGray.querySelector('.orca-ms-dot.is-idle')
    expect(doneDotGray).toBeTruthy()
    expect(doneDotGray?.getAttribute('data-minimal-settled-symbol')).toBeNull()
    expect(doneDotGray?.querySelector('svg.orca-ms-settled-check')).toBeNull()
    expect(doneRowGray.querySelector('button[data-minimal-mark-read]')).toBeNull()
    expect(doneRowGray.querySelector('button[data-minimal-settle]')).toBeTruthy()
    expect(sessionsTab().querySelector('.orca-ms-view-cnt.is-green')?.textContent).toBe('1')
    expect(botsTab().querySelector('.orca-ms-view-cnt.is-green')?.textContent).toBe('1')
    expect(footerGreenCount()).toBe('1')

    // 4. Switch to Bots view: green Home Chat has [data-minimal-mark-read] and NO [data-minimal-settle].
    fireEvent.click(botsTab())
    const homeRow = container.querySelector<HTMLElement>('[data-bot-home-row] .orca-ms-row')!
    expect(homeRow.querySelector('.orca-ms-dot.is-done-unread')).toBeTruthy()
    expect(homeRow.querySelector('button[data-minimal-mark-read]')).toBeTruthy()
    expect(homeRow.querySelector('button[data-minimal-settle]')).toBeNull()

    // Clicking Home Chat keeps it green.
    fireEvent.click(homeRow.querySelector<HTMLButtonElement>('.orca-ms-row-main')!)
    expect(container.querySelector('[data-bot-home-row] .orca-ms-dot.is-done-unread')).toBeTruthy()

    // Marking the final green row read causes Sessions & Bots badges to vanish and Bots aria-label never falls back to botCount.
    fireEvent.click(homeRow.querySelector<HTMLButtonElement>('button[data-minimal-mark-read]')!)
    expect(container.querySelector('[data-bot-home-row] .orca-ms-dot.is-idle')).toBeTruthy()
    expect(sessionsTab().querySelector('.orca-ms-view-cnt')).toBeNull()
    expect(botsTab().querySelector('.orca-ms-view-cnt')).toBeNull()
    expect(botsTab().getAttribute('aria-label')).toBe('Bots, 0 active')
    expect(workingTab().querySelector('.orca-ms-view-cnt.is-blue')?.textContent).toBe('1')
    expect(footerGreenCount()).toBe('0')

    // 5. Right-click Mark as unread restores green on read Home Chat and read project session, never on blank/stopped rows.
    fireEvent.contextMenu(container.querySelector<HTMLElement>('[data-bot-home-row] .orca-ms-row')!)
    const homeMarkUnread = await screen.findByRole('menuitem', { name: 'Mark as unread' })
    expect(screen.queryByRole('menuitem', { name: 'Mark as read' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'Settle' })).toBeNull()
    fireEvent.click(homeMarkUnread)
    expect(container.querySelector('[data-bot-home-row] .orca-ms-dot.is-done-unread')).toBeTruthy()
    expect(sessionsTab().querySelector('.orca-ms-view-cnt.is-green')?.textContent).toBe('1')
    expect(botsTab().querySelector('.orca-ms-view-cnt.is-green')?.textContent).toBe('1')
    expect(botsTab().getAttribute('aria-label')).toBe('Bots, 1 unread')

    fireEvent.click(sessionsTab())
    fireEvent.contextMenu(rowElementByTitle(container, 'Done Session'))
    const sessMarkUnread = await screen.findByRole('menuitem', { name: 'Mark as unread' })
    expect(screen.getByRole('menuitem', { name: 'Settle' })).toBeTruthy()
    fireEvent.click(sessMarkUnread)
    expect(
      rowElementByTitle(container, 'Done Session').querySelector('.orca-ms-dot.is-done-unread')
    ).toBeTruthy()
    expect(sessionsTab().querySelector('.orca-ms-view-cnt.is-green')?.textContent).toBe('2')
    expect(botsTab().querySelector('.orca-ms-view-cnt.is-green')?.textContent).toBe('1')

    // Mark Done Session read again, then settle it while gray via trailing [data-minimal-settle].
    fireEvent.click(
      rowElementByTitle(container, 'Done Session').querySelector<HTMLButtonElement>(
        'button[data-minimal-mark-read]'
      )!
    )
    expect(
      rowElementByTitle(container, 'Done Session').querySelector('.orca-ms-dot.is-idle')
    ).toBeTruthy()

    for (const nonUnreadTitle of ['Blank Session', 'Stopped Session']) {
      fireEvent.contextMenu(rowElementByTitle(container, nonUnreadTitle))
      expect(await screen.findByRole('menuitem', { name: 'Settle' })).toBeTruthy()
      expect(screen.queryByRole('menuitem', { name: 'Mark as read' })).toBeNull()
      expect(screen.queryByRole('menuitem', { name: 'Mark as unread' })).toBeNull()
      fireEvent.keyDown(document.body, { key: 'Escape' })
    }

    await act(async () => {
      fireEvent.click(
        rowElementByTitle(container, 'Done Session').querySelector<HTMLButtonElement>(
          'button[data-minimal-settle]'
        )!
      )
      await Promise.resolve()
    })

    // Open Settled drawer and verify Done Session sits there with purple check .is-settled symbol and restore button.
    fireEvent.click(screen.getByRole('button', { name: /Settled/ }))
    const drawer = screen.getByRole('region', { name: 'Settled' })
    const settledRow = rowElementByTitle(drawer, 'Done Session')
    const settledDot = settledRow.querySelector('.orca-ms-dot.is-settled')
    expect(settledDot).toBeTruthy()
    expect(settledDot?.getAttribute('data-minimal-settled-symbol')).toBe('check')
    const settledCheckSvg = settledDot?.querySelector('svg.orca-ms-settled-check')
    expect(settledCheckSvg).toBeTruthy()
    expect(settledCheckSvg?.getAttribute('aria-hidden')).toBe('true')
    expect(settledRow.querySelector('button[data-minimal-restore]')).toBeTruthy()
    expect(settledRow.querySelector('button[data-minimal-mark-read]')).toBeNull()
    expect(settledRow.querySelector('button[data-minimal-settle]')).toBeNull()
  })

  it('keeps settled rows purple when opened, restores as gray, and renders .orca-ms-peek-source on live Home Chat', async () => {
    const ctoHome = makeFolder('fw-cto-2', 'CTO Home', '/work/cto-2')
    const ctoBot = makeTestBot({
      id: 'cto-2',
      name: 'CTO Bot',
      folderWorkspaceId: 'fw-cto-2',
      chatSessionId: 'home-cto-2'
    })
    mockBotsState.bots = [ctoBot]
    mockBotsState.homes = [ctoHome]

    const onOpenTarget = vi.fn()
    const { container } = render(<MinimalSidebar onOpenTarget={onOpenTarget} />)
    const ctoKey = botRefKey(ctoBot)
    act(() => {
      cacheRef.current?.setChats(
        ctoKey,
        [
          makeChat({
            chatId: 'home-cto-2',
            origin: 'home',
            title: 'Home Chat',
            live: 'idle',
            running: [
              {
                key: 'w-1',
                title: 'Worker 1',
                dispatchId: 'd-1',
                agent: 'codex',
                state: 'running',
                startedAt: FIXED_NOW - 1_000
              },
              {
                key: 'w-2',
                title: 'Worker 2',
                dispatchId: 'd-2',
                agent: 'codex',
                state: 'running',
                startedAt: FIXED_NOW - 900
              }
            ],
            runningTotal: 2
          }),
          makeChat({
            chatId: 'topic-old',
            origin: 'side',
            title: 'Finished Investigation',
            closed: true,
            closedAt: FIXED_NOW - 3_000,
            tab: false
          })
        ],
        true
      )
    })

    // Switch to Bots view and expand Settled drawer.
    fireEvent.click(screen.getByRole('tab', { name: /^Bots,/ }))
    fireEvent.click(screen.getByRole('button', { name: /Settled/ }))
    const drawer = screen.getByRole('region', { name: 'Settled' })
    const settledTopic = rowElementByTitle(drawer, 'CTO Bot · Finished Investigation')
    const settledTopicDot = settledTopic.querySelector('.orca-ms-dot.is-settled')
    expect(settledTopicDot).toBeTruthy()
    expect(settledTopicDot?.getAttribute('data-minimal-settled-symbol')).toBe('check')
    expect(settledTopicDot?.querySelector('svg.orca-ms-settled-check')).toBeTruthy()
    expect(settledTopic.textContent).toContain('Settled')

    // Hover settled row -> peek shows Settled status.
    fireEvent.mouseEnter(settledTopic)
    expect(document.querySelector('.orca-ms-peek-top')?.textContent).toContain('Settled')
    fireEvent.mouseLeave(settledTopic)

    // Clicking settled row opens history while keeping it purple check inside Settled drawer.
    await act(async () => {
      fireEvent.click(settledTopic.querySelector<HTMLButtonElement>('.orca-ms-row-main')!)
      await Promise.resolve()
    })
    expect(mockOpenBotChatTab).toHaveBeenCalledTimes(1)
    expect(
      rowElementByTitle(drawer, 'CTO Bot · Finished Investigation').querySelector(
        '.orca-ms-dot.is-settled[data-minimal-settled-symbol="check"] svg.orca-ms-settled-check'
      )
    ).toBeTruthy()

    // Clicking [data-minimal-restore] moves the settled row back to active Bots list as gray .is-idle.
    await act(async () => {
      fireEvent.click(
        rowElementByTitle(
          drawer,
          'CTO Bot · Finished Investigation'
        ).querySelector<HTMLButtonElement>('button[data-minimal-restore]')!
      )
      await Promise.resolve()
    })
    expect(within(drawer).queryByText('CTO Bot · Finished Investigation')).toBeNull()
    const restoredTopic = rowElementByTitle(
      container.querySelector<HTMLElement>('[data-bot-conversations]')!,
      'Finished Investigation'
    )
    const restoredDot = restoredTopic.querySelector('.orca-ms-dot.is-idle')
    expect(restoredDot).toBeTruthy()
    expect(restoredDot?.getAttribute('data-minimal-settled-symbol')).toBeNull()
    expect(restoredDot?.querySelector('svg.orca-ms-settled-check')).toBeNull()
    expect(restoredTopic.querySelector('button[data-minimal-settle]')).toBeTruthy()

    // Hover live Home Chat child row -> peek shows Home chat and .orca-ms-peek-source worker note.
    const homeRow = container.querySelector<HTMLElement>('[data-bot-home-row] .orca-ms-row')!
    expect(homeRow.querySelector('.orca-ms-dot.is-working')).toBeTruthy()
    expect(homeRow.querySelector('svg.orca-ms-settled-check')).toBeNull()
    fireEvent.mouseEnter(homeRow)
    expect(document.querySelector('.orca-ms-peek')?.getAttribute('data-peek-kind')).toBe(
      'home_chat'
    )
    expect(document.querySelector('.orca-ms-peek-top')?.textContent).toContain(
      'CTO Bot · Home chat'
    )
    expect(document.querySelector('.orca-ms-peek .orca-ms-peek-source')?.textContent).toBe(
      'Home chat replied, 2 worker(s) running'
    )
    fireEvent.mouseLeave(homeRow)

    // Needs-you and failed Home workers must report approval/failure copy instead of "replied/running".
    act(() => {
      cacheRef.current?.setChats(
        ctoKey,
        [
          makeChat({
            chatId: 'home-cto-2',
            origin: 'home',
            title: 'Home Chat',
            live: 'idle',
            running: [
              {
                key: 'w-need',
                title: 'Approval Worker',
                dispatchId: 'd-need',
                agent: 'codex',
                state: 'needs-you',
                startedAt: FIXED_NOW - 800
              }
            ],
            runningTotal: 1
          })
        ],
        true
      )
    })
    const homeNeedsYouRow = container.querySelector<HTMLElement>(
      '[data-bot-home-row] .orca-ms-row'
    )!
    expect(homeNeedsYouRow.querySelector('.orca-ms-dot.is-needs-you')).toBeTruthy()
    expect(homeNeedsYouRow.querySelector('svg.orca-ms-settled-check')).toBeNull()
    fireEvent.mouseEnter(homeNeedsYouRow)
    expect(document.querySelector('.orca-ms-peek .orca-ms-peek-source')?.textContent).toBe(
      '1 worker(s) awaiting your approval'
    )
    fireEvent.mouseLeave(homeNeedsYouRow)

    act(() => {
      cacheRef.current?.setChats(
        ctoKey,
        [
          makeChat({
            chatId: 'home-cto-2',
            origin: 'home',
            title: 'Home Chat',
            live: 'idle',
            running: [
              {
                key: 'w-fail',
                title: 'Failed Worker',
                dispatchId: 'd-fail',
                agent: 'codex',
                state: 'failed',
                startedAt: FIXED_NOW - 700
              }
            ],
            runningTotal: 1
          })
        ],
        true
      )
    })
    const homeFailedRow = container.querySelector<HTMLElement>('[data-bot-home-row] .orca-ms-row')!
    expect(homeFailedRow.querySelector('.orca-ms-dot.is-failed')).toBeTruthy()
    expect(homeFailedRow.querySelector('svg.orca-ms-settled-check')).toBeNull()
    fireEvent.mouseEnter(homeFailedRow)
    expect(document.querySelector('.orca-ms-peek .orca-ms-peek-source')?.textContent).toBe(
      '1 worker(s) failed'
    )

    // Hover Bot parent row -> peek shows Bot overview with no .orca-ms-peek-source leak.
    const botParentRow = container.querySelector<HTMLElement>('.orca-ms-row.is-group')!
    fireEvent.mouseEnter(botParentRow)
    expect(document.querySelector('.orca-ms-peek')?.getAttribute('data-peek-kind')).toBe(
      'bot_overview'
    )
    expect(document.querySelector('.orca-ms-peek-top')?.textContent).toContain(
      'CTO Bot · Bot overview'
    )
    expect(document.querySelector('.orca-ms-peek .orca-ms-peek-source')).toBeNull()
  })

  it('B4: removes expanded Sessions Settled drawer on the first synchronous commit when switching to Working', () => {
    const folder = makeFolder('f-b4', 'orca', '/repo/orca')
    const worktreeId = folderWorkspaceKey(folder.id)
    const tab = makeChatTab('tab-b4', worktreeId, 'sess-b4', 'Active Session')
    useAppStore.setState({
      folderWorkspaces: [folder],
      unifiedTabsByWorktree: { [worktreeId]: [tab] }
    })

    const { container } = render(<MinimalSidebar onOpenTarget={() => {}} />)
    const settledToggle = screen.getByRole('button', { name: /Settled/i })
    fireEvent.click(settledToggle)
    expect(settledToggle.getAttribute('aria-expanded')).toBe('true')
    expect(container.querySelector('.orca-ms-drawer')).toBeTruthy()

    // Flush only the urgent render of clicking Working (before concurrent deferred render completes).
    const workingTab = screen.getByRole('tab', { name: /Working/i })
    flushSync(() => {
      fireEvent.click(workingTab)
    })

    // On Frame 0 itself, Working is selected, stage is in delay, and Settled drawer is already gone.
    expect(workingTab.getAttribute('aria-selected')).toBe('true')
    expect(container.querySelector('.orca-ms-view-stage')?.getAttribute('data-view-motion')).toBe(
      'delay'
    )
    expect(container.querySelector('.orca-ms-drawer')).toBeNull()
  })
})
