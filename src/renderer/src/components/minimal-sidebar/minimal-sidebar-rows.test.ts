import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import { buildBotSummaries } from './minimal-sidebar-bot-summaries'
import { makeChat } from './minimal-sidebar-model.test-fixture'
import { describe, expect, it } from 'vitest'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../../../../shared/project/groups/project-group-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../shared/worktree/types'
import { sumBotGroupStatusCounts } from './minimal-sidebar-bot-subscriptions-plan'
import { buildMinimalSidebarRepoIndex } from './minimal-sidebar-devices'
import { buildBotViewGroups, summarizeStatusCounts } from './minimal-sidebar-model'
import {
  buildProjectCatalog,
  buildProjectTreeView,
  resolveBotBoundProjectKeys
} from './minimal-sidebar-project-tree'
import {
  assembleBotConversationRows,
  assembleWorkspaceSessionRows,
  type MinimalSidebarActiveSelection,
  type MinimalSidebarWorkspaceTabSnapshot
} from './minimal-sidebar-rows'
import type {
  MinimalSidebarAttributedItem,
  MinimalSidebarBotSummary
} from './minimal-sidebar-types'

const EMPTY_ACTIVE: MinimalSidebarActiveSelection = {
  activeWorktreeId: null,
  activeWorkspaceExecutionHostId: null,
  selectedTabId: null,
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

function makeBot(id: string, name: string, hostId: ExecutionHostId, extra: Partial<Bot> = {}): Bot {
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
    createdAt: 1_000,
    ...extra
  } as unknown as Bot
}

