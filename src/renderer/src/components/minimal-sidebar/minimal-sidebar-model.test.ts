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
import { pickPendingAgentPane } from './minimal-sidebar-row-classification'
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
    const baseChat: BotChatTreeChat = {
      chatId: 'c1',
      title: 'Chat',
      origin: 'side',
      live: 'idle',
      lastActiveAt: 100,
      unread: false,
      closed: false,
      running: [],
      runningTotal: 0,
      finished: [],
      finishedTotal: 0,
      failedTotal: 0
    }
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

    const localRow = makeRow({
      id: `chat:${localSummary.botKey}:c1`,
      kind: 'chat',
      botKey: localSummary.botKey,
      botName: localBot.name,
      hostId: 'local',
      hostLabel: 'Local',
      status: 'done_unread',
      unread: true
    })
    const remoteFailedRow = makeRow({
      id: `chat:${remoteSummary.botKey}:c-fail`,
      kind: 'chat',
      botKey: remoteSummary.botKey,
      botName: remoteBot.name,
      hostId: 'runtime:mac-mini',
      hostLabel: 'Mac Mini',
      status: 'failed',
      unread: true
    })
    const remoteNeedsRow = makeRow({
      id: `chat:${remoteSummary.botKey}:c-needs`,
      kind: 'chat',
      botKey: remoteSummary.botKey,
      botName: remoteBot.name,
      hostId: 'runtime:mac-mini',
      hostLabel: 'Mac Mini',
      status: 'needs_you',
      unread: true
    })
    const rows = [localRow, remoteFailedRow, remoteNeedsRow]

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
      remoteSummary.botKey,
      localSummary.botKey
    ])
    expect(botView.groups[0]!.dotStatus).toBe('needs_you')
    expect(resolveDefaultOpenBotKey(botView.groups)).toBe(remoteSummary.botKey)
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
    const openHomeChat: BotChatTreeChat = {
      chatId: 'sess-home-live',
      title: 'Home',
      origin: 'home',
      live: 'idle',
      lastActiveAt: 1_000,
      unread: false,
      closed: false,
      running: [],
      runningTotal: 0,
      finished: [],
      finishedTotal: 0,
      failedTotal: 0
    }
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
    const staleFailedEntry = {
      state: 'done' as const,
      stateStartedAt: 1_000,
      updatedAt: 3_000,
      mainAgent: { state: 'done' as const, stateStartedAt: 1_000, outcome: 'failure' as const }
    }
    const replyingChat: BotChatTreeChat = {
      chatId: 't-1',
      title: 'Topic',
      origin: 'side',
      live: 'replying',
      lastActiveAt: 2_000,
      unread: false,
      closed: false,
      running: [],
      runningTotal: 0,
      finished: [],
      finishedTotal: 0,
      failedTotal: 0
    }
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

    const currentFailedEntry = {
      state: 'done' as const,
      stateStartedAt: 2_500,
      updatedAt: 2_500,
      mainAgent: { state: 'done' as const, stateStartedAt: 2_500, outcome: 'failure' as const }
    }
    expect(isLocalRootEntryCurrentForBotChat(newerDoneChat, currentFailedEntry)).toBe(true)
    expect(mapBotChatToMinimalStatus(newerDoneChat, currentFailedEntry, 3_500)).toBe('failed')
  })

  it('clears a held turn on a newer manual stop and resurfaces a settled failure on a new failure', () => {
    const stoppedRow: MinimalSidebarRow = {
      id: 'session:local\u0000s1',
      settlementKey: 'session:local\u0000s1',
      kind: 'session',
      botKey: null,
      botName: null,
      hostId: 'local',
      hostLabel: 'Local',
      title: 'Stopped turn',
      summary: '',
      status: 'idle',
      endedWithoutCompletion: true,
      unread: false,
      lastActivityAt: 2_000,
      repoName: 'orca',
      branch: 'main',
      path: '/work',
      selected: false,
      target: {
        kind: 'session',
        worktreeId: 'w1',
        hostId: 'local',
        tabId: 't1',
        paneKey: 'chat:s1',
        sessionId: 's1',
        isStructuredChat: true
      }
    }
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
})
