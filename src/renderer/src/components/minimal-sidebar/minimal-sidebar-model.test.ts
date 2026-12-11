import { describe, expect, it } from 'vitest'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { getWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../shared/worktree/types'
import {
  buildBotViewGroups,
  buildStatusViewBuckets,
  collectResurfacedSettlementKeys,
  filterMinimalSidebarRows,
  formatCompactRelativeTime,
  isMinimalBotItemUnread,
  mapBotChatToMinimalStatus,
  mapBotItemToMinimalStatus,
  mapWorktreeStatusToMinimal,
  minimalSidebarRowSettlementKey,
  resolveDefaultOpenBotKey,
  splitHighlightSegments,
  summarizeStatusCounts
} from './minimal-sidebar-model'
import { buildDevicePills, buildMinimalSidebarRepoIndex } from './minimal-sidebar-devices'
import { assembleMinimalSidebarRows, classifyWorkspaceRow } from './minimal-sidebar-rows'
import type { MinimalSidebarBotSummary, MinimalSidebarRow } from './minimal-sidebar-types'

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

describe('minimal-sidebar-model', () => {
  it('maps worktree, chat, and item statuses into the 4 Morandi states plus idle', () => {
    expect(mapWorktreeStatusToMinimal('failed', false)).toBe('failed')
    expect(mapWorktreeStatusToMinimal('interrupted', false)).toBe('failed')
    expect(mapWorktreeStatusToMinimal('permission', false)).toBe('needs_you')
    expect(mapWorktreeStatusToMinimal('unconfirmed', false)).toBe('needs_you')
    expect(mapWorktreeStatusToMinimal('working', false)).toBe('working')
    expect(mapWorktreeStatusToMinimal('monitoring', false)).toBe('working')
    expect(mapWorktreeStatusToMinimal('done', true)).toBe('done_unread')
    expect(mapWorktreeStatusToMinimal('done', false)).toBe('idle')
    expect(mapWorktreeStatusToMinimal('inactive', true)).toBe('done_unread')
    expect(mapWorktreeStatusToMinimal('inactive', false)).toBe('idle')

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
    expect(mapBotChatToMinimalStatus({ ...baseChat, failedTotal: 1, unread: true })).toBe('failed')
    expect(mapBotChatToMinimalStatus({ ...baseChat, live: 'replying' })).toBe('working')
    expect(mapBotChatToMinimalStatus({ ...baseChat, unread: true })).toBe('done_unread')
    expect(mapBotChatToMinimalStatus(baseChat)).toBe('idle')

    expect(mapBotItemToMinimalStatus({ status: 'needs_you', links: [] })).toBe('needs_you')
    expect(mapBotItemToMinimalStatus({ status: 'working', links: [] })).toBe('working')
    expect(mapBotItemToMinimalStatus({ status: 'waiting', links: [] })).toBe('idle')
    expect(mapBotItemToMinimalStatus({ status: 'planned', links: [] })).toBe('idle')
    expect(mapBotItemToMinimalStatus({ status: 'done', links: [] }, true)).toBe('done_unread')
    expect(mapBotItemToMinimalStatus({ status: 'done', links: [] }, false)).toBe('idle')

    // B3: item unread honors seenEventId, botSeenCursor, and per-item activity marks.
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

  it('separates identical bot and worktree IDs across hosts with host-qualified keys (Invariant 3)', () => {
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
      botKey: localSummary.botKey,
      botName: localBot.name,
      hostId: 'local',
      hostLabel: 'Local',
      status: 'done_unread',
      unread: true
    })
    const remoteRow = makeRow({
      id: `item:${remoteSummary.botKey}:i1`,
      kind: 'item',
      botKey: remoteSummary.botKey,
      botName: remoteBot.name,
      hostId: 'runtime:mac-mini',
      hostLabel: 'Mac Mini',
      status: 'failed',
      unread: true
    })
    const rows = [localRow, remoteRow]

    const devices = buildDevicePills(
      [
        { id: 'local', label: 'Local', fullName: 'Local', online: true },
        { id: 'runtime:mac-mini', label: 'Mac Mini', fullName: 'Mac Mini', online: true },
        { id: 'runtime:offline-box', label: 'Offline', fullName: 'Offline', online: false }
      ],
      rows,
      'All',
      'All devices'
    )

    expect(devices[0]!.urgentCount).toBe(2)
    expect(devices[1]!.dotTone).toBe('green')
    expect(devices[1]!.urgentCount).toBe(1)
    expect(devices[2]!.dotTone).toBe('red')
    expect(devices[2]!.urgentCount).toBe(1)
    expect(devices[3]!.dotTone).toBe('off')
    expect(devices[3]!.urgentCount).toBe(0)

    const remoteFiltered = filterMinimalSidebarRows(rows, {
      activeDevice: 'runtime:mac-mini',
      onlyAttention: false,
      query: ''
    })
    expect(remoteFiltered.map((r) => r.id)).toEqual([remoteRow.id])

    const botView = buildBotViewGroups([localSummary, remoteSummary], rows, rows, {
      activeDevice: 'all',
      onlyAttention: false,
      query: '',
      showTempWorktrees: false
    })
    expect(botView.groups.map((g) => g.bot.botKey)).toEqual([
      remoteSummary.botKey,
      localSummary.botKey
    ])
    expect(botView.groups[0]!.counts.failed).toBe(1)
    expect(botView.groups[0]!.counts.needsYou).toBe(1)
    expect(botView.groups[1]!.counts.doneUnread).toBe(1)
  })

  it('pins failed before needs_you and retains main/pinned/folder workspaces while hiding temp worktrees (Invariant 4)', () => {
    const rows: MinimalSidebarRow[] = [
      makeRow({ id: 'needs-older', status: 'needs_you', lastActivityAt: 100 }),
      makeRow({ id: 'failed-1', status: 'failed', lastActivityAt: 50 }),
      makeRow({ id: 'needs-newer', status: 'needs_you', lastActivityAt: 200 }),
      makeRow({ id: 'done-1', status: 'done_unread', lastActivityAt: 300 }),
      makeRow({
        id: 'work-1',
        kind: 'worktree',
        workspaceKind: 'temp',
        isTemporaryWorktree: true,
        status: 'working',
        lastActivityAt: 400
      }),
      makeRow({ id: 'chat-idle', kind: 'chat', status: 'idle', lastActivityAt: 500 }),
      makeRow({
        id: 'main-repo',
        kind: 'worktree',
        workspaceKind: 'main',
        isTemporaryWorktree: false,
        status: 'idle',
        lastActivityAt: 550
      }),
      makeRow({
        id: 'regular-folder',
        kind: 'worktree',
        workspaceKind: 'folder',
        isTemporaryWorktree: false,
        status: 'idle',
        lastActivityAt: 520
      }),
      makeRow({
        id: 'wt-ended',
        kind: 'worktree',
        workspaceKind: 'temp',
        isTemporaryWorktree: true,
        status: 'idle',
        lastActivityAt: 600
      })
    ]

    const defaultBuckets = buildStatusViewBuckets(rows, { query: '', showTempWorktrees: false })
    expect(defaultBuckets.attention.map((r) => r.id)).toEqual([
      'failed-1',
      'needs-newer',
      'needs-older'
    ])
    expect(defaultBuckets.failedCount).toBe(1)
    expect(defaultBuckets.needsYouCount).toBe(2)
    expect(defaultBuckets.doneUnread.map((r) => r.id)).toEqual(['done-1'])
    expect(defaultBuckets.working.map((r) => r.id)).toEqual(['work-1'])
    expect(defaultBuckets.archive.map((r) => r.id)).toEqual([
      'main-repo',
      'regular-folder',
      'chat-idle'
    ])

    const toggledBuckets = buildStatusViewBuckets(rows, { query: '', showTempWorktrees: true })
    expect(toggledBuckets.archive.map((r) => r.id)).toEqual([
      'wt-ended',
      'main-repo',
      'regular-folder',
      'chat-idle'
    ])

    const searchedBuckets = buildStatusViewBuckets(rows, { query: 'wt', showTempWorktrees: false })
    expect(searchedBuckets.archive.map((r) => r.id)).toEqual([
      'wt-ended',
      'main-repo',
      'regular-folder',
      'chat-idle'
    ])
  })

  it('classifies main checkouts, pinned workspaces, and regular folders as non-temporary while marking branch/child/bot workers as temporary', () => {
    expect(
      classifyWorkspaceRow(
        { id: 'repo::/orca', isMainWorktree: true, isPinned: false },
        { hasBotOwner: false, hasParent: false }
      )
    ).toEqual({ isTemporaryWorktree: false, workspaceKind: 'main' })

    expect(
      classifyWorkspaceRow(
        { id: 'folder:notes-1', isMainWorktree: false, isPinned: false },
        { hasBotOwner: false, hasParent: false }
      )
    ).toEqual({ isTemporaryWorktree: false, workspaceKind: 'folder' })

    expect(
      classifyWorkspaceRow(
        { id: 'repo::/orca/pinned-branch', isMainWorktree: false, isPinned: true },
        { hasBotOwner: false, hasParent: false }
      )
    ).toEqual({ isTemporaryWorktree: false, workspaceKind: 'workspace' })

    expect(
      classifyWorkspaceRow(
        { id: 'repo::/orca/feat-x', isMainWorktree: false, isPinned: false },
        { hasBotOwner: false, hasParent: false }
      )
    ).toEqual({ isTemporaryWorktree: true, workspaceKind: 'temp' })

    expect(
      classifyWorkspaceRow(
        { id: 'repo::/orca', isMainWorktree: true, isPinned: false },
        { hasBotOwner: false, hasParent: true }
      )
    ).toEqual({ isTemporaryWorktree: true, workspaceKind: 'temp' })

    expect(
      classifyWorkspaceRow(
        {
          id: 'repo::/orca',
          isMainWorktree: true,
          isPinned: false,
          botOwner: { installationId: 'inst-1', botId: 'b1', how: 'created' }
        },
        { hasBotOwner: false, hasParent: false }
      )
    ).toEqual({ isTemporaryWorktree: true, workspaceKind: 'temp' })

    expect(
      classifyWorkspaceRow(
        { id: 'folder:bot-worker-1', isMainWorktree: false, isPinned: false },
        { hasBotOwner: true, hasParent: false }
      )
    ).toEqual({ isTemporaryWorktree: true, workspaceKind: 'temp' })
  })

  it('hides non-urgent temp worktrees in Bots view by default and expands only one default bot', () => {
    const botA = makeBot('a', 'Alpha Bot', 'local')
    const botB = makeBot('b', 'Beta Bot', 'local')
    const sumA = makeBotSummary(botA, { sidebarIndex: 0, active: false })
    const sumB = makeBotSummary(botB, { sidebarIndex: 1, active: true })

    const rows: MinimalSidebarRow[] = [
      makeRow({ id: 'a-chat', kind: 'chat', botKey: sumA.botKey, status: 'idle' }),
      makeRow({
        id: 'a-wt-work',
        kind: 'worktree',
        workspaceKind: 'temp',
        isTemporaryWorktree: true,
        botKey: sumA.botKey,
        status: 'working'
      }),
      makeRow({
        id: 'a-wt-fail',
        kind: 'worktree',
        workspaceKind: 'temp',
        isTemporaryWorktree: true,
        botKey: sumA.botKey,
        status: 'failed'
      }),
      makeRow({ id: 'b-chat', kind: 'chat', botKey: sumB.botKey, status: 'done_unread' }),
      makeRow({
        id: 'standalone-wt',
        kind: 'worktree',
        workspaceKind: 'main',
        isTemporaryWorktree: false,
        botKey: null,
        status: 'idle'
      })
    ]

    const cleanView = buildBotViewGroups([sumA, sumB], rows, rows, {
      activeDevice: 'all',
      onlyAttention: false,
      query: '',
      showTempWorktrees: false
    })
    expect(cleanView.groups[0]!.bot.botKey).toBe(sumA.botKey)
    expect(cleanView.groups[0]!.rows.map((r) => r.id)).toEqual(['a-wt-fail', 'a-chat'])
    expect(cleanView.standaloneRows).toEqual([])
    expect(resolveDefaultOpenBotKey(cleanView.groups)).toBe(sumB.botKey)

    const withTemp = buildBotViewGroups([sumA, sumB], rows, rows, {
      activeDevice: 'all',
      onlyAttention: false,
      query: '',
      showTempWorktrees: true
    })
    expect(withTemp.groups[0]!.rows.map((r) => r.id)).toEqual(['a-wt-fail', 'a-wt-work', 'a-chat'])
    expect(withTemp.standaloneRows.map((r) => r.id)).toEqual(['standalone-wt'])
  })

  it('filters multi-token search queries, splits highlight segments safely, and formats relative ages', () => {
    const rows = [
      makeRow({
        id: 'item-234',
        kind: 'item',
        itemNumber: 234,
        title: 'Anti-focus taskbar flash policy',
        botName: 'Y3-MCP Bot',
        branch: 'BAIM00/anti-focus'
      }),
      makeRow({ id: 'other', title: 'Unrelated task', branch: 'main' })
    ]

    const matched = filterMinimalSidebarRows(rows, {
      activeDevice: 'all',
      onlyAttention: false,
      query: '#234 y3-mcp anti-focus'
    })
    expect(matched.map((r) => r.id)).toEqual(['item-234'])

    expect(splitHighlightSegments('Anti-Focus Policy', 'focus')).toEqual([
      { text: 'Anti-', match: false, start: 0 },
      { text: 'Focus', match: true, start: 5 },
      { text: ' Policy', match: false, start: 10 }
    ])

    const now = 1_000_000_000
    expect(formatCompactRelativeTime(now - 5 * 60_000, now)).toBe('5m')
    expect(formatCompactRelativeTime(now - 120 * 60_000, now)).toBe('2h')
    expect(formatCompactRelativeTime(now - 3 * 24 * 60 * 60_000, now)).toBe('3d')
  })

  it('deduplicates bot home row once chat tree loads and skips archived worktrees or snoozed/canceled items', () => {
    const bot = makeBot('orca-cto', 'Orca CTO', 'local')
    const summary = makeBotSummary(bot, { listedNeedsOwner: 1 })
    const home = {
      id: bot.folderWorkspaceId,
      name: 'Orca CTO',
      folderPath: '/bots/orca-cto',
      comment: 'Primary coordinator',
      isArchived: false,
      isUnread: false,
      isPinned: false,
      sortOrder: 0,
      lastActivityAt: 500,
      createdAt: 100,
      updatedAt: 500,
      projectGroupId: 'bots',
      linkedTask: null
    } satisfies FolderWorkspace

    const worktrees: Worktree[] = [
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal worktree fixture for row assembly test.
      {
        id: 'repo::wt-live',
        repoId: 'repo-1',
        hostId: 'local',
        displayName: 'Live Worker',
        comment: '',
        branch: 'refs/heads/feat/sidebar',
        path: '/wt/live',
        isArchived: false,
        isUnread: false,
        lastActivityAt: 800
      } as unknown as Worktree,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal archived worktree fixture.
      {
        id: 'repo::wt-archived',
        repoId: 'repo-1',
        hostId: 'local',
        displayName: 'Archived Worker',
        comment: '',
        branch: 'main',
        path: '/wt/archived',
        isArchived: true,
        isUnread: false,
        lastActivityAt: 900
      } as unknown as Worktree
    ]

    const items: BotItem[] = [
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal item fixture.
      {
        uid: 'u1',
        number: 5,
        title: 'Approve minimal sidebar',
        description: null,
        doneMeans: null,
        status: 'needs_you',
        chat: { id: 'c-home', kind: 'home', title: 'Home' },
        madeBy: null,
        owner: { botId: bot.id, name: bot.name },
        question: { eventId: 'e1', text: 'Ship A1?', gist: 'Ship A1?' },
        closeNote: null,
        wait: null,
        links: [],
        version: 1,
        lastEventId: 'e1',
        othersLastEventId: 'e1',
        snoozedUntil: null,
        lastActivityAt: 950,
        createdAt: 900,
        updatedAt: 950,
        closedAt: null
      } as unknown as BotItem,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal snoozed item fixture.
      {
        uid: 'u2',
        number: 6,
        title: 'Snoozed item',
        status: 'needs_you',
        chat: { id: 'c-home', kind: 'home', title: 'Home' },
        owner: { botId: bot.id, name: bot.name },
        question: null,
        wait: null,
        links: [],
        othersLastEventId: 'e2',
        snoozedUntil: 2_000,
        lastActivityAt: 960,
        createdAt: 900,
        updatedAt: 960,
        closedAt: null
      } as unknown as BotItem,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal unread finished item fixture (B3).
      {
        uid: 'u3',
        number: 7,
        title: 'Unseen finished item',
        description: 'Done and waiting for review',
        status: 'done',
        chat: { id: 'c-home', kind: 'home', title: 'Release thread' },
        owner: { botId: bot.id, name: bot.name },
        question: null,
        wait: null,
        links: [],
        othersLastEventId: 'e12',
        snoozedUntil: null,
        lastActivityAt: 970,
        createdAt: 900,
        updatedAt: 970,
        closedAt: 970
      } as unknown as BotItem,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal already-seen finished item fixture (B3).
      {
        uid: 'u4',
        number: 8,
        title: 'Already read finished item',
        status: 'done',
        chat: { id: 'c-home', kind: 'home', title: 'Home' },
        owner: { botId: bot.id, name: bot.name },
        question: null,
        wait: null,
        links: [],
        othersLastEventId: 'e9',
        snoozedUntil: null,
        lastActivityAt: 910,
        createdAt: 900,
        updatedAt: 910,
        closedAt: 910
      } as unknown as BotItem
    ]

    const chats: BotChatTreeChat[] = [
      {
        chatId: 'c-home',
        title: 'Home conversation',
        origin: 'home',
        live: 'idle',
        lastActiveAt: 900,
        unread: false,
        closed: false,
        running: [],
        runningTotal: 0,
        finished: [],
        finishedTotal: 0,
        failedTotal: 0
      }
    ]

    const rows = assembleMinimalSidebarRows({
      bots: [summary],
      homeByBotKey: new Map([[summary.botKey, home]]),
      itemsByBotKey: new Map([[summary.botKey, { items, seenEventId: 'e10' }]]),
      liveItemBotKeys: new Set([summary.botKey]),
      botSeenCursorByBotKey: new Map([[summary.botKey, 10]]),
      botItemActivityMarks: {},
      chatsByBotKey: new Map([[summary.botKey, chats]]),
      liveChatBotKeys: new Set([summary.botKey]),
      worktrees,
      botByWorktreeIdentity: new Map([
        [getWorktreeHostIdentity({ id: 'repo::wt-live', hostId: 'local' }), summary]
      ]),
      childWorktreeIdentities: new Set(),
      statusByWorktreeIdentity: new Map([
        [getWorktreeHostIdentity({ id: 'repo::wt-live', hostId: 'local' }), 'working']
      ]),
      pendingAgentPaneByWorktreeIdentity: new Map(),
      activityAtByWorktreeIdentity: new Map(),
      repoIndex: buildMinimalSidebarRepoIndex([]),
      hostLabels: new Map(),
      active: {
        activeWorktreeId: null,
        activeWorkspaceExecutionHostId: null,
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
      now: 1_000
    })

    expect(rows.map((r) => r.id)).toEqual([
      `item:${summary.botKey}:u1`,
      `item:${summary.botKey}:u3`,
      `chat:${summary.botKey}:c-home`,
      `wt:${getWorktreeHostIdentity({ id: 'repo::wt-live', hostId: 'local' })}`
    ])
    expect(rows[0]!.question).toBe('Ship A1?')
    expect(rows[0]!.repoName).toBe('')
    expect(rows[0]!.branch).toBe('')
    expect(rows[0]!.contextLabel).toBe('Home')
    expect(rows[1]!.status).toBe('done_unread')
    expect(rows[1]!.contextLabel).toBe('Release thread')
    expect(rows[2]!.repoName).toBe('')
    expect(rows[3]!.branch).toBe('feat/sidebar')
    expect(rows[3]!.isTemporaryWorktree).toBe(true)
    expect(rows[3]!.workspaceKind).toBe('temp')
  })

  it('keeps opened done_unread rows in Done · to settle until explicitly settled, supports restore, and auto-resurfaces on new activity (Revised Req 2)', () => {
    const doneRow = makeRow({
      id: 'chat:local\u0000b1:c1',
      status: 'done_unread',
      unread: true,
      lastActivityAt: 1_000
    })
    const idleClearedRow = makeRow({
      id: 'wt:local\u0000repo::main',
      kind: 'worktree',
      status: 'idle',
      unread: false,
      lastActivityAt: 1_000
    })

    // 1. After clicking, both a still-unread row and a store-cleared idle row stay in doneUnread as 'viewed'.
    const afterOpenBuckets = buildStatusViewBuckets([doneRow, idleClearedRow], {
      query: '',
      showTempWorktrees: false,
      unsettledRows: { [doneRow.id]: 1_200, [idleClearedRow.id]: 1_200 },
      settledRows: {}
    })
    expect(afterOpenBuckets.doneUnread.map((r) => [r.id, r.settledState])).toEqual([
      [doneRow.id, 'viewed'],
      [idleClearedRow.id, 'viewed']
    ])
    expect(afterOpenBuckets.archive).toEqual([])
    expect(
      filterMinimalSidebarRows([doneRow, idleClearedRow], {
        activeDevice: 'all',
        onlyAttention: true,
        query: '',
        unsettledRows: { [doneRow.id]: 1_200, [idleClearedRow.id]: 1_200 },
        settledRows: {}
      }).map((r) => r.id)
    ).toEqual([doneRow.id, idleClearedRow.id])

    // 2. Explicit settle moves rows into archive immediately (even while raw done_unread is still in-flight).
    const settledRows = { [doneRow.id]: 1_500, [idleClearedRow.id]: 1_500 }
    const afterSettleBuckets = buildStatusViewBuckets([doneRow, idleClearedRow], {
      query: '',
      showTempWorktrees: false,
      unsettledRows: {},
      settledRows
    })
    expect(afterSettleBuckets.doneUnread).toEqual([])
    expect(afterSettleBuckets.archive.map((r) => [r.id, r.status, r.settledState])).toEqual([
      [doneRow.id, 'idle', 'settled'],
      [idleClearedRow.id, 'idle', 'settled']
    ])
    expect(summarizeStatusCounts([doneRow, idleClearedRow], { settledRows }).doneUnread).toBe(0)

    // 3. Explicit restore moves row back from archive to doneUnread as 'viewed'.
    const afterRestoreBuckets = buildStatusViewBuckets([idleClearedRow], {
      query: '',
      showTempWorktrees: false,
      unsettledRows: { [idleClearedRow.id]: 1_800 },
      settledRows: {}
    })
    expect(afterRestoreBuckets.doneUnread.map((r) => [r.id, r.settledState])).toEqual([
      [idleClearedRow.id, 'viewed']
    ])
    expect(afterRestoreBuckets.archive).toEqual([])

    // 4. Auto-resurface when newer activity arrives (lastActivityAt > settledAt) or active status resumes.
    const newerDone = { ...doneRow, lastActivityAt: 2_000 }
    const resumedWorking = { ...idleClearedRow, status: 'working' as const, lastActivityAt: 1_200 }
    const resumedNeedsYou = makeRow({
      id: 'settled-needs',
      status: 'needs_you',
      lastActivityAt: 1_000
    })
    const resurfaced = buildStatusViewBuckets([newerDone, resumedWorking, resumedNeedsYou], {
      query: '',
      showTempWorktrees: false,
      unsettledRows: {},
      settledRows: { ...settledRows, 'settled-needs': 9_999 }
    })
    expect(resurfaced.doneUnread.map((r) => [r.id, r.settledState])).toEqual([
      [newerDone.id, 'unread']
    ])
    expect(resurfaced.working.map((r) => r.id)).toEqual([resumedWorking.id])
    expect(resurfaced.attention.map((r) => r.id)).toEqual(['settled-needs'])
    expect(resurfaced.archive).toEqual([])
  })

  it('keeps canonical Home settlementKey stable across fold/unfold (#3) and evicts stale settledRows on resurgence (#4)', () => {
    const bot = makeBot('cto', 'Orca CTO', 'local')
    const botKey = botRefKey(bot)
    const foldedHomeRow = makeRow({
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
      botKey,
      status: 'idle',
      unread: false,
      lastActivityAt: 1_000,
      target: { kind: 'chat', bot, chat: openHomeChat }
    })
    const closedHomeRow = makeRow({
      id: `chat:${botKey}:sess-home-old`,
      kind: 'chat',
      origin: 'home',
      botKey,
      status: 'idle',
      unread: false,
      lastActivityAt: 500,
      target: {
        kind: 'chat',
        bot,
        chat: { ...openHomeChat, chatId: 'sess-home-old', closed: true }
      }
    })

    // #3: Folded Home row and loaded open Home chat resolve to the same canonical key; closed Home chat stays separate.
    expect(minimalSidebarRowSettlementKey(foldedHomeRow)).toBe(`bot-home:${botKey}`)
    expect(minimalSidebarRowSettlementKey(loadedHomeRow)).toBe(`bot-home:${botKey}`)
    expect(minimalSidebarRowSettlementKey(closedHomeRow)).toBe(`chat:${botKey}:sess-home-old`)

    const afterLoadBuckets = buildStatusViewBuckets([loadedHomeRow, closedHomeRow], {
      query: '',
      showTempWorktrees: false,
      unsettledRows: { [`bot-home:${botKey}`]: 1_200 },
      settledRows: {}
    })
    expect(afterLoadBuckets.doneUnread.map((r) => [r.id, r.settledState])).toEqual([
      [loadedHomeRow.id, 'viewed']
    ])
    expect(afterLoadBuckets.archive.map((r) => r.id)).toEqual([closedHomeRow.id])

    // #4: Active resurface promotes to unsettledRows with fresh now; fresh done_unread evicts settledRows without marking viewed.
    const workingResurface = makeRow({
      id: 'wt-1',
      status: 'working',
      lastActivityAt: 1_500
    })
    const freshDoneResurface = makeRow({
      id: 'chat-2',
      status: 'done_unread',
      unread: true,
      lastActivityAt: 2_000
    })
    const resurfaced = collectResurfacedSettlementKeys(
      [workingResurface, freshDoneResurface],
      {
        'wt-1': 1_200,
        'chat-2': 1_200
      },
      50_000
    )
    expect(resurfaced).toEqual([
      { key: 'wt-1', timestamp: 50_000, promoteToUnsettled: true },
      { key: 'chat-2', timestamp: 50_000, promoteToUnsettled: false }
    ])
    // Active row promoted to unsettledRows stays in doneUnread as 'viewed' after going idle; fresh done_unread stays solid 'unread' until clicked.
    const bucketsAfterEvict = buildStatusViewBuckets(
      [{ ...workingResurface, status: 'idle', lastActivityAt: 1_600 }, freshDoneResurface],
      {
        query: '',
        showTempWorktrees: false,
        unsettledRows: { 'wt-1': 50_000 },
        settledRows: {}
      }
    )
    expect(bucketsAfterEvict.doneUnread.map((r) => [r.id, r.settledState])).toEqual([
      ['chat-2', 'unread'],
      ['wt-1', 'viewed']
    ])
    expect(bucketsAfterEvict.archive).toEqual([])
  })
})
