import { expect, it } from 'vitest'
import { useAppStore } from '@/store/index'
import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import { createMinimalSidebarLiveBotCache } from './MinimalSidebarBotSubscriptions'
import { buildBotViewGroups } from './minimal-sidebar-bot-groups'
import { buildBotSummaries } from './minimal-sidebar-bot-summaries'
import {
  scopedMinimalSidebarOrderKeys,
  withMinimalSidebarPersonalSessions
} from './minimal-sidebar-dual-views'
import {
  createMinimalSidebarHeldCloses,
  minimalSidebarHeldCloses,
  projectMinimalSidebarHeldCloses
} from './minimal-sidebar-close-recovery'
import {
  minimalSidebarOrderKeys,
  minimalSidebarRowOrderEntry,
  orderMinimalSidebarRows,
  registerMinimalSidebarOrder,
  reorderMinimalSidebarOrder
} from './minimal-sidebar-manual-order'
import { parseMinimalSidebarPrefs } from './minimal-sidebar-prefs-codec'
import { forgetMinimalSidebarSession } from './minimal-sidebar-prefs-governance'
import { readMinimalSidebarPrefs } from './minimal-sidebar-prefs-store'
import {
  planMinimalSidebarNativeSettle,
  settleMinimalSidebarConversation
} from './minimal-sidebar-native-settle'
import { uniqueProjectSessionRows } from './minimal-sidebar-project-membership'
import { buildProjectTreeView, repoProjectKey } from './minimal-sidebar-project-tree'
import { assembleBotConversationRows } from './minimal-sidebar-rows'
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
    expect(minimalSidebarRowCompletion(viewed)).toBeNull()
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
        unread: false,
        running: [],
        runningTotal: 0,
        finished: [],
        finishedTotal: 0,
        failedTotal: 0
      }
    }
  } satisfies MinimalSidebarRow
  const fallback = botChat(unbound, 'home', true)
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
    'bot-home:local\u0000general',
    'chat:local\u0000both:resurfaced',
    'chat:local\u0000both:topic',
    'session:local\u0000project'
  ]
  expect(
    keys([...tree.projects.flatMap((project) => project.sessions), ...tree.unboundBotSessions])
  ).toEqual(activeKeys)
  expect(
    keys([...view.groups.flatMap((group) => group.rows), ...view.personalProjectSessions])
  ).toEqual(activeKeys)
  expect(tree.projects.find((project) => project.projectKey === beta)?.sessions).toEqual([])
  expect(tree.projects.find((project) => project.projectKey === alpha)?.counts.working).toBe(1)
  expect(tree.unboundBotSessions).toMatchObject([{ isFusedBot: true, title: 'general · home' }])
  expect(view.personalProjectSessions[0]?.projectName).toBe('Alpha')
  expect(keys(view.settledRows)).toEqual([
    'chat:local\u0000both:settled',
    'session:local\u0000settled'
  ])
  expect(keys(tree.settledRows)).toEqual(keys(view.settledRows))
})

it('keeps a cross-Device Bot project in the already scoped project order', () => {
  const owner = makeBot('owner')
  const key = repoProjectKey('runtime:paired', 'alpha')
  const tree = buildProjectTreeView({
    catalog: [
      {
        projectKey: key,
        name: 'Alpha',
        sourceKind: 'repo',
        path: '/alpha',
        hostId: 'runtime:paired',
        hostLabel: 'Paired',
        primaryWorktreeId: 'alpha::main',
        emptyChildWorktrees: [],
        lastActivityAt: 0
      }
    ],
    sessionRows: [],
    botRows: [botChat(owner, 'home', true)],
    bots: [owner],
    boundProjectKeysByBotKey: new Map([[owner.botKey, [key]]]),
    closedSessions: [],
    hostLabels: new Map(),
    localDeviceLabel: 'Local',
    activeDevice: 'local',
    query: '',
    now: 20
  })
  const botView = buildBotViewGroups([], [], { activeDevice: 'local', query: '' })
  expect(
    scopedMinimalSidebarOrderKeys(
      { list: 'projects' },
      tree,
      withMinimalSidebarPersonalSessions(botView, tree, '')
    )
  ).toEqual(['repo:runtime:paired\u0000alpha'])
})

