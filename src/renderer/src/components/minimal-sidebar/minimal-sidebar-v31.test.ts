import { expect, it } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { buildBotViewGroups } from './minimal-sidebar-bot-groups'
import { withMinimalSidebarPersonalSessions } from './minimal-sidebar-dual-views'
import {
  minimalSidebarOrderKeys,
  minimalSidebarRowOrderEntry,
  orderMinimalSidebarRows,
  registerMinimalSidebarOrder,
  reorderMinimalSidebarOrder
} from './minimal-sidebar-manual-order'
import { parseMinimalSidebarPrefs } from './minimal-sidebar-prefs-codec'
import { buildProjectTreeView, repoProjectKey } from './minimal-sidebar-project-tree'
import { minimalSidebarRowSettlementKey } from './minimal-sidebar-row-classification'
import {
  applyRowSettlementState,
  canDragSettleRow,
  countMinimalSidebarReadyToSettle,
  minimalSidebarRowCompletion
} from './minimal-sidebar-settlement'
import {
  executeMinimalSidebarSettle,
  planMinimalSidebarSettleTabClose,
  type MinimalSidebarSettleTabCandidate
} from './minimal-sidebar-settle-tab-close'
import type { MinimalSidebarBotSummary, MinimalSidebarRow } from './minimal-sidebar-types'

function makeBot(id: string): MinimalSidebarBotSummary {
  const bot: Bot = {
    id,
    name: id,
    folder: id,
    folderWorkspaceId: id,
    hostId: 'local',
    agent: 'codex',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: null,
    createdAt: 1,
    updatedAt: 1
  }
  return {
    bot,
    botKey: `local\u0000${id}`,
    name: id,
    hostId: 'local',
    hostLabel: 'Local',
    offline: false,
    sidebarIndex: 0,
    listedNeedsOwner: 0,
    fallbackStatus: 'idle',
    homeStatus: 'idle',
    fallbackUnread: false,
    active: false
  }
}

function projectSession(id: string, hostId: ExecutionHostId = 'local'): MinimalSidebarRow {
  return {
    id: `session:${hostId}\u0000${id}`,
    kind: 'session',
    hostId,
    hostLabel: hostId,
    projectKey: repoProjectKey(hostId, 'alpha'),
    projectName: 'Alpha',
    botKey: null,
    botName: null,
    title: id,
    summary: '',
    status: 'idle',
    unread: false,
    lastActivityAt: 10,
    repoName: 'Alpha',
    branch: 'main',
    path: '/alpha',
    selected: false,
    sessionId: id,
    target: {
      kind: 'session',
      worktreeId: 'alpha::main',
      hostId,
      tabId: `tab-${id}`,
      paneKey: `chat:${id}`,
      sessionId: id,
      isStructuredChat: true
    }
  }
}

function botChat(summary: MinimalSidebarBotSummary, id: string, home = false): MinimalSidebarRow {
  const chat: BotChatTreeChat = {
    chatId: id,
    title: id,
    origin: home ? 'home' : 'side',
    live: 'idle',
    lastActiveAt: 10,
    unread: false,
    closed: false,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0
  }
  const { projectKey: _projectKey, projectName: _projectName, ...row } = projectSession(id)
  return {
    ...row,
    id: `chat:${summary.botKey}:${id}`,
    kind: 'chat',
    botKey: summary.botKey,
    botId: summary.bot.id,
    botName: summary.name,
    isHomeChat: home,
    isTopicChat: !home,
    target: { kind: 'chat', bot: summary.bot, chat }
  }
}

it('keeps Home unread separate from the ready-to-settle state and discards legacy Home settlement', () => {
  const bot = makeBot('owner')
  const home = {
    ...botChat(bot, 'home', true),
    status: 'done_unread',
    unread: true
  } satisfies MinimalSidebarRow
  const homeKey = 'bot-home:local\u0000owner'
  const key = 'session:local\u0000project'
  const prefs = parseMinimalSidebarPrefs(
    JSON.stringify({
      version: 3,
      unsettledRows: { [homeKey]: 13 },
      settledRows: { [homeKey]: 13, [key]: 13 },
      openSettledKeys: [homeKey, key]
    })
  )
  expect(prefs.unsettledRows).toEqual({})
  expect(prefs.settledRows).toEqual({ [key]: 13 })
  expect(prefs.openSettledKeys).toEqual([key])
  expect(minimalSidebarRowCompletion(applyRowSettlementState(home))).toBe('done_unread')
  expect(countMinimalSidebarReadyToSettle([home])).toBe(0)

  const readHome = { ...home, unread: false }
  const view = buildBotViewGroups([{ ...bot, fallbackUnread: true }], [readHome], {
    activeDevice: 'all',
    query: '',
    settlement: { unsettledRows: { [homeKey]: 13 }, settledRows: { [homeKey]: 13 } }
  })
  expect(view.groups[0]?.homeRow?.status).toBe('idle')
  expect(view.groups[0]?.counts.doneUnread).toBe(0)
  expect(view.settledTopicChats).toEqual([])

  for (const row of [projectSession('project'), botChat(bot, 'topic')]) {
    const viewed = applyRowSettlementState(row, { unsettledRows: { [row.id]: 13 } })
    expect(minimalSidebarRowCompletion(viewed)).toBe('ready_viewed')
  }
})

