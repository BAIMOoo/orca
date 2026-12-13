import { describe, expect, it } from 'vitest'
import type { DashboardAgentRow } from '@/components/dashboard/rows/dashboard-agent-row'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  applyRowSettlementState,
  buildBotViewGroups,
  collectResurfacedSettlementKeys,
  compareMinimalStatus,
  highestStatus,
  highestStatusFromCounts,
  isLocalRootEntryCurrentForBotChat,
  isMinimalBotItemUnread,
  isMinimalRowHeldUnsettled,
  isMinimalRowSettled,
  mapAgentEntryToMinimalStatus,
  mapBotChatToMinimalStatus,
  mapBotItemToMinimalStatus,
  mapWorktreeStatusToMinimal,
  minimalSidebarRowSettlementKey,
  resolveDefaultOpenBotKey,
  statusPriority,
  summarizeStatusCounts,
  urgentToneFromCounts
} from './minimal-sidebar-model'
import { buildDevicePills } from './minimal-sidebar-devices'
import { makeChat } from './minimal-sidebar-model.test-fixture'
import { pickPendingAgentPane } from './minimal-sidebar-row-classification'
import { assembleBotConversationRows } from './minimal-sidebar-rows'
import {
  createMinimalSidebarLiveBotCache,
  stripLiveBotChatState
} from './MinimalSidebarBotSubscriptions'
import type {
  MinimalSidebarBotSummary,
  MinimalSidebarDeviceDescriptor,
  MinimalSidebarRow
} from './minimal-sidebar-types'