it('clears an acknowledged Home from the cold chat tree even with a retained successful reply', () => {
  const bot: Bot = { ...makeBot('owner').bot, chatSessionId: 'home-session' }
  const paneKey = chatPaneKey('home-session')
  const entry: AgentStatusEntry = {
    state: 'done',
    prompt: '',
    updatedAt: 20,
    stateStartedAt: 20,
    paneKey,
    stateHistory: [],
    mainAgent: { state: 'done', stateStartedAt: 20, outcome: 'success' }
  }
  const active = {
    activeWorktreeId: null,
    activeWorkspaceExecutionHostId: null,
    selectedTabId: null,
    activeSessionId: null,
    activeSessionWorkspaceId: null,
    activeSessionHostId: null
  }
  for (const unread of [true, false]) {
    const bots = buildBotSummaries({
      orderedBots: [bot],
      botMetaSnapshot: '',
      activeSelection: active,
      now: 20,
      homePanesByBotKey: new Map([['local\u0000owner', { paneKey, entry, unread }]]),
      previewByBotKey: new Map([
        [
          'local\u0000owner',
          {
            status: 'done',
            ownStatus: 'done',
            rollupMinimalStatus: unread ? 'done_unread' : 'idle',
            unread,
            paused: false
          }
        ]
      ]),
      hostLabels: new Map(),
      localDeviceLabel: 'Local',
      offlineHostIds: new Set()
    })
    const rows = assembleBotConversationRows({
      bots,
      active,
      now: 20,
      labels: {
        localDevice: 'Local',
        homeChat: 'Home Chat',
        untitledChat: 'Untitled',
        botHomeSummary: ''
      },
      homeByBotKey: new Map(),
      itemsByBotKey: new Map(),
      liveItemBotKeys: new Set(),
      botSeenCursorByBotKey: new Map(),
      botItemActivityMarks: {},
      chatsByBotKey: new Map(),
      liveChatBotKeys: new Set()
    })
    const view = buildBotViewGroups(bots, rows, { activeDevice: 'all', query: '' })
    expect(view.groups[0]?.homeRow).toMatchObject({
      kind: 'bot_home',
      status: unread ? 'done_unread' : 'idle',
      unread
    })
    expect(view.groups[0]?.counts.doneUnread).toBe(Number(unread))
  }
})

it('preserves split-view pin and selection when the native planner finds a duplicate in any workspace', () => {
  const row = projectSession('project')
  if (row.target.kind !== 'session') {
    throw new Error('Expected a project session')
  }
  const replica = {
    ...row,
    id: `${row.id}\u0000replica`,
    isPinned: true,
    selected: true,
    target: { ...row.target, tabId: 'pinned-copy' }
  }
  expect(uniqueProjectSessionRows([row, replica])).toMatchObject([
    { id: row.id, isPinned: true, selected: true, target: { tabId: 'tab-project' } }
  ])

  const tab: Tab = {
    id: 'tab-project',
    entityId: 'project',
    worktreeId: 'alpha::main',
    groupId: 'first',
    executionHostId: 'local',
    contentType: 'agent-session',
    label: 'Project',
    color: null,
    customLabel: null,
    sortOrder: 0,
    createdAt: 10
  }
  const saved = useAppStore.getState().unifiedTabsByWorktree
  try {
    useAppStore.setState({ unifiedTabsByWorktree: { 'alpha::main': [tab] } })
    expect(planMinimalSidebarNativeSettle(row).kind).toBe('close')
    useAppStore.setState({
      unifiedTabsByWorktree: {
        'alpha::main': [tab, { ...tab, id: 'pinned-copy', groupId: 'second', isPinned: true }]
      }
    })
    expect(planMinimalSidebarNativeSettle(row)).toEqual({ kind: 'settle_only', reason: 'pinned' })
    useAppStore.setState({
      unifiedTabsByWorktree: {
        'alpha::main': [tab],
        'beta::main': [{ ...tab, worktreeId: 'beta::main', id: 'other-copy' }]
      }
    })
    expect(planMinimalSidebarNativeSettle(row)).toEqual({
      kind: 'settle_only',
      reason: 'protected_workspace'
    })
    const viewed = 'person:home:owner:teammate'
    useAppStore.setState({
      unifiedTabsByWorktree: {
        'alpha::main': [tab],
        [viewed]: [{ ...tab, worktreeId: viewed, id: 'viewed-copy' }]
      }
    })
    expect(planMinimalSidebarNativeSettle(row)).toEqual({
      kind: 'settle_only',
      reason: 'protected_workspace'
    })
  } finally {
    useAppStore.setState({ unifiedTabsByWorktree: saved })
  }
})