it('gives every active conversation one home in both views and shares the settled drawer', () => {
  const first = makeBot('both')
  const unbound = makeBot('general')
  const alpha = repoProjectKey('local', 'alpha')
  const beta = repoProjectKey('local', 'beta')
  const home = botChat(first, 'home', true)
  const topic = botChat(first, 'topic')
  const closedTopic = botChat(first, 'settled')
  const activeAgain = {
    ...botChat(first, 'resurfaced'),
    status: 'working',
    lastActivityAt: 21,
    target: {
      kind: 'chat',
      bot: first.bot,
      chat: {
        chatId: 'resurfaced',
        title: 'Resurfaced',
        origin: 'side',
        live: 'replying',
        lastActiveAt: 21,
        closed: true,
        closedAt: 20,
        unread: false,
        running: [],
        runningTotal: 0,
        finished: [],
        finishedTotal: 0,
        failedTotal: 0
      }
    }
  } satisfies MinimalSidebarRow
  const fallback = botChat(unbound, 'side')
  const session = projectSession('project')
  const projectSettled = projectSession('settled')
  const settlement = { settledRows: { [closedTopic.id]: 20, [projectSettled.id]: 20 } }
  const bots = [first, unbound]
  const botRows = [home, topic, closedTopic, fallback, topic, activeAgain]
  const tree = buildProjectTreeView({
    catalog: [
      { key: beta, name: 'Beta' },
      { key: alpha, name: 'Alpha' }
    ].map(({ key, name }) => ({
      projectKey: key,
      name,
      sourceKind: 'repo',
      path: `/${name}`,
      hostId: 'local',
      hostLabel: 'Local',
      primaryWorktreeId: key,
      emptyChildWorktrees: [],
      lastActivityAt: 0
    })),
    sessionRows: [session, projectSettled],
    botRows,
    bots,
    closedSessions: [],
    boundProjectKeysByBotKey: new Map([[first.botKey, [beta, alpha]]]),
    hostLabels: new Map(),
    localDeviceLabel: 'Local',
    activeDevice: 'all',
    fuseProjectBots: false,
    query: '',
    now: 20,
    settlement
  })
  const botView = buildBotViewGroups(bots, botRows, {
    activeDevice: 'all',
    query: '',
    now: 20,
    settlement
  })
  const view = withMinimalSidebarPersonalSessions(botView, tree, '')
  const keys = (rows: readonly MinimalSidebarRow[]) =>
    rows.map(minimalSidebarRowSettlementKey).sort()
  const activeKeys = [
    'bot-home:local\u0000both',
    'chat:local\u0000both:resurfaced',
    'chat:local\u0000both:topic',
    'chat:local\u0000general:side',
    'session:local\u0000project'
  ]
  expect(
    keys([...tree.projects.flatMap((project) => project.sessions), ...tree.unboundBotSessions])
  ).toEqual(activeKeys)
  expect(
    keys([...view.groups.flatMap((group) => group.rows), ...view.personalProjectSessions])
  ).toEqual(activeKeys)
  expect(tree.projects.find((project) => project.projectKey === beta)?.sessions).toEqual([])
  expect(view.personalProjectSessions[0]?.projectName).toBe('Alpha')
  expect(keys(view.settledRows)).toEqual([
    'chat:local\u0000both:settled',
    'session:local\u0000settled'
  ])
  expect(keys(tree.settledRows)).toEqual(keys(view.settledRows))
})

