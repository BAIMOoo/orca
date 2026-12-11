// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

const openBotHomeTabSpy = vi.fn<(_bot: Bot) => Promise<boolean>>(() => Promise.resolve(true))
const activateWorktreeAgentPaneSpy = vi.fn()
const openBotChatTab = vi.fn<() => Promise<boolean>>(async () => true)

vi.mock('@/lib/bot-catalog', () => ({
  openBotHomeTab: (bot: Bot) => openBotHomeTabSpy(bot)
}))
vi.mock('@/components/sidebar/workspace-card/activity/use-worktree-agent-activation', () => ({
  activateWorktreeAgentPane: (...args: unknown[]) => activateWorktreeAgentPaneSpy(...args)
}))
vi.mock('@/components/bots/bot-session-open', () => ({
  openBotChatTab: () => openBotChatTab()
}))
import {
  buildBotViewGroups,
  INACTIVE_BOT_THRESHOLD_MS,
  isMinimalBotGroupActive,
  resolveMinimalSidebarExpandedBotKeys
} from './minimal-sidebar-bot-groups'
import { applyRowSettlementState } from './minimal-sidebar-model'
import {
  readMinimalSidebarPrefs,
  resetMinimalSidebarPrefsForTest,
  setMinimalSidebarBotOpen
} from './minimal-sidebar-prefs'
import { createMinimalSidebarLiveBotCache } from './MinimalSidebarBotSubscriptions'
import type { MinimalSidebarBotSummary, MinimalSidebarRow } from './minimal-sidebar-types'
import { useMinimalSidebarActions } from './use-minimal-sidebar-actions'

function makeBot(id: string, name: string, hostId: ExecutionHostId = 'local'): Bot {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal bot fixture for bot-group & action tests.
  return {
    id,
    name,
    hostId,
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'codex',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: null,
    createdAt: 1_000
  } as unknown as Bot
}

function makeBotSummary(
  bot: Bot,
  overrides: Partial<MinimalSidebarBotSummary> = {}
): MinimalSidebarBotSummary {
  const fallbackStatus = overrides.fallbackStatus ?? 'idle'
  return {
    botKey: botRefKey(bot),
    bot,
    name: bot.name,
    hostId: bot.hostId,
    hostLabel: bot.hostId === 'local' ? 'Local' : 'Mac Mini',
    offline: false,
    sidebarIndex: 0,
    listedNeedsOwner: 0,
    fallbackStatus,
    homeStatus: overrides.homeStatus ?? fallbackStatus,
    fallbackUnread: false,
    active: false,
    ...overrides
  }
}