const projectTab = {
  hostId: 'local',
  workspaceId: 'alpha::main',
  sessionId: 'project',
  tabId: 'tab-project',
  contentType: 'agent-session'
} satisfies MinimalSidebarSettleTabCandidate

it('releases a cancelled close without relying on another sidebar render', async () => {
  const held = createMinimalSidebarHeldCloses()
  const row = projectSession('project')
  const plan = planMinimalSidebarSettleTabClose(row, [projectTab])
  const response = Promise.withResolvers<'not_started'>()
  const closed: string[] = []
  const commit = () => {
    closed.push('settled')
  }
  const pending = held.settle(row, plan, () => response.promise, commit)
  expect(held.read().get(row.id)?.phase).toBe('closing')
  response.resolve('not_started')
  expect(await pending).toBe(false)
  expect(held.read().size).toBe(0)
  expect(closed).toEqual([])
  expect(await held.settle(row, plan, async () => 'closed', commit)).toBe(true)
  expect(closed).toEqual(['settled'])
})

it('retains a valid project row after host refusal and requires another confirmed close on retry', async () => {
  const held = createMinimalSidebarHeldCloses()
  const row = projectSession('project')
  const closed: string[] = []
  const commit = () => {
    closed.push('settled')
  }
  const plan = planMinimalSidebarSettleTabClose(row, [projectTab])
  expect(await held.settle(row, plan, async () => 'unconfirmed', commit)).toBe(false)
  const { sessionRows } = projectMinimalSidebarHeldCloses(held.read(), [], [])
  expect(sessionRows).toMatchObject([
    { kind: 'session', target: { kind: 'session', tabId: 'tab-project' } }
  ])
  const [recovery] = sessionRows
  expect(
    await held.settle(
      recovery!,
      planMinimalSidebarSettleTabClose(recovery!, []),
      async () => 'closed',
      commit
    )
  ).toBe(false)
  expect(closed).toEqual([])

  held.releaseRecoveredRows([row], new Set(), { unifiedTabsByWorktree: {} })
  const fresh = planMinimalSidebarSettleTabClose(row, [projectTab])
  expect(await held.settle(row, fresh, async () => 'closed', commit)).toBe(true)
  expect(closed).toEqual(['settled'])
  expect(held.read().size).toBe(0)
})

it('clears a failed Topic when its host reports closure and cancels any late commit after deletion', async () => {
  const topic = botChat(makeBot('owner'), 'topic')
  if (topic.target.kind !== 'chat') {
    throw new Error('Expected a Topic Chat')
  }
  const tab = { ...projectTab, tabId: 'tab-topic', workspaceId: 'folder:owner', sessionId: 'topic' }
  const plan = planMinimalSidebarSettleTabClose(topic, [tab])
  const closed: string[] = []
  const commit = () => {
    closed.push('settled')
  }
  const held = minimalSidebarHeldCloses
  const tabState = { unifiedTabsByWorktree: {} }
  try {
    expect(await held.settle(topic, plan, async () => 'unconfirmed', commit)).toBe(false)
    held.releaseRecoveredRows([topic], new Set(), tabState)
    expect(held.read().get(topic.id)?.phase).toBe('recovery')
    const observed = {
      ...topic,
      target: { ...topic.target, chat: { ...topic.target.chat, closed: true } }
    }
    held.releaseRecoveredRows([observed], new Set(), tabState)
    expect(held.read().size).toBe(0)
    expect(projectMinimalSidebarHeldCloses(held.read(), [], [observed]).botRows).toEqual([observed])

    const response = Promise.withResolvers<'closed'>()
    const pending = held.settle(topic, plan, () => response.promise, commit)
    forgetMinimalSidebarSession(topic.id)
    response.resolve('closed')
    expect(await pending).toBe(false)
    expect(closed).toEqual([])
    expect(held.read().size).toBe(0)
  } finally {
    held.forget(topic.id)
  }
})