it('keeps drawer slots across activity and one-device reordering, then puts new sessions first and new Bots last', () => {
  const first = projectSession('one')
  const second = projectSession('two')
  const remote = projectSession('one', 'runtime:paired')
  const added = projectSession('new')
  const group = { list: 'personalSessionsInBots' } as const
  const bots = { list: 'bots' } as const
  const registered = registerMinimalSidebarOrder(undefined, [
    { group, entries: [first, remote, second].map(minimalSidebarRowOrderEntry) },
    { group: bots, entries: [{ key: 'local\u0000bot1' }] }
  ])
  const request = {
    group,
    visibleKeys: [first.id, second.id],
    activeKey: second.id,
    overKey: first.id,
    query: ''
  }
  expect(reorderMinimalSidebarOrder(registered, { ...request, query: 'filter' })).toBe(registered)
  const reordered = reorderMinimalSidebarOrder(registered, request)
  expect(minimalSidebarOrderKeys(reordered, group)).toEqual([
    'session:local\u0000two',
    'session:runtime:paired\u0000one',
    'session:local\u0000one'
  ])
  const restored = registerMinimalSidebarOrder(reordered, [
    { group, entries: [first, remote, added].map(minimalSidebarRowOrderEntry) },
    { group: bots, entries: [{ key: 'runtime:paired\u0000new-bot' }, { key: 'local\u0000bot1' }] }
  ])
  const pane = 'tab:local\u0000alpha::main\u0000tab-two\u0000pane:second'
  const tty = {
    ...second,
    target: {
      kind: 'session',
      worktreeId: 'alpha::main',
      hostId: 'local',
      tabId: 'tab-two',
      paneKey: 'pane:second',
      sessionId: 'two',
      providerSessionId: 'provider-two',
      isStructuredChat: false
    }
  } satisfies MinimalSidebarRow
  const beforeProvider = registerMinimalSidebarOrder(undefined, [
    { group, entries: [{ key: first.id }, { key: pane }, { key: remote.id }] }
  ])
  expect(
    minimalSidebarOrderKeys(
      registerMinimalSidebarOrder(beforeProvider, [
        { group, entries: [minimalSidebarRowOrderEntry(tty)] }
      ]),
      group
    )
  ).toEqual([
    'session:local\u0000one',
    'session:local\u0000provider-two',
    'session:runtime:paired\u0000one'
  ])
  const parsed = parseMinimalSidebarPrefs(JSON.stringify({ manualOrder: restored })).manualOrder
  expect(minimalSidebarOrderKeys(parsed, bots)).toEqual([
    'local\u0000bot1',
    'runtime:paired\u0000new-bot'
  ])
  for (const status of ['working', 'needs_you', 'failed', 'done_unread', 'idle'] as const) {
    const rows = [first, added, { ...second, status, lastActivityAt: 5_000 }, remote]
    expect(
      orderMinimalSidebarRows(rows, minimalSidebarOrderKeys(parsed, group)).map((row) => row.id)
    ).toEqual([
      'session:local\u0000new',
      'session:local\u0000two',
      'session:runtime:paired\u0000one',
      'session:local\u0000one'
    ])
  }
  expect(canDragSettleRow({ ...first, status: 'working' })).toEqual({
    allowed: false,
    reason: 'working'
  })
  expect(canDragSettleRow({ ...first, status: 'needs_you' })).toEqual({
    allowed: false,
    reason: 'needs_you'
  })
  expect(canDragSettleRow(botChat(makeBot('owner'), 'home', true))).toEqual({
    allowed: false,
    reason: 'home_chat'
  })
})

it('commits settlement only after a confirmed close and protects Home, pinned and PTY tabs', async () => {
  const project = projectSession('project')
  const bot = makeBot('owner')
  const topic = botChat(bot, 'topic')
  const home = botChat(bot, 'home', true)
  const tab: MinimalSidebarSettleTabCandidate = {
    hostId: 'local',
    workspaceId: 'alpha::main',
    tabId: 'tab-project',
    sessionId: 'project',
    contentType: 'agent-session'
  }
  const plan = planMinimalSidebarSettleTabClose(project, [{ ...tab, hostId: 'runtime:twin' }, tab])
  const outcome = Promise.withResolvers<boolean>()
  const events: string[] = []
  const settle = () => {
    events.push('settled')
  }
  const pending = executeMinimalSidebarSettle(
    plan,
    (target) => {
      events.push(`${target.hostId}/${target.workspaceId}/${target.sessionId}/${target.tabId}`)
      return outcome.promise
    },
    settle
  )
  expect(events).toEqual(['local/alpha::main/project/tab-project'])
  outcome.resolve(true)
  expect(await pending).toBe(true)
  expect(events).toEqual(['local/alpha::main/project/tab-project', 'settled'])

  const topicPlan = planMinimalSidebarSettleTabClose(topic, [
    {
      ...tab,
      workspaceId: 'folder:owner',
      sessionId: 'topic',
      tabId: 'topic-tab'
    }
  ])
  expect(topicPlan).toMatchObject({
    kind: 'close',
    target: { sessionId: 'topic', tabId: 'topic-tab' }
  })
  events.length = 0
  expect(await executeMinimalSidebarSettle(topicPlan, async () => false, settle)).toBe(false)
  expect(
    await executeMinimalSidebarSettle(
      topicPlan,
      async () => {
        throw new Error('Host failed')
      },
      settle
    )
  ).toBe(false)
  expect(events).toEqual([])

  const protectedPlans = [
    planMinimalSidebarSettleTabClose(home, []),
    planMinimalSidebarSettleTabClose(project, [{ ...tab, isPinned: true }]),
    planMinimalSidebarSettleTabClose(project, [{ ...tab, contentType: 'terminal' }]),
    planMinimalSidebarSettleTabClose(project, [])
  ]
  for (const protectedPlan of protectedPlans) {
    await executeMinimalSidebarSettle(
      protectedPlan,
      async () => {
        events.push('close')
        return true
      },
      settle
    )
  }
  expect(events).toEqual(['settled', 'settled', 'settled'])
})