function makeChat(chatId: string, overrides: Partial<BotChatTreeChat> = {}): BotChatTreeChat {
  return {
    chatId,
    title: chatId,
    origin: 'side',
    live: 'idle',
    lastActiveAt: 10_000,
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

function makeRow(overrides: Partial<MinimalSidebarRow> & { id: string }): MinimalSidebarRow {
  const hostId = overrides.hostId ?? 'local'
  return {
    kind: 'session',
    botKey: null,
    botId: null,
    botName: null,
    hostId,
    hostLabel: hostId === 'local' ? 'Local' : 'Mac Mini',
    title: 'Row title',
    summary: 'Row summary',
    status: 'idle',
    unread: false,
    lastActivityAt: 10_000,
    repoName: 'orca',
    branch: 'main',
    path: '/repo',
    selected: false,
    target: {
      kind: 'session',
      worktreeId: 'repo::main',
      hostId,
      tabId: `tab-${overrides.id}`,
      paneKey: `chat:${overrides.id}`,
      sessionId: overrides.id,
      isStructuredChat: true
    },
    ...overrides
  }
}

describe('minimal-sidebar-bot-groups & explicit settlement protection (Invariant 2 + Invariant 4)', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetMinimalSidebarPrefsForTest()
    openBotHomeTabSpy.mockReset()
    openBotHomeTabSpy.mockResolvedValue(true)
    activateWorktreeAgentPaneSpy.mockReset()
    openBotChatTab.mockReset()
    openBotChatTab.mockResolvedValue(true)
  })

  it('partitions active/inactive bots, pins Home Chat first, and collects settled/closed topics into unified settledTopicChats drawer', () => {
    const now = 10 * INACTIVE_BOT_THRESHOLD_MS
    const recentBot = makeBot('recent', 'Recent Bot', 'local')
    const workingOldBot = makeBot('working-old', 'Douta2 CTO', 'local')
    const selectedOldBot = makeBot('selected-old', 'Selected Old', 'local')
    const staleBot = makeBot('stale', 'Stale Bot', 'local')
    const offlineBot = makeBot('offline', 'Offline Bot', 'runtime:box')
    const pausedBot = makeBot('paused', 'Paused Bot', 'local')

    const summaries: MinimalSidebarBotSummary[] = [
      makeBotSummary(recentBot, { sidebarIndex: 0, lastActivityAt: now - 3_600_000 }),
      makeBotSummary(workingOldBot, {
        sidebarIndex: 1,
        lastActivityAt: now - 3 * INACTIVE_BOT_THRESHOLD_MS
      }),
      makeBotSummary(selectedOldBot, {
        sidebarIndex: 2,
        active: true,
        lastActivityAt: now - 5 * INACTIVE_BOT_THRESHOLD_MS
      }),
      makeBotSummary(staleBot, {
        sidebarIndex: 3,
        lastActivityAt: now - INACTIVE_BOT_THRESHOLD_MS - 1
      }),
      makeBotSummary(offlineBot, {
        sidebarIndex: 4,
        offline: true,
        lastActivityAt: now - 1_000
      }),
      makeBotSummary(pausedBot, {
        sidebarIndex: 5,
        paused: true,
        active: true,
        fallbackStatus: 'working',
        lastActivityAt: now - 1_000
      })
    ]

    const recentKey = summaries[0]!.botKey
    const workingKey = summaries[1]!.botKey
    const pausedKey = summaries[5]!.botKey

    const rows: MinimalSidebarRow[] = [
      makeRow({
        id: `chat:${recentKey}:topic-open`,
        kind: 'chat',
        origin: 'side',
        isHomeChat: false,
        isTopicChat: true,
        botKey: recentKey,
        botName: recentBot.name,
        title: 'Open topic',
        status: 'done_unread',
        lastActivityAt: now - 2_000,
        target: { kind: 'chat', bot: recentBot, chat: makeChat('topic-open') }
      }),
      makeRow({
        id: `chat:${recentKey}:home-live`,
        settlementKey: `bot-home:${recentKey}`,
        kind: 'chat',
        origin: 'home',
        isHomeChat: true,
        isTopicChat: false,
        botKey: recentKey,
        botName: recentBot.name,
        title: 'Home chat',
        status: 'idle',
        lastActivityAt: now - 5_000,
        target: { kind: 'chat', bot: recentBot, chat: makeChat('home-live', { origin: 'home' }) }
      }),
      makeRow({
        id: `chat:${recentKey}:topic-closed`,
        kind: 'chat',
        origin: 'side',
        isHomeChat: false,
        isTopicChat: true,
        botKey: recentKey,
        botName: recentBot.name,
        title: 'Closed topic',
        status: 'idle',
        lastActivityAt: now - 4_000,
        target: {
          kind: 'chat',
          bot: recentBot,
          chat: makeChat('topic-closed', { closed: true, closedAt: now - 3_000 })
        }
      }),
      makeRow({
        id: `bot-home:${workingKey}`,
        kind: 'bot_home',
        isHomeChat: true,
        botKey: workingKey,
        botName: workingOldBot.name,
        status: 'working',
        lastActivityAt: now - 2 * INACTIVE_BOT_THRESHOLD_MS,
        target: { kind: 'bot_home', bot: workingOldBot }
      }),
      makeRow({
        id: `chat:${pausedKey}:c1`,
        kind: 'chat',
        botKey: pausedKey,
        botName: pausedBot.name,
        status: 'needs_you',
        lastActivityAt: now - 500,
        target: { kind: 'chat', bot: pausedBot, chat: makeChat('c1') }
      })
    ]

    const view = buildBotViewGroups(summaries, rows, {
      activeDevice: 'all',
      query: '',
      now,
      settlement: {
        // Even if someone tried to stamp Home in settledRows, live Home Chat must NEVER settle.
        settledRows: { [`bot-home:${recentKey}`]: now }
      }
    })

    expect(view.activeGroups.map((g) => g.bot.bot.id)).toEqual([
      'working-old',
      'recent',
      'selected-old'
    ])
    expect(view.inactiveGroups.map((g) => g.bot.bot.id)).toEqual(['stale', 'offline', 'paused'])

    const recentGroup = view.activeGroups.find((g) => g.bot.bot.id === 'recent')!
    expect(recentGroup.homeRow?.id).toBe(`chat:${recentKey}:home-live`)
    expect(recentGroup.topicRows.map((r) => r.id)).toEqual([`chat:${recentKey}:topic-open`])
    expect(recentGroup.rows.map((r) => r.id)).toEqual([
      `chat:${recentKey}:home-live`,
      `chat:${recentKey}:topic-open`
    ])

    // Closed topic moves into unified settledTopicChats drawer; Home Chat never does.
    expect(view.settledTopicChats.map((r) => r.id)).toEqual([`chat:${recentKey}:topic-closed`])
    expect(view.settledTopicChats[0]?.botName).toBe('Recent Bot')

    const pausedGroup = view.inactiveGroups.find((g) => g.bot.bot.id === 'paused')
    expect(pausedGroup?.dotStatus).toBe('idle')
    expect(pausedGroup?.counts.urgent).toBe(0)
    expect(isMinimalBotGroupActive(pausedGroup!, now)).toBe(false)
  })

  it('synchronously writes unsettledRows BEFORE navigation clears unread so clicked ready_to_settle sessions never disappear (Invariant 2)', () => {
    const doneSession = makeRow({
      id: 'session:local\u0000sess-green',
      settlementKey: 'session:local\u0000sess-green',
      status: 'done_unread',
      unread: true,
      lastActivityAt: 1_000
    })

    // Simulate Orca synchronously clearing native isUnread inside activateWorktreeAgentPane!
    let projectedDuringNav: MinimalSidebarRow | null = null
    activateWorktreeAgentPaneSpy.mockImplementationOnce(() => {
      const prefsDuringNav = readMinimalSidebarPrefs()
      projectedDuringNav = applyRowSettlementState(
        { ...doneSession, status: 'idle', unread: false },
        {
          unsettledRows: prefsDuringNav.unsettledRows,
          settledRows: prefsDuringNav.settledRows
        }
      )
    })

    const { result } = renderHook(() =>
      useMinimalSidebarActions({
        onOpenTarget: () => {},
        hidePeekImmediate: vi.fn(),
        liveCache: createMinimalSidebarLiveBotCache(),
        scopedBotRows: [],
        inactiveBotKeys: new Set(),
        inactiveBotsFoldOpen: false,
        defaultOpenBotKey: null,
        isFilterAutoExpandActive: false,
        setFilterBotCollapsed: vi.fn(),
        setQuery: vi.fn()
      })
    )

    act(() => {
      result.current.handleSelectRow(doneSession)
    })

    // Even at the exact instant native isUnread dropped to false, the row remained visible as ready_to_settle ('viewed').
    expect(projectedDuringNav).toMatchObject({
      id: doneSession.id,
      status: 'done_unread',
      settledState: 'viewed'
    })
    expect(readMinimalSidebarPrefs().unsettledRows[doneSession.id]).toBeGreaterThan(0)
    expect(readMinimalSidebarPrefs().settledRows[doneSession.id]).toBeUndefined()

    // Synchronous throw during navigation rolls back the settlement protection cleanly.
    const throwingRow = makeRow({
      id: 'session:local\u0000sess-throw',
      settlementKey: 'session:local\u0000sess-throw',
      status: 'done_unread',
      unread: true,
      lastActivityAt: 1_000
    })
    activateWorktreeAgentPaneSpy.mockImplementationOnce(() => {
      throw new Error('Pane gone')
    })
    expect(() => {
      act(() => {
        result.current.handleSelectRow(throwingRow)
      })
    }).toThrow('Pane gone')
    expect(readMinimalSidebarPrefs().unsettledRows[throwingRow.id]).toBeUndefined()
  })

  it('rolls back a viewed mark if opening Home fails', async () => {
    const bot = makeBot('cto', 'Orca CTO', 'local')
    const botKey = botRefKey(bot)
    const summary = makeBotSummary(bot)
    const row = makeRow({
      id: `bot-home:${botKey}`,
      settlementKey: `bot-home:${botKey}`,
      kind: 'bot_home',
      origin: 'home',
      isHomeChat: true,
      botKey,
      status: 'done_unread',
      unread: true,
      lastActivityAt: 1_000,
      target: { kind: 'bot_home', bot }
    })
    const botView = buildBotViewGroups([summary], [row], {
      activeDevice: 'all',
      query: 'Row'
    })

    expect(
      resolveMinimalSidebarExpandedBotKeys({
        subscribedBotKeys: new Set(),
        groups: botView.groups,
        view: 'bots',
        query: 'Row'
      }).has(botKey)
    ).toBe(true)
    expect(
      resolveMinimalSidebarExpandedBotKeys({
        subscribedBotKeys: new Set([botKey]),
        groups: botView.groups,
        view: 'bots',
        query: 'Row',
        filterCollapsedBotKeys: new Set([botKey])
      }).has(botKey)
    ).toBe(false)

    setMinimalSidebarBotOpen(botKey, false, null)
    const { result } = renderHook(() =>
      useMinimalSidebarActions({
        onOpenTarget: () => {},
        hidePeekImmediate: () => {},
        liveCache: createMinimalSidebarLiveBotCache(),
        scopedBotRows: [row],
        inactiveBotKeys: new Set(),
        inactiveBotsFoldOpen: false,
        defaultOpenBotKey: null,
        isFilterAutoExpandActive: true,
        setFilterBotCollapsed: () => {},
        setQuery: vi.fn()
      })
    )

    openBotHomeTabSpy.mockResolvedValueOnce(false)
    await act(async () => {
      result.current.handleSelectBot(botView.groups[0]!, true)
      await Promise.resolve()
    })
    expect(readMinimalSidebarPrefs().unsettledRows[`bot-home:${botKey}`]).toBeUndefined()

    openBotHomeTabSpy.mockResolvedValueOnce(true)
    await act(async () => {
      result.current.handleSelectBot(botView.groups[0]!, true)
      await Promise.resolve()
    })
    expect(readMinimalSidebarPrefs().unsettledRows[`bot-home:${botKey}`]).toBeGreaterThan(0)
  })

  it('restores a closed Topic out of the settled drawer', async () => {
    const bot = makeBot('same-id', 'Remote bot', 'runtime:mac-2')
    const botKey = botRefKey(bot)
    const closedTopic = makeChat('t-closed', {
      title: 'Old Topic',
      origin: 'side',
      closed: true,
      closedAt: 1_200
    })
    const closedTopicRow = makeRow({
      id: `chat:${botKey}:t-closed`,
      kind: 'chat',
      origin: 'side',
      isTopicChat: true,
      botKey,
      hostId: bot.hostId,
      target: { kind: 'chat', bot, chat: closedTopic }
    })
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

    openBotChatTab.mockResolvedValueOnce(false)
    await act(async () => {
      actions.current.handleRestoreRow(closedTopicRow)
    })
    expect(readMinimalSidebarPrefs().unsettledRows[closedTopicRow.id]).toBeUndefined()

    await act(async () => {
      actions.current.handleRestoreRow(closedTopicRow)
      await Promise.resolve()
    })
    const prefsAfterRestore = readMinimalSidebarPrefs()
    const grouped = buildBotViewGroups([makeBotSummary(bot)], [closedTopicRow], {
      activeDevice: 'all',
      query: '',
      settlement: {
        unsettledRows: prefsAfterRestore.unsettledRows,
        settledRows: prefsAfterRestore.settledRows
      }
    })
    expect(grouped.settledTopicChats).toHaveLength(0)
    expect(grouped.groups[0]?.topicRows.map((r) => r.id)).toEqual([
      'chat:runtime:mac-2\u0000same-id:t-closed'
    ])

    const failed = { ...closedTopicRow, status: 'failed' as const }
    act(() => {
      actions.current.handleSettleRow(failed)
    })
    expect(readMinimalSidebarPrefs().settledRows[failed.id]).toBeGreaterThanOrEqual(
      failed.lastActivityAt
    )
    expect(readMinimalSidebarPrefs().unsettledRows[failed.id]).toBeUndefined()
  })
})