it.each([
  { scenario: 'the live host backgrounds its tab', reappears: false },
  { scenario: 'its tab reappears and is then pinned', reappears: true }
])('allows a Topic to settle after $scenario', async ({ reappears }) => {
  const bot = makeBot('owner')
  const topic = botChat(bot, 'topic')
  if (topic.target.kind !== 'chat') {
    throw new Error('Expected a Topic Chat')
  }
  const chat = { ...topic.target.chat, liveSessionId: 'live-topic' }
  const before = { ...topic, target: { ...topic.target, chat: { ...chat, tab: true } } }
  const observed = { ...topic, target: { ...topic.target, chat: { ...chat, tab: reappears } } }
  const workspaceId = 'folder:owner'
  const tab: Tab = {
    id: 'tab-topic',
    entityId: 'live-topic',
    worktreeId: workspaceId,
    groupId: 'main',
    executionHostId: 'local',
    contentType: 'agent-session',
    label: 'Topic',
    color: null,
    customLabel: null,
    sortOrder: 0,
    createdAt: 10
  }
  const saved = useAppStore.getState().unifiedTabsByWorktree
  const held = minimalSidebarHeldCloses
  const liveCache = createMinimalSidebarLiveBotCache()
  const response = Promise.withResolvers<'unconfirmed'>()
  try {
    useAppStore.setState({ unifiedTabsByWorktree: { [workspaceId]: [tab] } })
    const plan = planMinimalSidebarNativeSettle(before)
    expect(plan.kind).toBe('close')
    const pending = held.settle(
      before,
      plan,
      () => response.promise,
      () => {
        throw new Error('An unconfirmed close cannot commit')
      }
    )
    useAppStore.setState({ unifiedTabsByWorktree: {} })
    liveCache.setChats(bot.botKey, [observed.target.chat], false)
    const { liveChatBotKeys } = liveCache.getSnapshot()
    held.releaseRecoveredRows([observed], liveChatBotKeys, useAppStore.getState())
    expect(held.read().get(topic.id)?.phase).toBe('closing')

    response.resolve('unconfirmed')
    expect(await pending).toBe(false)
    held.releaseRecoveredRows([observed], new Set(), useAppStore.getState())
    expect(held.read().get(topic.id)?.phase).toBe('recovery')
    expect(readMinimalSidebarPrefs().settledRows[topic.id]).toBeUndefined()

    if (reappears) {
      useAppStore.setState({
        unifiedTabsByWorktree: { [workspaceId]: [{ ...tab, executionHostId: 'runtime:other' }] }
      })
      held.releaseRecoveredRows([observed], liveChatBotKeys, useAppStore.getState())
      expect(held.read().get(topic.id)?.phase).toBe('recovery')
      useAppStore.setState({ unifiedTabsByWorktree: { [workspaceId]: [tab] } })
    }
    held.releaseRecoveredRows([observed], liveChatBotKeys, useAppStore.getState())
    expect(held.read().has(topic.id)).toBe(false)
    if (reappears) {
      expect(planMinimalSidebarNativeSettle(observed)).toMatchObject({
        kind: 'close',
        target: { tabId: tab.id }
      })
      useAppStore.setState({
        unifiedTabsByWorktree: { [workspaceId]: [{ ...tab, isPinned: true }] }
      })
    }
    expect(planMinimalSidebarNativeSettle(observed)).toEqual({
      kind: 'settle_only',
      reason: reappears ? 'pinned' : 'no_open_tab'
    })
    expect(await settleMinimalSidebarConversation(observed, liveCache)).toBe(true)
    expect(readMinimalSidebarPrefs().settledRows[topic.id]).toEqual(expect.any(Number))
  } finally {
    forgetMinimalSidebarSession(topic.id)
    useAppStore.setState({ unifiedTabsByWorktree: saved })
  }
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
