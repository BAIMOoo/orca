import { describe, expect, it } from 'vitest'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import { getWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../shared/worktree/types'
import { buildBotSummaries, buildHostScopedBotPreviewFacts } from './minimal-sidebar-bot-summaries'
import { buildDevicePills, buildMinimalSidebarRepoIndex } from './minimal-sidebar-devices'
import {
  buildBotViewGroups,
  buildStatusViewBuckets,
  filterMinimalSidebarRows,
  summarizeStatusCounts
} from './minimal-sidebar-model'
import {
  assembleMinimalSidebarRows,
  type MinimalSidebarActiveSelection
} from './minimal-sidebar-rows'
import type { MinimalSidebarBotSummary } from './minimal-sidebar-types'

const EMPTY_ACTIVE: MinimalSidebarActiveSelection = {
  activeWorktreeId: null,
  activeWorkspaceExecutionHostId: null,
  activeSessionId: null,
  activeSessionWorkspaceId: null,
  activeSessionHostId: null
}

const ROW_LABELS = {
  localDevice: 'Local',
  homeChat: 'Home chat',
  untitledChat: 'New chat',
  botHomeSummary: 'Bot home'
}

function makeBot(id: string, name: string, hostId: ExecutionHostId): Bot {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal bot fixture for row-assembly invariants.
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

function makeHome(bot: Bot, isUnread = false): FolderWorkspace {
  return {
    id: bot.folderWorkspaceId,
    name: bot.name,
    folderPath: `/bots/${bot.id}`,
    comment: '',
    isArchived: false,
    isUnread,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 950,
    createdAt: 100,
    updatedAt: 950,
    projectGroupId: 'bots',
    linkedTask: null
  }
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

describe('minimal-sidebar row assembly regressions (B12, N1, N2, N3)', () => {
  it('resolves paired-HUB SSH repo name and active selection via runtimeOwnerEnvironmentId (B12 + N2)', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Repo fixture under paired HUB runtime owner.
    const repos = [
      {
        id: 'repo-prod',
        displayName: 'Billing Engine',
        executionHostId: 'runtime:hub-alpha',
        connectionId: 'prod-ssh'
      }
    ] as unknown as Repo[]
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal paired-HUB SSH worktree fixtures.
    const worktrees = [
      {
        id: 'repo-prod::/srv/api',
        repoId: 'repo-prod',
        hostId: 'ssh:prod-ssh',
        runtimeOwnerEnvironmentId: 'hub-alpha',
        displayName: 'API main',
        comment: '',
        branch: 'refs/heads/main',
        path: '/srv/api',
        isMainWorktree: true,
        isPinned: false,
        isArchived: false,
        isUnread: false,
        lastActivityAt: 900
      },
      {
        id: 'repo-prod::/srv/api',
        repoId: 'repo-prod',
        hostId: 'ssh:prod-other',
        runtimeOwnerEnvironmentId: 'hub-beta',
        displayName: 'Other API',
        comment: '',
        branch: 'refs/heads/main',
        path: '/srv/api',
        isMainWorktree: true,
        isPinned: false,
        isArchived: false,
        isUnread: false,
        lastActivityAt: 850
      }
    ] as unknown as Worktree[]

    const rows = assembleMinimalSidebarRows({
      bots: [],
      homeByBotKey: new Map(),
      itemsByBotKey: new Map(),
      liveItemBotKeys: new Set(),
      botSeenCursorByBotKey: new Map(),
      botItemActivityMarks: {},
      chatsByBotKey: new Map(),
      liveChatBotKeys: new Set(),
      worktrees,
      botByWorktreeIdentity: new Map(),
      childWorktreeIdentities: new Set(),
      statusByWorktreeIdentity: new Map(),
      pendingAgentPaneByWorktreeIdentity: new Map(),
      activityAtByWorktreeIdentity: new Map(),
      repoIndex: buildMinimalSidebarRepoIndex(repos),
      hostLabels: new Map([
        ['ssh:prod-ssh', 'Prod SSH'],
        ['ssh:prod-other', 'Other SSH']
      ]),
      active: {
        ...EMPTY_ACTIVE,
        activeWorktreeId: 'repo-prod::/srv/api',
        activeWorkspaceExecutionHostId: 'runtime:hub-alpha'
      },
      labels: ROW_LABELS,
      now: 1_000
    })

    expect(rows[0]!.repoName).toBe('Billing Engine')
    expect(rows[0]!.selected).toBe(true)
    expect(rows[1]!.repoName).toBe('')
    expect(rows[1]!.selected).toBe(false)

    const repoMatched = filterMinimalSidebarRows(rows, {
      activeDevice: 'all',
      onlyAttention: false,
      query: 'billing engine'
    })
    expect(repoMatched.map((row) => row.id)).toEqual([rows[0]!.id])
  })

  it('strips stale folded chat/item live badges and follows live zero-RPC summary instead (N1)', () => {
    const bot = makeBot('cto', 'Orca CTO', 'local')
    const home = makeHome(bot, false)
    const staleChats: BotChatTreeChat[] = [
      {
        chatId: 'c-home',
        title: 'Home thread',
        origin: 'home',
        live: 'needs-you',
        lastActiveAt: 900,
        unread: true,
        unseen: true,
        closed: false,
        running: [],
        runningTotal: 1,
        finished: [],
        finishedTotal: 0,
        failedTotal: 1
      },
      {
        chatId: 'c-topic',
        title: 'Deploy checklist',
        origin: 'side',
        live: 'replying',
        lastActiveAt: 880,
        unread: true,
        unseen: true,
        closed: false,
        running: [{ key: 'w1', title: 'Worker', state: 'needs-you', startedAt: 870 }],
        runningTotal: 1,
        finished: [],
        finishedTotal: 0,
        failedTotal: 1
      }
    ]
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal stale cached item fixture.
    const staleItem = {
      uid: 'stale-u1',
      number: 9,
      title: 'Externally approved ask',
      status: 'needs_you',
      chat: { id: 'c-home', kind: 'home', title: 'Home' },
      owner: { botId: bot.id, name: bot.name },
      question: null,
      wait: null,
      links: [],
      othersLastEventId: 'e1',
      snoozedUntil: null,
      lastActivityAt: 850,
      createdAt: 800,
      updatedAt: 850,
      closedAt: null
    } as unknown as BotItem

    const clearedSummary = makeBotSummary(bot, {
      listedNeedsOwner: 0,
      fallbackStatus: 'idle',
      homeStatus: 'idle',
      fallbackUnread: false
    })

    const clearedRows = assembleMinimalSidebarRows({
      bots: [clearedSummary],
      homeByBotKey: new Map([[clearedSummary.botKey, home]]),
      itemsByBotKey: new Map([[clearedSummary.botKey, { items: [staleItem], seenEventId: 'e1' }]]),
      liveItemBotKeys: new Set(),
      botSeenCursorByBotKey: new Map(),
      botItemActivityMarks: {},
      chatsByBotKey: new Map([[clearedSummary.botKey, staleChats]]),
      liveChatBotKeys: new Set(),
      worktrees: [],
      botByWorktreeIdentity: new Map(),
      childWorktreeIdentities: new Set(),
      statusByWorktreeIdentity: new Map(),
      pendingAgentPaneByWorktreeIdentity: new Map(),
      activityAtByWorktreeIdentity: new Map(),
      repoIndex: buildMinimalSidebarRepoIndex([]),
      hostLabels: new Map(),
      active: EMPTY_ACTIVE,
      labels: ROW_LABELS,
      now: 1_000
    })

    expect(clearedRows.every((row) => row.status === 'idle' && !row.unread)).toBe(true)
    expect(summarizeStatusCounts(clearedRows)).toEqual({
      failed: 0,
      needsYou: 0,
      doneUnread: 0,
      working: 0,
      urgent: 0
    })
    const devices = buildDevicePills(
      [{ id: 'local', label: 'Local', fullName: 'Local', online: true }],
      clearedRows,
      'All',
      'All devices'
    )
    expect(devices[0]!.urgentCount).toBe(0)
    expect(devices[1]!.urgentCount).toBe(0)
    expect(
      filterMinimalSidebarRows(clearedRows, {
        activeDevice: 'all',
        onlyAttention: false,
        query: 'deploy checklist'
      }).map((row) => row.id)
    ).toEqual([`chat:${clearedSummary.botKey}:c-topic`])

    // While still folded, live zero-RPC home status updates still surface on the Home row.
    const livePromptSummary = makeBotSummary(bot, {
      listedNeedsOwner: 0,
      fallbackStatus: 'needs_you',
      homeStatus: 'needs_you',
      fallbackUnread: false
    })
    const livePromptRows = assembleMinimalSidebarRows({
      bots: [livePromptSummary],
      homeByBotKey: new Map([[livePromptSummary.botKey, home]]),
      itemsByBotKey: new Map(),
      liveItemBotKeys: new Set(),
      botSeenCursorByBotKey: new Map(),
      botItemActivityMarks: {},
      chatsByBotKey: new Map([[livePromptSummary.botKey, staleChats]]),
      liveChatBotKeys: new Set(),
      worktrees: [],
      botByWorktreeIdentity: new Map(),
      childWorktreeIdentities: new Set(),
      statusByWorktreeIdentity: new Map(),
      pendingAgentPaneByWorktreeIdentity: new Map(),
      activityAtByWorktreeIdentity: new Map(),
      repoIndex: buildMinimalSidebarRepoIndex([]),
      hostLabels: new Map(),
      active: EMPTY_ACTIVE,
      labels: ROW_LABELS,
      now: 1_000
    })
    expect(livePromptRows.find((r) => r.id.endsWith(':c-home'))?.status).toBe('needs_you')
    expect(livePromptRows.find((r) => r.id.endsWith(':c-topic'))?.status).toBe('idle')
    expect(summarizeStatusCounts(livePromptRows).needsYou).toBe(1)
  })

  it('does not double-count a child worker permission prompt onto the folded Bot Home row (N3)', () => {
    const bot = makeBot('dev-bot', 'Dev Bot', 'local')
    const home = makeHome(bot, false)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal child worker worktree fixture.
    const workerWt = {
      id: 'repo::wt-worker-perm',
      repoId: 'repo-1',
      hostId: 'local',
      displayName: 'Fix migration',
      comment: '',
      branch: 'refs/heads/fix/mig',
      path: '/wt/mig',
      isMainWorktree: false,
      isPinned: false,
      isArchived: false,
      isUnread: false,
      lastActivityAt: 900
    } as unknown as Worktree
    const repoIndex = buildMinimalSidebarRepoIndex([])
    const statusByWorktreeIdentity = new Map([
      [getWorktreeHostIdentity({ id: `folder:${home.id}`, hostId: 'local' }), 'inactive' as const],
      [getWorktreeHostIdentity({ id: workerWt.id, hostId: 'local' }), 'permission' as const]
    ])
    const previewByBotKey = buildHostScopedBotPreviewFacts({
      pairs: [{ bot, home }],
      statusWorkersByHome: [[workerWt]],
      statusByWorktreeIdentity,
      repoIndex
    })
    const [summary] = buildBotSummaries({
      orderedBots: [bot],
      botMetaSnapshot: '0:0:0',
      previewByBotKey,
      activeSelection: EMPTY_ACTIVE,
      hostLabels: new Map(),
      localDeviceLabel: 'Local',
      offlineHostIds: new Set()
    })

    const rows = assembleMinimalSidebarRows({
      bots: [summary!],
      homeByBotKey: new Map([[summary!.botKey, home]]),
      itemsByBotKey: new Map(),
      liveItemBotKeys: new Set(),
      botSeenCursorByBotKey: new Map(),
      botItemActivityMarks: {},
      chatsByBotKey: new Map(),
      liveChatBotKeys: new Set(),
      worktrees: [workerWt],
      botByWorktreeIdentity: new Map([
        [getWorktreeHostIdentity({ id: workerWt.id, hostId: 'local' }), summary!]
      ]),
      childWorktreeIdentities: new Set(),
      statusByWorktreeIdentity,
      pendingAgentPaneByWorktreeIdentity: new Map([
        [
          getWorktreeHostIdentity({ id: workerWt.id, hostId: 'local' }),
          { tabId: 'tab-9', paneKey: 'tab-9:leaf-1' }
        ]
      ]),
      activityAtByWorktreeIdentity: new Map(),
      repoIndex,
      hostLabels: new Map(),
      active: EMPTY_ACTIVE,
      labels: ROW_LABELS,
      now: 1_000
    })

    const homeRow = rows.find((row) => row.kind === 'bot_home')
    const workerRow = rows.find((row) => row.kind === 'worktree')
    expect(homeRow?.status).toBe('idle')
    expect(workerRow?.status).toBe('needs_you')
    expect(summarizeStatusCounts(rows).needsYou).toBe(1)

    const buckets = buildStatusViewBuckets(rows, { query: '', showTempWorktrees: false })
    expect(buckets.needsYouCount).toBe(1)
    expect(buckets.attention.map((row) => row.id)).toEqual([workerRow!.id])

    const botView = buildBotViewGroups([summary!], rows, rows, {
      activeDevice: 'all',
      onlyAttention: false,
      query: '',
      showTempWorktrees: false
    })
    expect(botView.groups[0]!.counts.needsYou).toBe(1)
    expect(botView.groups[0]!.dotStatus).toBe('needs_you')
  })

  it('keeps working item status consistent for collapsed Douta2-style bots and keeps paused bots muted collapsed or expanded (Req 7)', () => {
    const now = 10_000_000
    const doutaBot = makeBot('douta2', 'Douta2 CTO', 'local')
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal paused bot fixture.
    const pausedBot = { ...makeBot('paused-cto', 'Paused CTO', 'local'), paused: true } as Bot
    const doutaSummary = makeBotSummary(doutaBot, {
      sidebarIndex: 0,
      lastActivityAt: now - 48 * 3_600_000
    })
    const pausedSummary = makeBotSummary(pausedBot, {
      sidebarIndex: 1,
      paused: true,
      fallbackStatus: 'idle',
      homeStatus: 'idle',
      lastActivityAt: now - 1_000
    })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal working BotItem fixture.
    const workingItem = {
      uid: 'item-231',
      number: 231,
      title: 'Compile release',
      status: 'working',
      chat: { id: 'c-home', kind: 'home', title: 'Home' },
      owner: { botId: doutaBot.id, name: doutaBot.name },
      question: null,
      wait: null,
      links: [],
      othersLastEventId: 'e1',
      snoozedUntil: null,
      lastActivityAt: now - 1_000,
      createdAt: now - 2_000,
      updatedAt: now - 1_000,
      closedAt: null
    } as unknown as BotItem
    const staleUrgentChat: BotChatTreeChat = {
      chatId: 'c-paused',
      title: 'Old alert',
      origin: 'home',
      live: 'needs-you',
      lastActiveAt: now - 1_000,
      unread: true,
      unseen: true,
      closed: false,
      running: [],
      runningTotal: 1,
      finished: [],
      finishedTotal: 0,
      failedTotal: 0
    }

    // Collapsed (chatTree NOT subscribed, items IS live-subscribed for online non-paused Douta2).
    const collapsedRows = assembleMinimalSidebarRows({
      bots: [doutaSummary, pausedSummary],
      homeByBotKey: new Map([
        [doutaSummary.botKey, makeHome(doutaBot, false)],
        [pausedSummary.botKey, makeHome(pausedBot, true)]
      ]),
      itemsByBotKey: new Map([
        [doutaSummary.botKey, { items: [workingItem], seenEventId: 'e1' }],
        [pausedSummary.botKey, { items: [workingItem], seenEventId: 'e1' }]
      ]),
      liveItemBotKeys: new Set([doutaSummary.botKey]),
      botSeenCursorByBotKey: new Map(),
      botItemActivityMarks: {},
      chatsByBotKey: new Map([[pausedSummary.botKey, [staleUrgentChat]]]),
      liveChatBotKeys: new Set(),
      worktrees: [],
      botByWorktreeIdentity: new Map(),
      childWorktreeIdentities: new Set(),
      statusByWorktreeIdentity: new Map(),
      pendingAgentPaneByWorktreeIdentity: new Map(),
      activityAtByWorktreeIdentity: new Map(),
      repoIndex: buildMinimalSidebarRepoIndex([]),
      hostLabels: new Map(),
      active: EMPTY_ACTIVE,
      labels: ROW_LABELS,
      now
    })

    const collapsedView = buildBotViewGroups(
      [doutaSummary, pausedSummary],
      collapsedRows,
      collapsedRows,
      { activeDevice: 'all', onlyAttention: false, query: '', showTempWorktrees: false, now }
    )
    expect(collapsedView.activeGroups.map((g) => [g.bot.bot.id, g.dotStatus])).toEqual([
      ['douta2', 'working']
    ])
    expect(collapsedView.inactiveGroups.map((g) => [g.bot.bot.id, g.dotStatus])).toEqual([
      ['paused-cto', 'idle']
    ])
    expect(
      buildStatusViewBuckets(collapsedRows, { query: '', showTempWorktrees: false }).working.map(
        (r) => r.id
      )
    ).toEqual([`item:${doutaSummary.botKey}:item-231`])

    // Expanded (chatTree subscribed for both): Douta2 stays working, paused bot STILL stays idle.
    const expandedRows = assembleMinimalSidebarRows({
      bots: [doutaSummary, pausedSummary],
      homeByBotKey: new Map([
        [doutaSummary.botKey, makeHome(doutaBot, false)],
        [pausedSummary.botKey, makeHome(pausedBot, true)]
      ]),
      itemsByBotKey: new Map([
        [doutaSummary.botKey, { items: [workingItem], seenEventId: 'e1' }],
        [pausedSummary.botKey, { items: [workingItem], seenEventId: 'e1' }]
      ]),
      liveItemBotKeys: new Set([doutaSummary.botKey, pausedSummary.botKey]),
      botSeenCursorByBotKey: new Map(),
      botItemActivityMarks: {},
      chatsByBotKey: new Map([[pausedSummary.botKey, [staleUrgentChat]]]),
      liveChatBotKeys: new Set([doutaSummary.botKey, pausedSummary.botKey]),
      worktrees: [],
      botByWorktreeIdentity: new Map(),
      childWorktreeIdentities: new Set(),
      statusByWorktreeIdentity: new Map(),
      pendingAgentPaneByWorktreeIdentity: new Map(),
      activityAtByWorktreeIdentity: new Map(),
      repoIndex: buildMinimalSidebarRepoIndex([]),
      hostLabels: new Map(),
      active: EMPTY_ACTIVE,
      labels: ROW_LABELS,
      now
    })

    const expandedView = buildBotViewGroups(
      [doutaSummary, pausedSummary],
      expandedRows,
      expandedRows,
      { activeDevice: 'all', onlyAttention: false, query: '', showTempWorktrees: false, now }
    )
    expect(expandedView.activeGroups.map((g) => [g.bot.bot.id, g.dotStatus])).toEqual([
      ['douta2', 'working']
    ])
    expect(expandedView.inactiveGroups.map((g) => [g.bot.bot.id, g.dotStatus])).toEqual([
      ['paused-cto', 'idle']
    ])
    expect(
      expandedRows
        .filter((r) => r.botKey === pausedSummary.botKey)
        .every((r) => r.status === 'idle')
    ).toBe(true)
  })

  it('retains user-tracked done items in assembleMinimalSidebarRows after mark-read so they appear in Settled drawer', () => {
    const bot = makeBot('cto', 'Orca CTO', 'local')
    const summary = makeBotSummary(bot)
    const rowId = `item:${summary.botKey}:done-1`
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal finished BotItem fixture.
    const doneItem = {
      uid: 'done-1',
      number: 12,
      title: 'Release notes',
      status: 'done',
      chat: { id: 'c-home', kind: 'home', title: 'Home' },
      owner: { botId: bot.id, name: bot.name },
      question: null,
      wait: null,
      links: [],
      othersLastEventId: 'e10',
      snoozedUntil: null,
      lastActivityAt: 900,
      createdAt: 800,
      updatedAt: 900,
      closedAt: 900
    } as unknown as BotItem

    const rows = assembleMinimalSidebarRows({
      bots: [summary],
      homeByBotKey: new Map([[summary.botKey, makeHome(bot, false)]]),
      itemsByBotKey: new Map([[summary.botKey, { items: [doneItem], seenEventId: 'e10' }]]),
      liveItemBotKeys: new Set([summary.botKey]),
      botSeenCursorByBotKey: new Map([[summary.botKey, 10]]),
      botItemActivityMarks: { [`${summary.botKey}\u0000done-1`]: { seen: 10 } },
      chatsByBotKey: new Map(),
      liveChatBotKeys: new Set(),
      worktrees: [],
      botByWorktreeIdentity: new Map(),
      childWorktreeIdentities: new Set(),
      statusByWorktreeIdentity: new Map(),
      pendingAgentPaneByWorktreeIdentity: new Map(),
      activityAtByWorktreeIdentity: new Map(),
      repoIndex: buildMinimalSidebarRepoIndex([]),
      hostLabels: new Map(),
      active: EMPTY_ACTIVE,
      labels: ROW_LABELS,
      now: 1_000,
      settledRows: { [rowId]: 950 }
    })

    expect(rows.some((r) => r.id === rowId && r.status === 'idle')).toBe(true)
  })
})
