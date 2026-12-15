// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

const activateWorktreeAgentPaneSpy = vi.fn()
const openBotChatTab = vi.fn<() => Promise<boolean>>(async () => true)

vi.mock('@/components/sidebar/workspace-card/activity/use-worktree-agent-activation', () => ({
  activateWorktreeAgentPane: (...args: unknown[]) => activateWorktreeAgentPaneSpy(...args)
}))
vi.mock('@/components/bots/bot-session-open', () => ({
  openBotChatTab: () => openBotChatTab()
}))
vi.mock('@/lib/agent-session/open/activate-ai-vault-structured-session', () => ({
  activateAiVaultStructuredSession: async () => true
}))
import {
  buildBotViewGroups,
  INACTIVE_BOT_THRESHOLD_MS,
  isMinimalBotGroupActive
} from './minimal-sidebar-bot-groups'
import { applyRowSettlementState } from './minimal-sidebar-model'
import { readMinimalSidebarPrefs, resetMinimalSidebarPrefsForTest } from './minimal-sidebar-prefs'
import { buildClosedSessionRow } from './minimal-sidebar-project-tree-rows'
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
    activateWorktreeAgentPaneSpy.mockReset()
    openBotChatTab.mockReset()
    openBotChatTab.mockResolvedValue(true)
  })

  afterEach(() => {
    vi.useRealTimers()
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
      'recent',
      'working-old',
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

  it('retains the completion when navigation synchronously clears native unread', () => {
    const doneSession = makeRow({
      id: 'session:local\u0000sess-green',
      settlementKey: 'session:local\u0000sess-green',
      status: 'done_unread',
      unread: true,
      completionEvidence: [{ source: 'turn', at: 1_000, unread: true }],
      lastActivityAt: 1_000
    })

    // Simulate Orca synchronously clearing native isUnread inside activateWorktreeAgentPane!
    let projectedDuringNav: MinimalSidebarRow | null = null
    activateWorktreeAgentPaneSpy.mockImplementationOnce(() => {
      const prefsDuringNav = readMinimalSidebarPrefs()
      projectedDuringNav = applyRowSettlementState(
        { ...doneSession, status: 'idle', unread: false },
        {
          readLedger: prefsDuringNav.readLedger
        }
      )
    })

    const { result } = renderHook(() =>
      useMinimalSidebarActions({
        onOpenTarget: () => {},
        hidePeekImmediate: vi.fn(),
        liveCache: createMinimalSidebarLiveBotCache(),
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

    expect(projectedDuringNav).toMatchObject({
      id: doneSession.id,
      status: 'done_unread',
      settledState: 'unread'
    })
    expect(readMinimalSidebarPrefs().unsettledRows[doneSession.id]).toBeUndefined()
    expect(readMinimalSidebarPrefs().settledRows[doneSession.id]).toBeUndefined()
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

  it('persists the Vault close baseline on viewing and dismisses a skewed failure on explicit restore', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(20_000)
    const { closedKey, row: archived } = buildClosedSessionRow({
      closed: {
        sessionId: 'vault-session',
        workspaceId: 'repo::main',
        hostId: 'local',
        projectKey: 'repo',
        projectName: 'Repo',
        title: 'History',
        path: '/repo',
        closedAt: 10_000,
        isStructuredChat: true
      },
      hostLabels: new Map(),
      localDeviceLabel: 'Local'
    })
    const failed = makeRow({
      id: closedKey,
      status: 'failed',
      activityEventAt: 5_000
    })
    const { result } = renderHook(() =>
      useMinimalSidebarActions({
        onOpenTarget: () => {},
        hidePeekImmediate: () => {},
        liveCache: createMinimalSidebarLiveBotCache(),
        inactiveBotKeys: new Set(),
        inactiveBotsFoldOpen: false,
        defaultOpenBotKey: null,
        isFilterAutoExpandActive: false,
        setFilterBotCollapsed: () => {},
        setQuery: () => {}
      })
    )

    await act(async () => result.current.handleSelectRow(archived))
    const prefs = readMinimalSidebarPrefs()
    expect(prefs.closedSessions[closedKey]).toMatchObject({
      closedAt: 10_000,
      archiveBaseline: { activityEventAt: 10_000 }
    })
    expect(applyRowSettlementState(failed, prefs)).toMatchObject({
      status: 'idle',
      settledState: 'settled'
    })
    expect(
      applyRowSettlementState(failed, {
        closedSessions: {
          [closedKey]: { ...prefs.closedSessions[closedKey]!, archiveBaseline: {} }
        }
      }).settledState
    ).toBe('settled')

    const newerFailure = { ...failed, activityEventAt: 30_000 }
    expect(applyRowSettlementState(newerFailure, prefs).status).toBe('failed')
    await act(async () => result.current.handleRestoreRow(archived))
    const restored = applyRowSettlementState(failed, readMinimalSidebarPrefs())
    expect(restored.status).toBe('idle')
    expect(restored.settledState).toBeUndefined()
    act(() => result.current.handleRestoreRow(newerFailure))
    expect(applyRowSettlementState(newerFailure, readMinimalSidebarPrefs()).status).toBe('idle')
  })

  it('uses the retained row baseline when Topic metadata was evicted', () => {
    const bot = makeBot('topic-baseline', 'Bot')
    const key = `chat:${botRefKey(bot)}:topic`
    const row = makeRow({
      id: key,
      kind: 'chat',
      botKey: botRefKey(bot),
      status: 'done_unread',
      unread: true,
      target: { kind: 'chat', bot, chat: makeChat('topic', { tab: false }) },
      completionEvidence: [{ source: 'turn', at: 101, unread: true }],
      activityEventAt: 101
    })
    const view = buildBotViewGroups([makeBotSummary(bot)], [row], {
      activeDevice: 'all',
      query: '',
      settlement: {
        settledRows: { [key]: 200 },
        settledRowBaselines: { [key]: { versions: { turn: { at: 100, unread: false } } } }
      }
    })
    expect(view.groups[0]?.topicRows[0]?.status).toBe('done_unread')
    expect(view.settledTopicChats).toEqual([])
  })
})