function makeBot(id: string, name: string, hostId: ExecutionHostId): Bot {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture providing minimal fields read by minimal-sidebar selectors.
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

function makeDescriptor(
  id: ExecutionHostId,
  label: string,
  online = true
): MinimalSidebarDeviceDescriptor {
  return {
    id,
    kind: id === 'local' ? 'local' : id.startsWith('ssh:') ? 'ssh' : 'runtime',
    label,
    defaultLabel: label,
    fullName: label,
    hasAlias: false,
    online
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

describe('minimal-sidebar-model (Invariant 3 unified 5-state + Invariant 2 settlement)', () => {
  it('enforces strict unified 5-state mapping and priority: needs_you > failed > working > done_unread > idle (Invariant 3)', () => {
    // Priority order strictly satisfies needs_you > failed > working > done_unread > idle via shared comparator (A1).
    expect(statusPriority('needs_you')).toBeGreaterThan(statusPriority('failed'))
    expect(statusPriority('failed')).toBeGreaterThan(statusPriority('working'))
    expect(statusPriority('working')).toBeGreaterThan(statusPriority('done_unread'))
    expect(statusPriority('done_unread')).toBeGreaterThan(statusPriority('idle'))
    expect(
      (['idle', 'done_unread', 'working', 'failed', 'needs_you'] as const).toSorted(
        compareMinimalStatus
      )
    ).toEqual(['needs_you', 'failed', 'working', 'done_unread', 'idle'])
    expect(highestStatus(['idle', 'done_unread', 'failed', 'needs_you', 'working'])).toBe(
      'needs_you'
    )
    expect(highestStatus(['idle', 'done_unread', 'failed', 'working'])).toBe('failed')
    expect(
      highestStatusFromCounts({ needsYou: 1, failed: 2, working: 3, doneUnread: 4, urgent: 7 })
    ).toBe('needs_you')
    expect(
      highestStatusFromCounts({ needsYou: 0, failed: 1, working: 3, doneUnread: 4, urgent: 5 })
    ).toBe('failed')
    expect(
      highestStatusFromCounts({ needsYou: 0, failed: 0, working: 1, doneUnread: 4, urgent: 4 })
    ).toBe('working')

    // Manual Stop (interrupted), silent unconfirmed, and inactive/active MUST map to idle (A1 + A2: no fake red/yellow/green!).
    expect(mapWorktreeStatusToMinimal('interrupted', false)).toBe('idle')
    expect(mapWorktreeStatusToMinimal('interrupted', true)).toBe('idle')
    expect(mapWorktreeStatusToMinimal('unconfirmed', false)).toBe('idle')
    expect(mapWorktreeStatusToMinimal('unconfirmed', true)).toBe('idle')
    expect(mapWorktreeStatusToMinimal('inactive', true)).toBe('idle')
    expect(mapWorktreeStatusToMinimal('inactive', false)).toBe('idle')
    expect(mapWorktreeStatusToMinimal('active', true)).toBe('idle')
    expect(mapWorktreeStatusToMinimal('permission', false)).toBe('needs_you')
    expect(mapWorktreeStatusToMinimal('failed', false)).toBe('failed')
    expect(mapWorktreeStatusToMinimal('working', false)).toBe('working')
    expect(mapWorktreeStatusToMinimal('monitoring', false)).toBe('working')
    expect(mapWorktreeStatusToMinimal('done', true)).toBe('done_unread')
    expect(mapWorktreeStatusToMinimal('done', false)).toBe('idle')

    // Per-session AgentStatusEntry mapping: A1 (AgentStatus.waiting=yellow vs BotItem.waiting=white) & A2 (no fake green on missing/sessionBoundary).
    expect(mapAgentEntryToMinimalStatus(undefined, true)).toBe('idle')
    expect(mapAgentEntryToMinimalStatus({ state: 'done', sessionBoundary: true }, true)).toBe(
      'idle'
    )
    expect(mapAgentEntryToMinimalStatus({ state: 'done', interrupted: true }, true)).toBe('idle')
    expect(
      mapAgentEntryToMinimalStatus(
        {
          state: 'done',
          mainAgent: { state: 'done', stateStartedAt: 100, outcome: 'cancellation' }
        },
        true
      )
    ).toBe('idle')
    expect(
      mapAgentEntryToMinimalStatus(
        {
          state: 'done',
          mainAgent: { state: 'done', stateStartedAt: 100, outcome: 'unconfirmed' }
        },
        true
      )
    ).toBe('idle')
    expect(
      mapAgentEntryToMinimalStatus(
        { state: 'done', mainAgent: { state: 'done', stateStartedAt: 100, outcome: 'failure' } },
        false
      )
    ).toBe('failed')
    expect(mapAgentEntryToMinimalStatus({ state: 'blocked' }, false)).toBe('needs_you')
    expect(mapAgentEntryToMinimalStatus({ state: 'waiting' }, false)).toBe('needs_you')
    expect(
      mapAgentEntryToMinimalStatus({ state: 'working', workingMode: 'monitoring' }, false)
    ).toBe('working')
    expect(mapAgentEntryToMinimalStatus({ state: 'done' }, true)).toBe('done_unread')
    expect(mapAgentEntryToMinimalStatus({ state: 'done' }, false)).toBe('idle')

    // A3: mapBotChatToMinimalStatus NEVER uses historical failedTotal or non-working runningTotal (unreachable/asking-bot/idle).
    const baseChat = makeChat()
    expect(mapBotChatToMinimalStatus({ ...baseChat, live: 'needs-you' })).toBe('needs_you')
    // Historical failedTotal=1 on a newly succeeded unread turn MUST be done_unread (green), NOT failed (red)!
    expect(mapBotChatToMinimalStatus({ ...baseChat, failedTotal: 1, unread: true })).toBe(
      'done_unread'
    )
    // Unreachable, asking-bot, or idle running workers MUST NOT paint blue!
    expect(
      mapBotChatToMinimalStatus({
        ...baseChat,
        runningTotal: 1,
        running: [{ key: 'w-off', title: 'Offline', state: 'unreachable', startedAt: 10 }]
      })
    ).toBe('idle')
    expect(
      mapBotChatToMinimalStatus({
        ...baseChat,
        runningTotal: 1,
        running: [{ key: 'w-ask', title: 'Asking', state: 'asking-bot', startedAt: 10 }]
      })
    ).toBe('idle')
    expect(
      mapBotChatToMinimalStatus({
        ...baseChat,
        runningTotal: 1,
        running: [{ key: 'w-idle', title: 'Done', state: 'running', idle: true, startedAt: 10 }]
      })
    ).toBe('idle')
    // Active running or monitoring (waitsOnBackground) worker paints blue (working).
    expect(
      mapBotChatToMinimalStatus({
        ...baseChat,
        runningTotal: 1,
        running: [{ key: 'w-run', title: 'Building', state: 'running', startedAt: 10 }]
      })
    ).toBe('working')
    expect(
      mapBotChatToMinimalStatus({
        ...baseChat,
        runningTotal: 1,
        running: [
          {
            key: 'w-mon',
            title: 'Watching CI',
            state: 'running',
            waitsOnBackground: true,
            startedAt: 10
          }
        ]
      })
    ).toBe('working')
    // Authoritative root failure still paints failed (red).
    expect(
      mapBotChatToMinimalStatus(baseChat, {
        state: 'done',
        mainAgent: { state: 'done', stateStartedAt: 100, outcome: 'failure' }
      })
    ).toBe('failed')
    expect(mapBotChatToMinimalStatus({ ...baseChat, live: 'replying' })).toBe('working')
    expect(mapBotChatToMinimalStatus({ ...baseChat, unread: true })).toBe('done_unread')
    expect(mapBotChatToMinimalStatus(baseChat)).toBe('idle')

    // BotItem: waiting and planned map strictly to idle.
    expect(mapBotItemToMinimalStatus({ status: 'needs_you', links: [] })).toBe('needs_you')
    expect(mapBotItemToMinimalStatus({ status: 'working', links: [] })).toBe('working')
    expect(mapBotItemToMinimalStatus({ status: 'waiting', links: [] })).toBe('idle')
    expect(mapBotItemToMinimalStatus({ status: 'planned', links: [] })).toBe('idle')
    expect(mapBotItemToMinimalStatus({ status: 'done', links: [] }, true)).toBe('done_unread')
    expect(mapBotItemToMinimalStatus({ status: 'done', links: [] }, false)).toBe('idle')

    // Urgent tone strictly obeys the single 5-state priority: yellow > red > blue > green (B17).
    expect(
      urgentToneFromCounts({ needsYou: 1, failed: 2, working: 3, doneUnread: 4, urgent: 7 })
    ).toBe('yellow')
    expect(
      urgentToneFromCounts({ needsYou: 0, failed: 2, working: 3, doneUnread: 4, urgent: 6 })
    ).toBe('red')
    expect(
      urgentToneFromCounts({ needsYou: 0, failed: 0, working: 3, doneUnread: 4, urgent: 4 })
    ).toBe('blue')
    expect(
      urgentToneFromCounts({ needsYou: 0, failed: 0, working: 3, doneUnread: 0, urgent: 0 })
    ).toBe('blue')
    expect(
      urgentToneFromCounts({ needsYou: 0, failed: 0, working: 0, doneUnread: 2, urgent: 2 })
    ).toBe('green')
    expect(
      urgentToneFromCounts({ needsYou: 0, failed: 0, working: 0, doneUnread: 0, urgent: 0 })
    ).toBeNull()

    // B10: stale unseen-only idle Bot Topic without turnDone maps to idle, not done_unread.
    expect(mapBotChatToMinimalStatus({ ...baseChat, unseen: true, unread: false })).toBe('idle')
    expect(
      mapBotChatToMinimalStatus({
        ...baseChat,
        unseen: true,
        unread: false,
        turnDone: { paneKey: 'chat:c-1', at: 500 }
      })
    ).toBe('done_unread')

    // B13: foreground-read done + success stays done_unread (ready_to_settle), and B15 restoredUnconfirmed working maps to idle.
    expect(
      mapAgentEntryToMinimalStatus(
        {
          state: 'done',
          mainAgent: { state: 'done', stateStartedAt: 100, outcome: 'success' }
        },
        false
      )
    ).toBe('done_unread')
    expect(
      mapAgentEntryToMinimalStatus({ state: 'working', restoredUnconfirmed: true }, false)
    ).toBe('idle')

    // Item unread honors seenEventId, botSeenCursor, and per-item activity marks.
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal BotItem event-id fixture.
    const finishedItem = {
      uid: 'done-1',
      status: 'done',
      othersLastEventId: 'e12'
    } as unknown as BotItem
    expect(isMinimalBotItemUnread(finishedItem, { seenEventId: 'e10' })).toBe(true)
    expect(isMinimalBotItemUnread(finishedItem, { seenEventId: 'e12' })).toBe(false)
    expect(isMinimalBotItemUnread(finishedItem, { seenEventId: 'e10', mark: { seen: 12 } })).toBe(
      false
    )
    expect(
      isMinimalBotItemUnread(finishedItem, { seenEventId: 'e15', mark: { seen: 12, unread: 12 } })
    ).toBe(true)
    expect(
      isMinimalBotItemUnread(finishedItem, { seenEventId: 'e10', mark: { cleared: 12 } })
    ).toBe(false)
  })

  it('separates identical bot IDs across hosts and applies 5-state priority to device pills (yellow > red > blue > green)', () => {
    const localBot = makeBot('twin-bot', 'Local CTO', 'local')
    const remoteBot = makeBot('twin-bot', 'Remote CTO', 'runtime:mac-mini')
    const localSummary = makeBotSummary(localBot, { sidebarIndex: 0 })
    const remoteSummary = makeBotSummary(remoteBot, {
      sidebarIndex: 1,
      hostLabel: 'Mac Mini',
      listedNeedsOwner: 1
    })

    expect(localSummary.botKey).not.toBe(remoteSummary.botKey)

    const makeBotChatRow = (
      botSummary: MinimalSidebarBotSummary,
      chatId: string,
      status: MinimalSidebarRow['status']
    ) =>
      makeRow({
        id: `chat:${botSummary.botKey}:${chatId}`,
        kind: 'chat',
        botKey: botSummary.botKey,
        botName: botSummary.name,
        hostId: botSummary.hostId,
        hostLabel: botSummary.hostLabel,
        status,
        unread: true
      })
    const rows = [
      makeBotChatRow(localSummary, 'c1', 'done_unread'),
      makeBotChatRow(remoteSummary, 'c-fail', 'failed'),
      makeBotChatRow(remoteSummary, 'c-needs', 'needs_you')
    ]

    const devices = buildDevicePills(
      [
        makeDescriptor('local', 'Local', true),
        makeDescriptor('runtime:mac-mini', 'Mac Mini', true),
        makeDescriptor('runtime:offline-box', 'Offline', false)
      ],
      rows,
      'All',
      'All devices'
    )

    expect(devices[0]!.urgentCount).toBe(3)
    expect(devices[0]!.countTone).toBe('yellow')
    expect(devices[1]!.dotTone).toBe('green')
    expect(devices[1]!.urgentCount).toBe(1)
    // Mac Mini has both needs_you and failed -> yellow beats red!
    expect(devices[2]!.dotTone).toBe('yellow')
    expect(devices[2]!.countTone).toBe('yellow')
    expect(devices[2]!.urgentCount).toBe(2)
    expect(devices[3]!.dotTone).toBe('off')
    expect(devices[3]!.urgentCount).toBe(0)

    const botView = buildBotViewGroups([localSummary, remoteSummary], rows, {
      activeDevice: 'all',
      query: ''
    })
    expect(botView.groups.map((g) => g.bot.botKey)).toEqual([
      localSummary.botKey,
      remoteSummary.botKey
    ])
    expect(botView.groups[1]!.dotStatus).toBe('needs_you')
    expect(resolveDefaultOpenBotKey(botView.groups)).toBe(localSummary.botKey)
  })

  it('keeps opened ready_to_settle rows active until explicitly settled, auto-resurfaces on new activity, and never settles live Home Chat (Invariant 2)', () => {
    const doneRow = makeRow({
      id: 'session:local\u0000s1',
      settlementKey: 'session:local\u0000s1',
      status: 'done_unread',
      unread: true,
      lastActivityAt: 1_000
    })
    const clearedIdleRow = makeRow({
      id: 'session:local\u0000s2',
      settlementKey: 'session:local\u0000s2',
      status: 'idle',
      unread: false,
      lastActivityAt: 1_000
    })

    // 1. After click, both unread and store-cleared idle stay ready_to_settle ('viewed').
    const afterOpen = [doneRow, clearedIdleRow].map((row) =>
      applyRowSettlementState(row, {
        unsettledRows: { [doneRow.id]: 1_200, [clearedIdleRow.id]: 1_200 },
        settledRows: {}
      })
    )
    expect(afterOpen.map((r) => [r.id, r.status, r.settledState])).toEqual([
      [doneRow.id, 'done_unread', 'viewed'],
      [clearedIdleRow.id, 'done_unread', 'viewed']
    ])

    // 2. Explicit settle moves rows to settled immediately.
    const settledRows = { [doneRow.id]: 1_500, [clearedIdleRow.id]: 1_500 }
    const afterSettle = [doneRow, clearedIdleRow].map((row) =>
      applyRowSettlementState(row, { unsettledRows: {}, settledRows })
    )
    expect(afterSettle.map((r) => [r.id, r.status, r.settledState])).toEqual([
      [doneRow.id, 'idle', 'settled'],
      [clearedIdleRow.id, 'idle', 'settled']
    ])
    expect(summarizeStatusCounts([doneRow, clearedIdleRow], { settledRows }).doneUnread).toBe(0)

    // 3. New activity resurfaces settled rows automatically.
    const newerDone = { ...doneRow, lastActivityAt: 2_000 }
    const resumedWorking = { ...clearedIdleRow, status: 'working' as const, lastActivityAt: 1_200 }
    expect(
      collectResurfacedSettlementKeys([newerDone, resumedWorking], settledRows, 3_000)
    ).toEqual([
      { key: newerDone.id, timestamp: 3_000, promoteToUnsettled: false },
      { key: resumedWorking.id, timestamp: 3_000, promoteToUnsettled: true }
    ])

    // 4. Live Bot Home Chat canonical key stays stable across fold/unfold and NEVER settles.
    const bot = makeBot('cto', 'Orca CTO', 'local')
    const botKey = botRefKey(bot)
    const foldedHomeRow = makeRow({
      id: `bot-home:${botKey}`,
      settlementKey: `bot-home:${botKey}`,
      kind: 'bot_home',
      origin: 'home',
      isHomeChat: true,
      botKey,
      status: 'done_unread',
      target: { kind: 'bot_home', bot }
    })
    const openHomeChat = makeChat({
      chatId: 'sess-home-live',
      title: 'Home',
      origin: 'home',
      lastActiveAt: 1_000
    })
    const loadedHomeRow = makeRow({
      id: `chat:${botKey}:sess-home-live`,
      kind: 'chat',
      origin: 'home',
      isHomeChat: true,
      botKey,
      status: 'idle',
      target: { kind: 'chat', bot, chat: openHomeChat }
    })
    expect(minimalSidebarRowSettlementKey(foldedHomeRow)).toBe(`bot-home:${botKey}`)
    expect(minimalSidebarRowSettlementKey(loadedHomeRow)).toBe(`bot-home:${botKey}`)
    expect(isMinimalRowSettled(foldedHomeRow, { [`bot-home:${botKey}`]: 9_999 })).toBe(false)
    expect(isMinimalRowSettled(loadedHomeRow, { [`bot-home:${botKey}`]: 9_999 })).toBe(false)
  })

  it('B14: stale local failed rootEntry never overrides newer Bot tree replying or newer turnDone.at', () => {
    const failedEntry = (stateStartedAt: number, updatedAt = stateStartedAt) => ({
      state: 'done' as const,
      stateStartedAt,
      updatedAt,
      mainAgent: { state: 'done' as const, stateStartedAt, outcome: 'failure' as const }
    })
    const staleFailedEntry = failedEntry(1_000, 3_000)
    const replyingChat = makeChat({
      chatId: 't-1',
      title: 'Topic',
      live: 'replying',
      lastActiveAt: 2_000
    })
    expect(isLocalRootEntryCurrentForBotChat(replyingChat, staleFailedEntry)).toBe(false)
    expect(mapBotChatToMinimalStatus(replyingChat, staleFailedEntry, 3_500)).toBe('working')

    const newerDoneChat: BotChatTreeChat = {
      ...replyingChat,
      live: 'idle',
      unread: true,
      turnDone: { paneKey: 'chat:t-1', at: 2_000 }
    }
    expect(isLocalRootEntryCurrentForBotChat(newerDoneChat, staleFailedEntry)).toBe(false)
    expect(mapBotChatToMinimalStatus(newerDoneChat, staleFailedEntry, 3_500)).toBe('done_unread')

    const currentFailedEntry = failedEntry(2_500)
    expect(isLocalRootEntryCurrentForBotChat(newerDoneChat, currentFailedEntry)).toBe(true)
    expect(mapBotChatToMinimalStatus(newerDoneChat, currentFailedEntry, 3_500)).toBe('failed')
  })

  it('clears a held turn on a newer manual stop and resurfaces a settled failure on a new failure', () => {
    const stoppedRow = makeRow({
      id: 'session:local\u0000s1',
      settlementKey: 'session:local\u0000s1',
      title: 'Stopped turn',
      summary: '',
      endedWithoutCompletion: true,
      lastActivityAt: 2_000
    })
    const settlement = { unsettledRows: { 'session:local\u0000s1': 1_000 }, settledRows: {} }
    expect(isMinimalRowHeldUnsettled(stoppedRow, settlement)).toBe(false)
    expect(applyRowSettlementState(stoppedRow, settlement).status).toBe('idle')

    // B20: Terminated failed session can be settled, excluded from counts, and resurfaces only on newer failure.
    const failedRow: MinimalSidebarRow = {
      ...stoppedRow,
      endedWithoutCompletion: false,
      status: 'failed',
      lastActivityAt: 2_000
    }
    expect(isMinimalRowSettled(failedRow, { 'session:local\u0000s1': 2_500 })).toBe(true)
    expect(
      applyRowSettlementState(failedRow, { settledRows: { 'session:local\u0000s1': 2_500 } })
        .settledState
    ).toBe('settled')
    expect(
      summarizeStatusCounts([failedRow], { settledRows: { 'session:local\u0000s1': 2_500 } }).failed
    ).toBe(0)
    expect(
      collectResurfacedSettlementKeys([{ ...failedRow, lastActivityAt: 3_000 }], {
        'session:local\u0000s1': 2_500
      })
    ).toHaveLength(1)
  })
  it('ignores interrupted panes in pickPendingAgentPane and prioritizes blocked > failed (Invariant 3)', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal DashboardAgentRow fixtures for priority selection.
    const rows = [
      {
        paneKey: 'tab-1:leaf-stop',
        tab: { id: 'tab-1' },
        state: 'done',
        entry: { state: 'done', interrupted: true }
      },
      {
        paneKey: 'tab-2:leaf-failed',
        tab: { id: 'tab-2' },
        state: 'done',
        entry: { state: 'done', mainAgent: { state: 'done', outcome: 'failure' } }
      },
      {
        paneKey: 'subagent:child',
        activationPaneKey: 'tab-3:leaf-perm',
        tab: { id: 'tab-3' },
        state: 'blocked',
        entry: { state: 'blocked' }
      }
    ] as unknown as DashboardAgentRow[]

    expect(pickPendingAgentPane([rows[0]!])).toBeUndefined()
    expect(pickPendingAgentPane(rows)).toEqual({ tabId: 'tab-3', paneKey: 'tab-3:leaf-perm' })
  })

  it('consumes 1B BotChatTreeChat.turnVerdict without live panes, protects settlement via turnVerdictAt, and preserves legacy compatibility', () => {
    const remoteBot = makeBot('remote-cto', 'Remote CTO', 'runtime:mac-mini')
    const botKey = botRefKey(remoteBot)
    const baseChat = makeChat({
      chatId: 'topic-remote',
      title: 'Remote Topic',
      lastActiveAt: 1_000
    })

    // 1. Remote / unopened-tab fault verdicts (no turnDone, no live pane) paint red and outrank live children, below needs_you.
    expect(
      mapBotChatToMinimalStatus({ ...baseChat, turnVerdict: 'failure', turnVerdictAt: 1_200 })
    ).toBe('failed')
    expect(
      mapBotChatToMinimalStatus({ ...baseChat, turnVerdict: 'interruption', turnVerdictAt: 1_200 })
    ).toBe('failed')
    expect(
      mapBotChatToMinimalStatus({
        ...baseChat,
        live: 'replying',
        turnVerdict: 'failure',
        turnVerdictAt: 1_200
      })
    ).toBe('failed')
    expect(
      mapBotChatToMinimalStatus({
        ...baseChat,
        live: 'needs-you',
        turnVerdict: 'failure',
        turnVerdictAt: 1_200
      })
    ).toBe('needs_you')

    // Stale local entry preceding turnVerdictAt yields to host verdict; newer local entry wins.
    const doneEntry = (at: number) => ({
      state: 'done' as const,
      stateStartedAt: at,
      mainAgent: { state: 'done' as const, stateStartedAt: at, outcome: 'success' as const }
    })
    const staleDoneEntry = doneEntry(900)
    const newerSuccessEntry = doneEntry(1_500)
    const failedChat: BotChatTreeChat = {
      ...baseChat,
      turnVerdict: 'failure',
      turnVerdictAt: 1_200
    }
    expect(isLocalRootEntryCurrentForBotChat(failedChat, staleDoneEntry)).toBe(false)
    expect(mapBotChatToMinimalStatus(failedChat, staleDoneEntry)).toBe('failed')
    expect(isLocalRootEntryCurrentForBotChat(failedChat, newerSuccessEntry)).toBe(true)
    expect(mapBotChatToMinimalStatus(failedChat, newerSuccessEntry)).toBe('done_unread')

    // 2. Suppressed verdicts never paint green or red, and clear held ready-to-settle state.
    const suppressed = ['cancellation', 'superseded', 'unconfirmed', 'sessionBoundary'] as const
    for (const verdict of suppressed) {
      expect(
        mapBotChatToMinimalStatus({
          ...baseChat,
          turnVerdict: verdict,
          turnVerdictAt: 1_200,
          unread: true,
          unseen: true,
          turnDone: { paneKey: 'chat:topic-remote', at: 1_100 }
        })
      ).toBe('idle')
    }

    // 3. `success` follows unread/turnDone semantics (including Home Chat read -> idle); `undefined` keeps legacy compatibility.
    const homeBase: BotChatTreeChat = { ...baseChat, chatId: 'home-1', origin: 'home' }
    expect(mapBotChatToMinimalStatus({ ...homeBase, turnVerdict: 'success', unread: false })).toBe(
      'idle'
    )
    expect(mapBotChatToMinimalStatus({ ...homeBase, turnVerdict: 'success', unread: true })).toBe(
      'done_unread'
    )
    expect(mapBotChatToMinimalStatus({ ...baseChat, unread: true })).toBe('done_unread')
    expect(mapBotChatToMinimalStatus({ ...baseChat, failedTotal: 1, unread: false })).toBe('idle')

    // 4. End-to-end row assembly + Bot group rollup + explicit settle + newer turnVerdictAt resurface.
    const summary = makeBotSummary(remoteBot, {
      fallbackStatus: 'failed',
      homeStatus: 'idle',
      lastActivityAt: 1_000
    })
    const assemble = (
      chats: readonly BotChatTreeChat[],
      snap?: ReturnType<ReturnType<typeof createMinimalSidebarLiveBotCache>['getSnapshot']>,
      botSummary = summary
    ) =>
      assembleBotConversationRows({
        bots: [botSummary],
        homeByBotKey: new Map(),
        itemsByBotKey: snap ? snap.itemsByBotKey : new Map(),
        liveItemBotKeys: snap ? snap.liveItemBotKeys : new Set(),
        botSeenCursorByBotKey: new Map(),
        botItemActivityMarks: {},
        chatsByBotKey: snap ? snap.chatsByBotKey : new Map([[botKey, chats]]),
        liveChatBotKeys: snap ? snap.liveChatBotKeys : new Set([botKey]),
        active: {
          activeWorktreeId: null,
          activeWorkspaceExecutionHostId: null,
          selectedTabId: null,
          activeSessionId: null,
          activeSessionWorkspaceId: null,
          activeSessionHostId: null
        },
        labels: {
          localDevice: 'Local',
          homeChat: 'Home chat',
          untitledChat: 'New chat',
          botHomeSummary: 'Bot home'
        },
        now: 2_500
      })

    // Suppressed verdict row clears old unsettled hold and stays idle in group counts.
    const cancelledRows = assemble([
      { ...homeBase, turnVerdict: 'success', unread: false },
      { ...baseChat, turnVerdict: 'cancellation', turnVerdictAt: 1_200, unread: true }
    ])
    const cancelledTopic = cancelledRows.find((r) => r.id === `chat:${botKey}:topic-remote`)!
    expect(cancelledTopic.status).toBe('idle')
    expect(cancelledTopic.unread).toBe(false)
    expect(cancelledTopic.endedWithoutCompletion).toBe(true)
    expect(
      applyRowSettlementState(cancelledTopic, { unsettledRows: { [cancelledTopic.id]: 1_500 } })
        .status
    ).toBe('idle')

    // Unsettled remote failure paints topic & Bot group red.
    const viewOpts = { activeDevice: 'all' as const, query: '', now: 2_500 }
    const failedRows = assemble([homeBase, failedChat])
    const failedTopic = failedRows.find((r) => r.id === `chat:${botKey}:topic-remote`)!
    expect(failedTopic.status).toBe('failed')
    expect(failedTopic.lastActivityAt).toBe(1_200)
    const beforeSettle = buildBotViewGroups([summary], failedRows, viewOpts)
    expect(beforeSettle.groups[0]?.dotStatus).toBe('failed')
    expect(beforeSettle.groups[0]?.counts.failed).toBe(1)

    // Explicit settle at 1_500 keeps the same failure settled without looping back to red (and deducts fallback failure credit).
    const settledMap = { [failedTopic.id]: 1_500 }
    expect(collectResurfacedSettlementKeys(failedRows, settledMap, 1_600)).toEqual([])
    const afterSettle = buildBotViewGroups([summary], failedRows, {
      ...viewOpts,
      settlement: { settledRows: settledMap }
    })
    expect(afterSettle.settledTopicChats.map((r) => r.id)).toEqual([failedTopic.id])
    expect(afterSettle.groups[0]?.dotStatus).toBe('idle')
    expect(afterSettle.groups[0]?.counts.failed).toBe(0)

    // Newer turnVerdictAt resurfaces the failure as red even when chat.lastActiveAt did not advance.
    const refailedRows = assemble([
      homeBase,
      { ...baseChat, lastActiveAt: 1_000, turnVerdict: 'failure', turnVerdictAt: 2_000 }
    ])
    expect(collectResurfacedSettlementKeys(refailedRows, settledMap, 2_100)).toEqual([
      { key: failedTopic.id, timestamp: 2_100, promoteToUnsettled: false }
    ])
    const afterRefail = buildBotViewGroups([summary], refailedRows, {
      ...viewOpts,
      settlement: { settledRows: settledMap }
    })
    expect(afterRefail.groups[0]?.dotStatus).toBe('failed')
    expect(afterRefail.groups[0]?.counts.failed).toBe(1)
    expect(afterRefail.groups[0]?.topicRows.map((r) => [r.id, r.status])).toEqual([
      [failedTopic.id, 'failed']
    ])

    // Folded chat sanitization strips volatile turnVerdict fields.
    const stripped = stripLiveBotChatState(failedChat)
    expect(stripped.turnVerdict).toBeUndefined()
    expect(stripped.turnVerdictAt).toBeUndefined()

    // 5. Suppressed verdicts keep held topics idle across unfresh/fold/re-land; faults & unread stay stripped.
    const idleSummary = makeBotSummary(remoteBot, { lastActivityAt: 1_000 })
    const held = { unsettledRows: { [failedTopic.id]: 1_100 }, settledRows: {} }
    type LiveCache = ReturnType<typeof createMinimalSidebarLiveBotCache>
    const readCache = (cache: LiveCache, settlement?: typeof held, botSum = idleSummary) => {
      const snap = cache.getSnapshot()
      const rows = assemble([], snap, botSum)
      const topic = rows.find((r) => r.id === failedTopic.id)!
      const group = buildBotViewGroups([botSum], rows, {
        ...viewOpts,
        settlement,
        freshChatBotKeys: snap.freshChatBotKeys
      }).groups[0]!
      return { topic, projected: applyRowSettlementState(topic, settlement), group }
    }
    const projectCache = (cache: LiveCache, settlement?: typeof held, botSum = idleSummary) => {
      const { topic, projected, group } = readCache(cache, settlement, botSum)
      const { failed, doneUnread, urgent } = group.counts
      const { status } = projected
      return [topic.endedWithoutCompletion, status, group.dotStatus, failed, doneUnread, urgent]
    }
    for (const verdict of suppressed) {
      const cache = createMinimalSidebarLiveBotCache()
      const chats = [homeBase, { ...baseChat, turnVerdict: verdict, turnVerdictAt: 1_200 }]
      const expectIdle = () =>
        expect(projectCache(cache, held)).toEqual([true, 'idle', 'idle', 0, 0, 0])
      for (const revoke of [cache.markChatsUnfresh, cache.markChatsFolded]) {
        cache.setChats(botKey, chats)
        expectIdle()
        revoke(botKey)
        expectIdle()
      }
      cache.setChats(botKey, chats)
      expectIdle()
    }
    for (const verdict of ['failure', 'interruption', 'success'] as const) {
      const cache = createMinimalSidebarLiveBotCache()
      const unread = verdict === 'success'
      const topic = {
        ...baseChat,
        turnVerdict: verdict,
        turnVerdictAt: 1_200,
        unread,
        unseen: unread
      }
      for (const revoke of [cache.markChatsUnfresh, cache.markChatsFolded]) {
        cache.setChats(botKey, [homeBase, topic])
        revoke(botKey)
        expect(projectCache(cache)).toEqual([undefined, 'idle', 'idle', 0, 0, 0])
      }
      const folded = cache.getSnapshot().chatsByBotKey.get(botKey)?.[1]
      expect(folded).toEqual({ ...baseChat, unseen: false })
    }
    const dirtyCancel = makeChat({
      live: 'replying',
      unread: true,
      unseen: true,
      turnVerdict: 'cancellation',
      runningTotal: 1,
      failedTotal: 1
    })
    const cleanCancel = stripLiveBotChatState(dirtyCancel)
    expect(cleanCancel).toEqual(makeChat({ unseen: false, turnVerdict: 'cancellation' }))
    const homeCache = createMinimalSidebarLiveBotCache()
    homeCache.setChats(botKey, [{ ...homeBase, turnVerdict: 'cancellation' }, baseChat])
    homeCache.markChatsFolded(botKey)
    const liveHome = makeBotSummary(remoteBot, {
      fallbackStatus: 'done_unread',
      homeStatus: 'done_unread',
      fallbackUnread: true
    })
    const homeProj = projectCache(homeCache, undefined, liveHome)
    expect(homeProj).toEqual([undefined, 'idle', 'done_unread', 0, 1, 1])

    // 6. Unfresh/folded cancelled Topic still projects a later live unread BotItem as unread (never viewed).
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal BotItem fixture for item attribution.
    const topicDoneItem = {
      uid: 'item-topic-done',
      status: 'done',
      chat: { id: 'topic-remote', kind: 'chat', title: 'Remote Topic' },
      lastEventId: 'e10',
      othersLastEventId: 'e10',
      snoozedUntil: null,
      lastActivityAt: 1_400
    } as unknown as BotItem
    const cancelled = {
      ...baseChat,
      turnVerdict: 'cancellation' as const,
      turnVerdictAt: 1_200,
      unread: true,
      unseen: true,
      turnDone: { paneKey: 'chat:topic-remote', at: 1_100 }
    }
    for (const method of ['markChatsUnfresh', 'markChatsFolded'] as const) {
      const cache = createMinimalSidebarLiveBotCache()
      cache.setChats(botKey, [homeBase, cancelled])
      cache[method](botKey)
      expect(projectCache(cache, held)).toEqual([true, 'idle', 'idle', 0, 0, 0])
      cache.setItems(botKey, { items: [topicDoneItem], seenEventId: 'e1' })
      const { projected, group } = readCache(cache, held)
      const { status, unread, settledState } = projected
      const { doneUnread, urgent } = group.counts
      const actual = [status, unread, settledState, doneUnread, urgent]
      expect(actual).toEqual(['done_unread', true, 'unread', 1, 1])

      cache.setItems(botKey, { items: [topicDoneItem], seenEventId: 'e10' })
      expect(projectCache(cache, held)).toEqual([true, 'idle', 'idle', 0, 0, 0])
      cache.setChats(botKey, [homeBase, cancelled])
      expect(projectCache(cache, held)).toEqual([true, 'idle', 'idle', 0, 0, 0])
    }
  })
})
