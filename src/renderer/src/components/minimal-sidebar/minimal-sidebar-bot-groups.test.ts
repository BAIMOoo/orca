// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

const openBotHomeTab = vi.fn<(_bot: Bot) => Promise<boolean>>(() => Promise.resolve(true))
const openModal = vi.fn()

vi.mock('@/store/index', () => ({
  useAppStore: Object.assign(
    (selector: (state: { openModal: typeof openModal }) => unknown) => selector({ openModal }),
    {
      getState: () => ({ openModal })
    }
  )
}))
vi.mock('@/lib/bot-home-open', () => ({
  openBotHomeTab: (bot: Bot) => openBotHomeTab(bot)
}))
vi.mock('@/components/sidebar/sidebar-worktree-actions', () => ({
  activateWorktreeAgentPane: vi.fn(),
  activateWorktreeFromSidebar: vi.fn()
}))
vi.mock('@/components/bots/bot-item-panel', () => ({
  openBotItemDetail: vi.fn()
}))
vi.mock('@/lib/bot-chat-open', () => ({
  openBotChat: vi.fn()
}))

import {
  buildBotViewGroups,
  INACTIVE_BOT_THRESHOLD_MS,
  isMinimalBotGroupActive,
  resolveMinimalSidebarExpandedBotKeys
} from './minimal-sidebar-bot-groups'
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

function makeRow(overrides: Partial<MinimalSidebarRow> & { id: string }): MinimalSidebarRow {
  const hostId = overrides.hostId ?? 'local'
  return {
    kind: 'chat',
    isTemporaryWorktree: false,
    botKey: null,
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
    target: { kind: 'worktree', worktreeId: overrides.id, hostId },
    ...overrides
  }
}

describe('minimal-sidebar-bot-groups & filter-fold actions', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetMinimalSidebarPrefsForTest()
    openBotHomeTab.mockReset()
    openBotHomeTab.mockResolvedValue(true)
    openModal.mockReset()
  })

  it('partitions active vs inactive bots by 24h threshold, status, selection, offline, and paused (Req 5 + Req 7)', () => {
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

    const rows: MinimalSidebarRow[] = [
      makeRow({
        id: `item:${summaries[1]!.botKey}:231`,
        kind: 'item',
        botKey: summaries[1]!.botKey,
        status: 'working',
        lastActivityAt: now - 2 * INACTIVE_BOT_THRESHOLD_MS
      }),
      makeRow({
        id: `chat:${summaries[5]!.botKey}:c1`,
        kind: 'chat',
        botKey: summaries[5]!.botKey,
        status: 'needs_you',
        lastActivityAt: now - 500
      })
    ]

    const view = buildBotViewGroups(summaries, rows, rows, {
      activeDevice: 'all',
      onlyAttention: false,
      query: '',
      showTempWorktrees: false,
      now
    })

    expect(view.activeGroups.map((g) => g.bot.bot.id)).toEqual([
      'working-old',
      'recent',
      'selected-old'
    ])
    expect(view.inactiveGroups.map((g) => g.bot.bot.id)).toEqual(['stale', 'offline', 'paused'])

    const pausedGroup = view.inactiveGroups.find((g) => g.bot.bot.id === 'paused')
    expect(pausedGroup?.dotStatus).toBe('idle')
    expect(pausedGroup?.counts.urgent).toBe(0)
    expect(isMinimalBotGroupActive(pausedGroup!, now)).toBe(false)

    const workingGroup = view.activeGroups.find((g) => g.bot.bot.id === 'working-old')
    expect(workingGroup?.dotStatus).toBe('working')
    expect(workingGroup?.lastActivityAt).toBe(now - 2 * INACTIVE_BOT_THRESHOLD_MS)
  })

  it('lets Chevron collapse during search/filter without clobbering prefs and marks Bot Home viewed only after openBotHomeTab resolves true (#6 + #7)', async () => {
    const bot = makeBot('cto', 'Orca CTO', 'local')
    const botKey = botRefKey(bot)
    const summary = makeBotSummary(bot)
    const row = makeRow({
      id: `bot-home:${botKey}`,
      settlementKey: `bot-home:${botKey}`,
      kind: 'bot_home',
      origin: 'home',
      botKey,
      status: 'done_unread',
      unread: true,
      lastActivityAt: 1_000,
      target: { kind: 'bot_home', bot }
    })
    const botView = buildBotViewGroups([summary], [row], [row], {
      activeDevice: 'all',
      onlyAttention: false,
      query: 'Row',
      showTempWorktrees: false
    })

    // Auto-expand shows matching bot, while filterCollapsedBotKeys lets Chevron collapse it.
    expect(
      resolveMinimalSidebarExpandedBotKeys({
        subscribedBotKeys: new Set(),
        groups: botView.groups,
        view: 'bots',
        query: 'Row',
        onlyAttention: false
      }).has(botKey)
    ).toBe(true)
    expect(
      resolveMinimalSidebarExpandedBotKeys({
        subscribedBotKeys: new Set([botKey]),
        groups: botView.groups,
        view: 'bots',
        query: 'Row',
        onlyAttention: false,
        filterCollapsedBotKeys: new Set([botKey])
      }).has(botKey)
    ).toBe(false)

    // Pre-search prefs keep bot closed.
    setMinimalSidebarBotOpen(botKey, false, null)
    const setFilterBotCollapsed = vi.fn()
    const onOpenTarget = vi.fn()
    const { result } = renderHook(() =>
      useMinimalSidebarActions({
        onOpenTarget,
        hidePeekImmediate: vi.fn(),
        liveCache: createMinimalSidebarLiveBotCache(),
        scopedAllRows: [row],
        inactiveBotKeys: new Set(),
        inactiveBotsFoldOpen: false,
        defaultOpenBotKey: null,
        isFilterAutoExpandActive: true,
        setFilterBotCollapsed,
        setQuery: vi.fn()
      })
    )

    // Collapsing via Chevron while search auto-expand is active records filter collapse without mutating prefs.
    act(() => {
      result.current.handleToggleBot(botKey, true)
    })
    expect(setFilterBotCollapsed).toHaveBeenCalledWith(botKey, true)
    expect(readMinimalSidebarPrefs().folds.openBotKeys[botKey]).toBe(false)

    // Clicking Bot name when openBotHomeTab cancels (returns false) does NOT mark viewed or call onOpenTarget (#6).
    openBotHomeTab.mockResolvedValueOnce(false)
    await act(async () => {
      result.current.handleSelectBot(botView.groups[0]!, true)
      await Promise.resolve()
    })
    expect(setFilterBotCollapsed).toHaveBeenCalledWith(botKey, false)
    expect(readMinimalSidebarPrefs().folds.openBotKeys[botKey]).toBe(true)
    expect(readMinimalSidebarPrefs().unsettledRows[`bot-home:${botKey}`]).toBeUndefined()
    expect(openBotHomeTab).toHaveBeenCalledWith(bot)
    expect(onOpenTarget).not.toHaveBeenCalled()

    // Clicking Bot name when openBotHomeTab succeeds (returns true) marks viewed and calls onOpenTarget (#6).
    openBotHomeTab.mockResolvedValueOnce(true)
    await act(async () => {
      result.current.handleSelectBot(botView.groups[0]!, true)
      await Promise.resolve()
    })
    expect(readMinimalSidebarPrefs().unsettledRows[`bot-home:${botKey}`]).toBeGreaterThan(0)
    expect(onOpenTarget).toHaveBeenCalledTimes(1)
  })
})