function makeHome(bot: Bot, isUnread = false, folderPath?: string): FolderWorkspace {
  return {
    id: bot.folderWorkspaceId,
    name: bot.name,
    folderPath: folderPath ?? `/bots/${bot.id}`,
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

describe('minimal-sidebar v3 project tree, zero ghost worktrees, Bot fusion & BotItem attribution', () => {
  it('flattens child worktree sessions with branch badge, emits ZERO ghost rows when v0-1 has 0 open tabs, and retains 0-session persistent folders (Invariant 1)', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Repo fixture.
    const orcaRepo = {
      id: 'repo-orca',
      displayName: 'orca',
      path: '/work/orca',
      executionHostId: 'local',
      addedAt: 500
    } as unknown as Repo
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal ProjectGroup fixture for remote folder host attribution.
    const remoteGroup = {
      id: 'remote-group',
      name: 'SIH-D-2114',
      executionHostId: 'runtime:sih-d-2114'
    } as unknown as ProjectGroup
    const remoteDmFolder: FolderWorkspace = {
      id: 'folder-dm',
      name: 'dm',
      folderPath: 'D:\\dm',
      comment: '',
      isArchived: false,
      isUnread: false,
      isPinned: false,
      sortOrder: 1,
      lastActivityAt: 400,
      createdAt: 400,
      updatedAt: 400,
      projectGroupId: 'remote-group',
      linkedTask: null
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal main & child worktree fixtures.
    const mainWt = {
      id: 'repo-orca::/work/orca',
      repoId: 'repo-orca',
      hostId: 'local',
      displayName: 'orca',
      comment: '',
      branch: 'refs/heads/main',
      path: '/work/orca',
      isMainWorktree: true,
      isArchived: false,
      isUnread: false,
      lastActivityAt: 900
    } as unknown as Worktree
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal child worktree v0-1 fixture.
    const childV01Wt = {
      id: 'repo-orca::/work/orca-v0-1',
      repoId: 'repo-orca',
      hostId: 'local',
      displayName: 'v0-1',
      comment: '',
      branch: 'refs/heads/v0-1',
      path: '/work/orca-v0-1',
      isMainWorktree: false,
      isArchived: false,
      isUnread: false,
      lastActivityAt: 850
    } as unknown as Worktree

    const repoIndex = buildMinimalSidebarRepoIndex([orcaRepo])
    const hostLabels = new Map<ExecutionHostId, string>([['runtime:sih-d-2114', 'SIH-D-2114']])
    const mainIdentity = composeWorktreeHostIdentity('local', mainWt.id)
    const v01Identity = composeWorktreeHostIdentity('local', childV01Wt.id)

    const mainTab: MinimalSidebarWorkspaceTabSnapshot = {
      tabId: 'tab-main-1',
      worktreeId: mainWt.id,
      hostId: 'local',
      paneKey: 'chat:sess-main-1',
      sessionId: 'sess-main-1',
      isStructuredChat: true,
      title: 'Sidebar v3 planning',
      summary: '',
      isPinned: false,
      status: 'working',
      unread: false,
      lastActivityAt: 1_200
    }
    const v01Tab: MinimalSidebarWorkspaceTabSnapshot = {
      tabId: 'tab-v01-1',
      worktreeId: childV01Wt.id,
      hostId: 'local',
      paneKey: 'chat:sess-v01-1',
      sessionId: 'sess-v01-1',
      isStructuredChat: true,
      title: 'Fix release script',
      summary: '',
      isPinned: false,
      status: 'done_unread',
      unread: true,
      lastActivityAt: 1_100
    }

    // Case A: Both main and v0-1 have open sessions -> flattened under `orca`, v0-1 gets branchBadge.
    const tabsWithV01 = new Map<string, readonly MinimalSidebarWorkspaceTabSnapshot[]>([
      [mainIdentity, [mainTab]],
      [v01Identity, [v01Tab]]
    ])
    const catalogA = buildProjectCatalog({
      repos: [orcaRepo],
      folders: [remoteDmFolder],
      projectGroups: [remoteGroup],
      worktrees: [mainWt, childV01Wt],
      activeWorktreeIdentities: new Set(tabsWithV01.keys()),
      repoIndex,
      hostLabels,
      localDeviceLabel: 'Local'
    })
    const sessionsA = assembleWorkspaceSessionRows({
      worktrees: [mainWt, childV01Wt],
      workspaceTabsByIdentity: tabsWithV01,
      projectInfoByWorktreeIdentity: catalogA.projectInfoByWorktreeIdentity,
      repoIndex,
      hostLabels,
      active: EMPTY_ACTIVE,
      localDeviceLabel: 'Local'
    })
    const treeA = buildProjectTreeView({
      catalog: catalogA.projects,
      sessionRows: sessionsA,
      botRows: [],
      bots: [],
      boundProjectKeysByBotKey: new Map(),
      closedSessions: [],
      hostLabels,
      localDeviceLabel: 'Local',
      activeDevice: 'all',
      fuseProjectBots: true,
      query: '',
      now: 2_000
    })

    const orcaProjA = treeA.projects.find((p) => p.name === 'orca')!
    expect(orcaProjA.sessions.map((s) => [s.title, s.branchBadge])).toEqual([
      ['Sidebar v3 planning', undefined],
      ['Fix release script', 'v0-1']
    ])
    expect(orcaProjA.emptyChildWorktrees).toEqual([])

    // Persistent 0-session remote folder `dm` retains its Project header with 0 fake session rows!
    const dmProjA = treeA.projects.find((p) => p.name === 'dm')!
    expect(dmProjA.hostLabel).toBe('SIH-D-2114')
    expect(dmProjA.sessions).toEqual([])

    // Case B: Empty all chat tabs in v0-1 -> ZERO v0-1 session rows emitted; v0-1 moves to emptyChildWorktrees; closed tab moves to Settled!
    const tabsWithoutV01 = new Map<string, readonly MinimalSidebarWorkspaceTabSnapshot[]>([
      [mainIdentity, [mainTab]]
    ])
    const catalogB = buildProjectCatalog({
      repos: [orcaRepo],
      folders: [remoteDmFolder],
      projectGroups: [remoteGroup],
      worktrees: [mainWt, childV01Wt],
      activeWorktreeIdentities: new Set(tabsWithoutV01.keys()),
      repoIndex,
      hostLabels,
      localDeviceLabel: 'Local'
    })
    const sessionsB = assembleWorkspaceSessionRows({
      worktrees: [mainWt, childV01Wt],
      workspaceTabsByIdentity: tabsWithoutV01,
      projectInfoByWorktreeIdentity: catalogB.projectInfoByWorktreeIdentity,
      repoIndex,
      hostLabels,
      active: EMPTY_ACTIVE,
      localDeviceLabel: 'Local'
    })
    const treeB = buildProjectTreeView({
      catalog: catalogB.projects,
      sessionRows: sessionsB,
      botRows: [],
      bots: [],
      boundProjectKeysByBotKey: new Map(),
      closedSessions: [
        {
          sessionId: 'sess-v01-1',
          workspaceId: childV01Wt.id,
          hostId: 'local',
          projectKey: orcaProjA.projectKey,
          projectName: 'orca',
          branchBadge: 'v0-1',
          title: 'Fix release script',
          path: childV01Wt.path,
          closedAt: 1_500
        }
      ],
      hostLabels,
      localDeviceLabel: 'Local',
      activeDevice: 'all',
      fuseProjectBots: true,
      query: '',
      now: 2_000
    })

    const orcaProjB = treeB.projects.find((p) => p.name === 'orca')!
    expect(orcaProjB.sessions.map((s) => s.title)).toEqual(['Sidebar v3 planning'])
    expect(orcaProjB.sessions.some((s) => s.branchBadge === 'v0-1')).toBe(false)
    expect(orcaProjB.emptyChildWorktrees.map((wt) => wt.id)).toEqual([childV01Wt.id])
    expect(treeB.settledRows.map((r) => [r.kind, r.title, r.projectName])).toEqual([
      ['closed_session', 'Fix release script', 'orca']
    ])
  })

  it('attributes every BotItem to its owning chat via item.chat.id with Home fallback and emits ZERO sibling item rows (Invariant 4)', () => {
    const bot = makeBot('orca-cto', 'Orca CTO', 'local')
    const summary = makeBotSummary(bot, { listedNeedsOwner: 1 })
    const home = makeHome(bot, false)

    const chats: BotChatTreeChat[] = [
      {
        chatId: 'c-home',
        title: 'Home chat',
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
      },
      {
        chatId: 'c-topic',
        title: 'Sidebar v3 implementation',
        origin: 'side',
        live: 'idle',
        lastActiveAt: 920,
        unread: false,
        closed: false,
        running: [],
        runningTotal: 0,
        finished: [],
        finishedTotal: 0,
        failedTotal: 0
      }
    ]

    const items: BotItem[] = [
      // Attributed to Topic Chat `c-topic`.
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal BotItem fixture.
      {
        uid: 'item-topic',
        number: 101,
        title: 'Approve PR #101',
        status: 'needs_you',
        chat: { id: 'c-topic', kind: 'side', title: 'Sidebar v3 implementation' },
        owner: { botId: bot.id, name: bot.name },
        question: { eventId: 'e2', text: 'Merge?', gist: 'Merge?' },
        wait: null,
        links: [],
        othersLastEventId: 'e2',
        snoozedUntil: null,
        lastActivityAt: 980
      } as unknown as BotItem,
      // `gone: true` falls back to Home Chat.
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal gone-chat BotItem fixture.
      {
        uid: 'item-gone',
        number: 102,
        title: 'Orphaned work item',
        status: 'working',
        chat: { id: 'c-deleted', kind: 'side', title: 'Old chat', gone: true },
        owner: { botId: bot.id, name: bot.name },
        question: null,
        wait: null,
        links: [],
        othersLastEventId: 'e3',
        snoozedUntil: null,
        lastActivityAt: 960
      } as unknown as BotItem,
      // `kind: 'home'` falls back to Home Chat.
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal home BotItem fixture.
      {
        uid: 'item-home',
        number: 103,
        title: 'Nightly report ready',
        status: 'done',
        chat: { id: 'c-home', kind: 'home', title: 'Home' },
        owner: { botId: bot.id, name: bot.name },
        question: null,
        wait: null,
        links: [],
        othersLastEventId: 'e12',
        snoozedUntil: null,
        lastActivityAt: 970
      } as unknown as BotItem
    ]

    const unassignedOut = new Map()
    const botRows = assembleBotConversationRows({
      bots: [summary],
      homeByBotKey: new Map([[summary.botKey, home]]),
      itemsByBotKey: new Map([[summary.botKey, { items, seenEventId: 'e10' }]]),
      liveItemBotKeys: new Set([summary.botKey]),
      botSeenCursorByBotKey: new Map([[summary.botKey, 10]]),
      botItemActivityMarks: {},
      chatsByBotKey: new Map([[summary.botKey, chats]]),
      liveChatBotKeys: new Set([summary.botKey]),
      unassignedItemsOut: unassignedOut,
      active: EMPTY_ACTIVE,
      labels: ROW_LABELS,
      now: 1_000
    })

    // Invariant 4 + B16: ZERO sibling item rows; gone/unloaded items stay at Bot level (`unassignedOut`), never staining Home Chat.
    expect(botRows).toHaveLength(2)
    expect(botRows.every((r) => r.kind === 'chat' || r.kind === 'bot_home')).toBe(true)

    const topicRow = botRows.find((r) => r.id.endsWith(':c-topic'))!
    const homeRow = botRows.find((r) => r.id.endsWith(':c-home'))!

    expect(topicRow.attributedItems?.map((i) => i.uid)).toEqual(['item-topic'])
    expect(topicRow.status).toBe('needs_you')
    expect(topicRow.question).toBe('Merge?')

    expect(homeRow.attributedItems?.map((i) => i.uid)).toEqual(['item-home'])
    expect(homeRow.status).toBe('done_unread')
    expect(unassignedOut.get(summary.botKey)?.map((i: { uid: string }) => i.uid)).toEqual([
      'item-gone'
    ])
  })

  it('projects bound and unbound Bot conversations regardless of the legacy fusion preference', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Repo fixture.
    const orcaRepo = {
      id: 'repo-orca',
      displayName: 'orca',
      path: '/work/orca',
      executionHostId: 'local',
      addedAt: 500
    } as unknown as Repo
    const repoIndex = buildMinimalSidebarRepoIndex([orcaRepo])
    const catalog = buildProjectCatalog({
      repos: [orcaRepo],
      folders: [],
      projectGroups: [],
      worktrees: [],
      activeWorktreeIdentities: new Set(),
      repoIndex,
      hostLabels: new Map(),
      localDeviceLabel: 'Local'
    }).projects

    const boundBot = makeBot('orca-cto', 'Orca CTO', 'local', { projectId: 'repo-orca' })
    const personalBot = makeBot('personal-assistant', 'Daily Assistant', 'local')
    const boundSummary = makeBotSummary(boundBot)
    const personalSummary = makeBotSummary(personalBot)

    const boundKeys = resolveBotBoundProjectKeys({
      bot: boundSummary,
      home: makeHome(boundBot),
      workerWorktrees: [],
      catalog,
      storeProjects: [],
      projectHostSetups: [],
      repoIndex
    })
    const personalKeys = resolveBotBoundProjectKeys({
      bot: personalSummary,
      home: makeHome(personalBot),
      workerWorktrees: [],
      catalog,
      storeProjects: [],
      projectHostSetups: [],
      repoIndex
    })
    expect(boundKeys).toEqual(['repo:local\u0000repo-orca'])
    expect(personalKeys).toEqual([])

    const boundRow = assembleBotConversationRows({
      bots: [boundSummary, personalSummary],
      homeByBotKey: new Map([
        [boundSummary.botKey, makeHome(boundBot, true)],
        [personalSummary.botKey, makeHome(personalBot, true)]
      ]),
      itemsByBotKey: new Map(),
      liveItemBotKeys: new Set(),
      botSeenCursorByBotKey: new Map(),
      botItemActivityMarks: {},
      chatsByBotKey: new Map(),
      liveChatBotKeys: new Set(),
      active: EMPTY_ACTIVE,
      labels: ROW_LABELS,
      now: 1_500
    })
    const boundMap = new Map<string, readonly string[]>([[boundSummary.botKey, boundKeys]])

    const modeC = buildProjectTreeView({
      catalog,
      sessionRows: [],
      botRows: boundRow,
      bots: [boundSummary, personalSummary],
      boundProjectKeysByBotKey: boundMap,
      closedSessions: [],
      hostLabels: new Map(),
      localDeviceLabel: 'Local',
      activeDevice: 'all',
      fuseProjectBots: true,
      query: '',
      now: 1_500
    })
    expect(modeC.projects).toHaveLength(1)
    expect(modeC.projects[0]!.sessions).toHaveLength(1)
    expect(modeC.projects[0]!.sessions[0]!.isFusedBot).toBe(true)
    expect(modeC.projects[0]!.sessions[0]!.botId).toBe('orca-cto')
    expect(modeC.unboundBotSessions.map((row) => row.botId)).toEqual(['personal-assistant'])

    const modeA = buildProjectTreeView({
      catalog,
      sessionRows: [],
      botRows: boundRow,
      bots: [boundSummary, personalSummary],
      boundProjectKeysByBotKey: boundMap,
      closedSessions: [],
      hostLabels: new Map(),
      localDeviceLabel: 'Local',
      activeDevice: 'all',
      fuseProjectBots: false,
      query: '',
      now: 1_500
    })
    expect(modeA).toEqual(modeC)
  })

  it('strips stale folded chat/item badges while keeping collapsed live-item working bots active and paused bots muted', () => {
    const now = 10_000_000
    const doutaBot = makeBot('douta2', 'Douta2 CTO', 'local')
    const pausedBot = makeBot('paused-cto', 'Paused CTO', 'local', { paused: true })
    const doutaSummary = makeBotSummary(doutaBot, {
      sidebarIndex: 0,
      lastActivityAt: now - 48 * 3_600_000
    })
    const pausedSummary = makeBotSummary(pausedBot, {
      sidebarIndex: 1,
      paused: true,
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
      lastActivityAt: now - 1_000
    } as unknown as BotItem

    const rows = assembleBotConversationRows({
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
      chatsByBotKey: new Map(),
      liveChatBotKeys: new Set(),
      active: EMPTY_ACTIVE,
      labels: ROW_LABELS,
      now
    })

    const botView = buildBotViewGroups([doutaSummary, pausedSummary], rows, {
      activeDevice: 'all',
      query: '',
      now
    })
    expect(botView.activeGroups.map((g) => [g.bot.bot.id, g.dotStatus])).toEqual([
      ['douta2', 'working']
    ])
    expect(botView.inactiveGroups.map((g) => [g.bot.bot.id, g.dotStatus])).toEqual([
      ['paused-cto', 'idle']
    ])
    expect(summarizeStatusCounts(rows).working).toBe(1)

    // A4: Unassigned Bot-level listedNeedsOwner surfaces on the Bot group (yellow) WITHOUT forging needs_you onto Home Chat!
    const unassignedBot = makeBot('unassigned-cto', 'Unassigned CTO', 'local')
    const unassignedSummary = makeBotSummary(unassignedBot, {
      listedNeedsOwner: 2,
      homeStatus: 'idle',
      fallbackStatus: 'idle'
    })
    const unloadedItem: BotItem = {
      ...workingItem,
      uid: 'item-unloaded',
      status: 'needs_you',
      chat: { id: 'c-unloaded', kind: 'chat', title: 'Topic T' },
      owner: { botId: unassignedBot.id, name: unassignedBot.name }
    }
    const unassignedOut = new Map<string, readonly MinimalSidebarAttributedItem[]>()
    const unassignedRows = assembleBotConversationRows({
      bots: [unassignedSummary],
      homeByBotKey: new Map([[unassignedSummary.botKey, makeHome(unassignedBot, false)]]),
      itemsByBotKey: new Map([[unassignedSummary.botKey, { items: [unloadedItem] }]]),
      liveItemBotKeys: new Set([unassignedSummary.botKey]),
      botSeenCursorByBotKey: new Map(),
      botItemActivityMarks: {},
      chatsByBotKey: new Map(),
      liveChatBotKeys: new Set(),
      unassignedItemsOut: unassignedOut,
      active: EMPTY_ACTIVE,
      labels: ROW_LABELS,
      now
    })
    expect(unassignedRows[0]!.kind).toBe('bot_home')
    expect(unassignedRows[0]!.status).toBe('idle')
    const unassignedView = buildBotViewGroups([unassignedSummary], unassignedRows, {
      activeDevice: 'all',
      query: '',
      now
    })
    expect(unassignedView.activeGroups[0]!.dotStatus).toBe('needs_you')
    expect(unassignedView.activeGroups[0]!.counts.needsYou).toBe(2)
    expect(unassignedView.activeGroups[0]!.homeRow?.status).toBe('idle')
    expect(unassignedRows[0]?.attributedItems).toBeUndefined()
    expect(unassignedOut.get(unassignedSummary.botKey)?.[0]?.uid).toBe('item-unloaded')
    const rolledUp = buildBotViewGroups([makeBotSummary(unassignedBot)], unassignedRows, {
      activeDevice: 'all',
      query: '',
      now,
      unassignedItemsByBotKey: unassignedOut
    })
    expect(rolledUp.groups[0]?.unassignedItems?.map((item) => item.uid)).toEqual(['item-unloaded'])
    expect(rolledUp.groups[0]?.dotStatus).toBe('needs_you')
    expect(sumBotGroupStatusCounts(rolledUp.groups).needsYou).toBe(1)
  })
})

it('keeps the folder rollup on the Bot and rejects the old Home pane after clear', () => {
  const bot = makeBot('home-owner', 'Owner', 'local', { chatSessionId: 'home-root' })
  const key = botRefKey(bot)
  const folder = makeHome(bot, true)
  const summaryInput: Parameters<typeof buildBotSummaries>[0] = {
    orderedBots: [bot],
    botMetaSnapshot: '',
    activeSelection: EMPTY_ACTIVE,
    hostLabels: new Map(),
    localDeviceLabel: 'Local',
    offlineHostIds: new Set(),
    previewByBotKey: new Map([
      [
        key,
        {
          ownStatus: 'permission',
          status: 'permission',
          rollupMinimalStatus: 'needs_you',
          unread: true,
          paused: false
        }
      ]
    ])
  }
  const project = (chat?: BotChatTreeChat, entry?: AgentStatusEntry) =>
    assembleBotConversationRows({
      bots: buildBotSummaries(summaryInput),
      homeByBotKey: new Map([[key, folder]]),
      itemsByBotKey: new Map(),
      liveItemBotKeys: new Set(),
      botSeenCursorByBotKey: new Map(),
      botItemActivityMarks: {},
      chatsByBotKey: chat ? new Map([[key, [chat]]]) : new Map(),
      liveChatBotKeys: chat ? new Set([key]) : new Set(),
      agentEntriesByBotKey: entry ? new Map([[key, new Map([[entry.paneKey, entry]])]]) : new Map(),
      active: EMPTY_ACTIVE,
      labels: ROW_LABELS,
      now: 30
    })[0]
  const oldPane: AgentStatusEntry = {
    paneKey: chatPaneKey('home-root'),
    state: 'blocked',
    updatedAt: 20,
    stateStartedAt: 20,
    stateHistory: [],
    prompt: ''
  }
  const live = makeChat({ chatId: 'home-root', origin: 'home', liveSessionId: 'home-next' })
  expect(buildBotSummaries(summaryInput)[0]?.fallbackStatus).toBe('needs_you')
  expect(project()).toMatchObject({ kind: 'bot_home', status: 'idle', unread: false })
  expect(project(live, oldPane)).toMatchObject({ kind: 'chat', status: 'idle', unread: false })
  expect(project(live, { ...oldPane, paneKey: chatPaneKey('home-next') })?.status).toBe('needs_you')
  const worker = { key: 'worker', title: 'Worker', startedAt: 20, state: 'needs-you' } as const
  const failedWorker = { ...worker, key: 'failed-worker', state: 'failed' } as const
  const workingWorker = { ...worker, key: 'working-worker', state: 'running' } as const
  expect(
    project({ ...live, running: [worker, failedWorker, workingWorker], runningTotal: 3 })
  ).toMatchObject({
    status: 'needs_you',
    activitySource: { kind: 'home_workers', workerStatus: 'needs_you', count: 1 }
  })
  expect(
    project({ ...live, running: [failedWorker, workingWorker], runningTotal: 2 })?.activitySource
  ).toEqual({ kind: 'home_workers', workerStatus: 'failed', count: 1 })
  expect(project({ ...live, running: [workingWorker], runningTotal: 1 })?.activitySource).toEqual({
    kind: 'home_workers',
    workerStatus: 'working',
    count: 1
  })
  expect(
    project({ ...live, running: [{ ...worker, note: 'from-closed-chat' }], runningTotal: 1 })
  ).toMatchObject({
    status: 'needs_you',
    activitySource: { kind: 'closed_topic_handover' }
  })
})
