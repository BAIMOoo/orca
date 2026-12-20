// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { OWNER_UNMADE_HOME_ID } from '../../../../shared/bots/bot-chat-tree-homes'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { buildBotViewGroups } from './minimal-sidebar-bot-groups'
import { makeChat } from './minimal-sidebar-model.test-fixture'
import { parseMinimalSidebarPrefs } from './minimal-sidebar-prefs-codec'
import {
  MINIMAL_SIDEBAR_PREFS_KEY,
  flushMinimalSidebarPrefsPersist,
  readMinimalSidebarPrefs,
  resetMinimalSidebarPrefsForTest,
  setMinimalSidebarBotsOpen,
  setMinimalSidebarProjectsCollapsed,
  setMinimalSidebarSplitRatio,
  setMinimalSidebarView
} from './minimal-sidebar-prefs'
import { buildProjectTreeView } from './minimal-sidebar-project-tree'
import { resolveMinimalSidebarCopyIds } from './minimal-sidebar-tab-reference'
import type {
  MinimalSidebarAttributedItem,
  MinimalSidebarBotSummary,
  MinimalSidebarRow,
  MinimalSidebarStatus
} from './minimal-sidebar-types'
import { buildMinimalSidebarWorkingView } from './minimal-sidebar-working-view'

const bot: Bot = {
  id: 'builder',
  name: 'Builder',
  hostId: 'local',
  folder: 'builder',
  folderWorkspaceId: 'builder-home',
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
const botSummary: MinimalSidebarBotSummary = {
  botKey: 'local\u0000builder',
  bot,
  name: bot.name,
  hostId: 'local',
  hostLabel: 'Desktop',
  offline: false,
  sidebarIndex: 0,
  listedNeedsOwner: 0,
  fallbackStatus: 'idle',
  homeStatus: 'idle',
  fallbackUnread: false,
  active: false
}

function projectRow(
  id: string,
  status: MinimalSidebarStatus,
  hostId: ExecutionHostId = 'local'
): MinimalSidebarRow {
  return {
    id,
    kind: 'session',
    botKey: null,
    botName: null,
    hostId,
    hostLabel: 'Desktop',
    title: id,
    summary: 'release checks',
    status,
    unread: status === 'done_unread',
    lastActivityAt: 50,
    repoName: 'Orca',
    branch: 'main',
    path: '/orca',
    selected: false,
    target: {
      kind: 'session',
      isStructuredChat: true,
      sessionId: id,
      tabId: `tab-${id}`,
      paneKey: `chat:${id}`,
      worktreeId: 'orca::main',
      hostId
    }
  }
}

function topicRow(
  id: string,
  status: MinimalSidebarStatus,
  chat: Partial<BotChatTreeChat> = {}
): MinimalSidebarRow {
  return {
    ...projectRow(id, status),
    kind: 'chat',
    origin: 'side',
    botKey: botSummary.botKey,
    botName: bot.name,
    target: { kind: 'chat', bot, chat: makeChat({ chatId: id, ...chat }) }
  }
}

function projectTree(
  sessionRows: readonly MinimalSidebarRow[],
  projectedBots: ReturnType<typeof buildBotViewGroups>
) {
  return buildProjectTreeView({
    catalog: [],
    sessionRows,
    botRows: [],
    bots: [],
    boundProjectKeysByBotKey: new Map(),
    closedSessions: [],
    hostLabels: new Map(),
    localDeviceLabel: 'Desktop',
    activeDevice: 'local',
    query: '',
    now: 100,
    projectedBots
  })
}

afterEach(() => {
  window.localStorage.clear()
  resetMinimalSidebarPrefsForTest()
})

it('hides non-home idle topic when tab is false even with stale unsettledRows', () => {
  const view = buildBotViewGroups(
    [botSummary],
    [
      topicRow('closed', 'idle', { tab: false }),
      topicRow('failed', 'failed', { tab: false }),
      topicRow('read', 'done_unread', { tab: false }),
      topicRow('legacy', 'idle'),
      topicRow('reopened', 'idle', { tab: true })
    ],
    { activeDevice: 'local', query: '', settlement: { unsettledRows: { closed: 80 } } }
  )
  expect(view.groups[0]?.topicRows.map((row) => row.id)).toEqual(['legacy', 'reopened'])
  expect(view.settledTopicChats.map((row) => [row.id, row.settledState])).toEqual([
    ['closed', 'settled'],
    ['failed', 'settled'],
    ['read', 'settled']
  ])
})

it('keeps non-home topic visible when tab is false while working or needs_you', () => {
  const bots = buildBotViewGroups(
    [botSummary],
    [
      topicRow('working', 'working', { tab: false, live: 'replying' }),
      topicRow('approval', 'needs_you', { tab: false, live: 'needs-you', closed: true })
    ],
    { activeDevice: 'local', query: '', settlement: { settledRows: { working: 80 } } }
  )
  expect(bots.groups[0]?.topicRows.map((row) => row.id).sort()).toEqual(['approval', 'working'])
  const working = buildMinimalSidebarWorkingView({
    projectTree: projectTree([], bots),
    baselineBotView: bots,
    query: ''
  })
  expect(
    working.sections.map(({ status, entries }) => [status, entries.map(({ id }) => id)])
  ).toEqual([
    ['needs_you', ['approval']],
    ['working', ['working']]
  ])
})

it('resolves live reopened tabId and canonical Bot chat tabReference', () => {
  const row = topicRow('previous', 'idle', { liveSessionId: 'current' })
  const workspaceId = folderWorkspaceKey(bot.folderWorkspaceId)
  const tab = {
    worktreeId: workspaceId,
    contentType: 'agent-session',
    entityId: 'current'
  } as const
  expect(
    resolveMinimalSidebarCopyIds(row, {
      unifiedTabsByWorktree: {
        [workspaceId]: [
          { ...tab, id: 'remote-twin', executionHostId: 'runtime:paired' },
          { ...tab, id: 'agent-chat-tab-v1-reopened', executionHostId: 'local' }
        ]
      }
    })
  ).toEqual({
    tabReference: {
      unifiedTabId: 'agent-chat-tab-v1-reopened',
      kind: 'chat',
      orcaSessionId: 'current'
    },
    sessionId: 'current'
  })
  expect(resolveMinimalSidebarCopyIds(row, { unifiedTabsByWorktree: {} })).toEqual({
    tabReference: {
      unifiedTabId: 'structured-agent-session-current',
      kind: 'chat',
      orcaSessionId: 'current'
    },
    sessionId: 'current'
  })
  const home: MinimalSidebarRow = {
    ...row,
    kind: 'bot_home',
    target: { kind: 'bot_home', bot }
  }
  expect(resolveMinimalSidebarCopyIds(home, { unifiedTabsByWorktree: {} })).toEqual({
    tabReference: null,
    sessionId: null
  })
  // B2: shared Bot unmade Home placeholders (`no-home` and `no-home:<accountId>`) never fabricate copy IDs.
  const sharedOwnerUnmadeHome = topicRow(OWNER_UNMADE_HOME_ID, 'working', {
    origin: 'side',
    homeOf: 'Owner'
  })
  const sharedTeammateUnmadeHome = topicRow('no-home:acct-bob', 'working', {
    origin: 'side',
    homeOf: 'Bob'
  })
  expect(
    resolveMinimalSidebarCopyIds(sharedOwnerUnmadeHome, { unifiedTabsByWorktree: {} })
  ).toEqual({ tabReference: null, sessionId: null })
  expect(
    resolveMinimalSidebarCopyIds(sharedTeammateUnmadeHome, { unifiedTabsByWorktree: {} })
  ).toEqual({ tabReference: null, sessionId: null })
})

it('omits tabReference for closed PTY sessions without fabricating dead tabId', () => {
  const target = {
    kind: 'closed_session',
    hostId: 'local',
    workspaceId: 'orca::main',
    sessionId: 'history'
  } as const
  const row: MinimalSidebarRow = {
    ...projectRow('history', 'idle'),
    kind: 'closed_session',
    target: { ...target, isStructuredChat: false }
  }
  const state = { unifiedTabsByWorktree: {} }
  expect(resolveMinimalSidebarCopyIds(row, state)).toEqual({
    tabReference: null,
    sessionId: 'history'
  })
  expect(resolveMinimalSidebarCopyIds({ ...row, target }, state)).toEqual({
    tabReference: {
      unifiedTabId: 'structured-agent-session-history',
      kind: 'chat',
      orcaSessionId: 'history'
    },
    sessionId: 'history'
  })
})

it('copies both terminal IDs for live project and Bot run tabs', () => {
  const state = {
    unifiedTabsByWorktree: {
      'orca::main': [
        {
          id: 'unified-terminal',
          entityId: 'pty-tab',
          worktreeId: 'orca::main',
          contentType: 'terminal'
        }
      ]
    }
  } as const
  const row = projectRow('personal', 'working')
  expect(resolveMinimalSidebarCopyIds(row, state)).toEqual({
    tabReference: { unifiedTabId: 'tab-personal', kind: 'chat', orcaSessionId: 'personal' },
    sessionId: 'personal'
  })
  const terminal: MinimalSidebarRow = {
    ...row,
    sessionId: 'provider-session',
    target: {
      kind: 'session',
      worktreeId: 'orca::main',
      paneKey: 'pty-tab:550e8400-e29b-41d4-a716-446655440000',
      tabId: 'unified-terminal',
      hostId: 'local',
      sessionId: null,
      isStructuredChat: false
    }
  }
  expect(resolveMinimalSidebarCopyIds(terminal, state)).toEqual({
    tabReference: { unifiedTabId: 'unified-terminal', kind: 'terminal', terminalTabId: 'pty-tab' },
    sessionId: 'provider-session'
  })
  const runPaneKey = 'pty-tab:550e8400-e29b-41d4-a716-446655440000'
  const run = topicRow('run:sample', 'working', {
    live: 'replying',
    run: {
      automationId: 'nightly',
      runId: 'sample',
      worktreeId: 'orca::main',
      paneKey: runPaneKey
    }
  })
  expect(resolveMinimalSidebarCopyIds(run, state)).toEqual({
    tabReference: { unifiedTabId: 'unified-terminal', kind: 'terminal', terminalTabId: 'pty-tab' },
    sessionId: null
  })
  // B4: live Bot PTY automation reads real orcaSessionId (or provider fallback) from agentStatusByPaneKey.
  expect(
    resolveMinimalSidebarCopyIds(run, {
      ...state,
      agentStatusByPaneKey: new Map([
        [
          runPaneKey,
          {
            orcaSessionId: 'known-session-id',
            providerSession: { key: 'session_id', id: 'provider-fallback' }
          }
        ]
      ])
    })
  ).toEqual({
    tabReference: { unifiedTabId: 'unified-terminal', kind: 'terminal', terminalTabId: 'pty-tab' },
    sessionId: 'known-session-id'
  })
  expect(
    resolveMinimalSidebarCopyIds(run, {
      ...state,
      agentStatusByPaneKey: new Map([
        [runPaneKey, { orcaSessionId: null, providerSession: { key: 'session_id', id: 'prov-9' } }]
      ])
    })
  ).toEqual({
    tabReference: { unifiedTabId: 'unified-terminal', kind: 'terminal', terminalTabId: 'pty-tab' },
    sessionId: 'prov-9'
  })
  expect(
    resolveMinimalSidebarCopyIds(run, {
      unifiedTabsByWorktree: {},
      agentStatusByPaneKey: new Map([[runPaneKey, { orcaSessionId: 'stale-closed-session' }]])
    })
  ).toEqual({
    tabReference: null,
    sessionId: null
  })
})

function automationRunRow(
  id: string,
  status: MinimalSidebarStatus,
  paneKey: string,
  chat: Partial<BotChatTreeChat>
): MinimalSidebarRow {
  return topicRow(id, status, {
    origin: 'automation',
    closed: false,
    tab: false,
    run: { automationId: 'nightly', runId: id, worktreeId: 'orca::main', paneKey },
    ...chat
  })
}

function terminalRunState(
  entityId: string,
  paneKey: string,
  entry: { orcaSessionId?: string | null; providerSession?: { key: 'session_id'; id: string } }
) {
  return {
    unifiedTabsByWorktree: {
      'orca::main': [
        {
          id: `unified-${entityId}`,
          entityId,
          worktreeId: 'orca::main',
          contentType: 'terminal' as const
        }
      ]
    },
    agentStatusByPaneKey: new Map([[paneKey, entry]])
  }
}

it('omits pane sessionId for ended retained-terminal Bot automation run', () => {
  const paneKey = 'retained-pty:550e8400-e29b-41d4-a716-446655440002'
  const endedRow = automationRunRow('run:ended-retained', 'idle', paneKey, { live: 'idle' })
  const settledRow = buildBotViewGroups([botSummary], [endedRow], {
    activeDevice: 'local',
    query: ''
  }).settledTopicChats[0]!
  expect(settledRow.settledState).toBe('settled')
  const laterState = terminalRunState('retained-pty', paneKey, {
    orcaSessionId: null,
    providerSession: { key: 'session_id', id: 'new-session-after-clear' }
  })
  const expected = {
    tabReference: {
      unifiedTabId: 'unified-retained-pty',
      kind: 'terminal',
      terminalTabId: 'retained-pty'
    },
    sessionId: null
  }
  const closedStale = automationRunRow('run:closed-stale', 'idle', paneKey, {
    live: 'replying',
    closed: true
  })
  const settledStale: MinimalSidebarRow = {
    ...automationRunRow('run:settled-stale', 'idle', paneKey, { live: 'replying' }),
    settledState: 'settled'
  }
  for (const row of [endedRow, settledRow, closedStale, settledStale]) {
    expect(resolveMinimalSidebarCopyIds(row, laterState)).toEqual(expected)
  }
  expect(
    resolveMinimalSidebarCopyIds(
      settledRow,
      terminalRunState('retained-pty', paneKey, { orcaSessionId: 'later-orca-session' })
    )
  ).toEqual(expected)
})

it('resolves pane sessionId for live running Bot PTY automation', () => {
  const paneKey = 'live-pty:550e8400-e29b-41d4-a716-446655440003'
  const tabReference = {
    unifiedTabId: 'unified-live-pty',
    kind: 'terminal',
    terminalTabId: 'live-pty'
  }
  const replying = automationRunRow('run:live-replying', 'working', paneKey, { live: 'replying' })
  const needsYou = automationRunRow('run:live-needs-you', 'needs_you', paneKey, {
    live: 'needs-you'
  })
  expect(
    resolveMinimalSidebarCopyIds(
      replying,
      terminalRunState('live-pty', paneKey, {
        orcaSessionId: 'live-orca-session',
        providerSession: { key: 'session_id', id: 'live-provider' }
      })
    )
  ).toEqual({ tabReference, sessionId: 'live-orca-session' })
  expect(
    resolveMinimalSidebarCopyIds(
      needsYou,
      terminalRunState('live-pty', paneKey, {
        orcaSessionId: null,
        providerSession: { key: 'session_id', id: 'live-prov-2' }
      })
    )
  ).toEqual({ tabReference, sessionId: 'live-prov-2' })
})

it('resolves terminalTabId for paired-runtime SSH project PTY via worktree host alias (B6)', () => {
  const sshWorktreeId = 'repo-ssh::/srv/app'
  const sshPtyRow: MinimalSidebarRow = {
    ...projectRow('ssh-pty', 'working', 'ssh:box'),
    sessionId: 'ssh-sess-1',
    target: {
      kind: 'session',
      worktreeId: sshWorktreeId,
      paneKey: 'pty-ssh-entity:550e8400-e29b-41d4-a716-446655440001',
      tabId: 'unified-ssh-pty',
      hostId: 'ssh:box',
      sessionId: null,
      isStructuredChat: false
    }
  }
  const pairedState = {
    repos: [{ id: 'repo-ssh', connectionId: 'box', executionHostId: 'ssh:box' as const }],
    worktreesByRepo: {
      'repo-ssh': [
        {
          id: sshWorktreeId,
          repoId: 'repo-ssh',
          hostId: 'ssh:box' as const,
          runtimeOwnerEnvironmentId: 'env-box'
        }
      ]
    },
    unifiedTabsByWorktree: {
      [sshWorktreeId]: [
        {
          id: 'unified-ssh-pty',
          entityId: 'unrelated-entity',
          worktreeId: sshWorktreeId,
          contentType: 'terminal' as const,
          executionHostId: 'runtime:other' as const
        },
        {
          id: 'unified-ssh-pty',
          entityId: 'pty-ssh-entity',
          worktreeId: sshWorktreeId,
          contentType: 'terminal' as const,
          executionHostId: 'runtime:env-box' as const
        }
      ]
    }
  }
  expect(resolveMinimalSidebarCopyIds(sshPtyRow, pairedState)).toEqual({
    tabReference: {
      unifiedTabId: 'unified-ssh-pty',
      kind: 'terminal',
      terminalTabId: 'pty-ssh-entity'
    },
    sessionId: 'ssh-sess-1'
  })
  expect(
    resolveMinimalSidebarCopyIds(sshPtyRow, {
      ...pairedState,
      unifiedTabsByWorktree: {
        [sshWorktreeId]: [pairedState.unifiedTabsByWorktree[sshWorktreeId][0]]
      }
    })
  ).toEqual({
    tabReference: { unifiedTabId: 'unified-ssh-pty', kind: 'terminal' },
    sessionId: 'ssh-sess-1'
  })
})

it('validates split ratios and resets either split view independently across reloads', () => {
  const parsed = parseMinimalSidebarPrefs(
    '{"view":"working","splitRatio":{"bots":1e400,"status":-2,"working":0.5}}'
  )
  expect(parsed.view).toBe('working')
  expect(parsed.splitRatio).toEqual({ status: 0.15 })
  expect(
    parseMinimalSidebarPrefs('{"view":"unexpected","splitRatio":{"bots":"0.5"}}')
  ).toMatchObject({
    view: 'status'
  })
  expect(parseMinimalSidebarPrefs('{"splitRatio":{"bots":"0.5"}}').splitRatio).toBeUndefined()

  setMinimalSidebarView('working')
  setMinimalSidebarSplitRatio('bots', 0.62)
  setMinimalSidebarSplitRatio('status', 10)
  setMinimalSidebarSplitRatio('bots', Number.NaN)
  flushMinimalSidebarPrefsPersist()
  resetMinimalSidebarPrefsForTest()
  expect(readMinimalSidebarPrefs().view).toBe('working')
  expect(readMinimalSidebarPrefs().splitRatio).toEqual({ bots: 0.62, status: 0.85 })
  setMinimalSidebarSplitRatio('status', null)
  flushMinimalSidebarPrefsPersist()
  resetMinimalSidebarPrefsForTest()
  expect(readMinimalSidebarPrefs().splitRatio).toEqual({ bots: 0.62 })
  setMinimalSidebarSplitRatio('bots', null)
  flushMinimalSidebarPrefsPersist()
  resetMinimalSidebarPrefsForTest()
  expect(readMinimalSidebarPrefs().splitRatio).toBeUndefined()
})

it('keeps other devices’ stored folds and manualOrder byte-equivalent during scoped batch changes', () => {
  const localProject = 'repo:local\u0000app'
  const remoteProject = 'repo:runtime:paired\u0000app'
  const remoteBot = 'runtime:paired\u0000builder'
  const manualOrder = {
    projects: [remoteProject, localProject],
    sessionsByProject: { [remoteProject]: ['remote-tab', 'pinned-tab'] },
    unboundBotSessions: [],
    bots: [remoteBot, botSummary.botKey],
    topicsByBot: { [remoteBot]: ['remote-chat'] },
    personalSessionsInBots: []
  }
  const seed = JSON.stringify({
    version: 3,
    activeDevice: 'local',
    folds: {
      archive: true,
      settledBotChats: true,
      inactiveBots: true,
      personalProjectSessions: true,
      unboundBotSessions: false,
      collapsedProjectKeys: { [remoteProject]: false },
      openBotKeys: { [remoteBot]: true },
      hasExplicitBotFolds: false
    },
    manualOrder
  })
  window.localStorage.setItem(MINIMAL_SIDEBAR_PREFS_KEY, seed)
  setMinimalSidebarProjectsCollapsed([localProject, 'folder:local\u0000misc'], true)
  setMinimalSidebarBotsOpen([botSummary.botKey, 'local\u0000second'], false)
  flushMinimalSidebarPrefsPersist()

  const raw = window.localStorage.getItem(MINIMAL_SIDEBAR_PREFS_KEY)
  expect(raw).toContain(`"manualOrder":${JSON.stringify(manualOrder)}`)
  resetMinimalSidebarPrefsForTest()
  expect(readMinimalSidebarPrefs().folds).toEqual({
    archive: true,
    settledBotChats: true,
    inactiveBots: true,
    personalProjectSessions: true,
    unboundBotSessions: false,
    collapsedProjectKeys: {
      [remoteProject]: false,
      [localProject]: true,
      'folder:local\u0000misc': true
    },
    openBotKeys: {
      [remoteBot]: true,
      [botSummary.botKey]: false,
      'local\u0000second': false
    },
    hasExplicitBotFolds: true
  })
})

it('builds Option B flat status sections excluding done and idle while preserving pre-search totalCount', () => {
  const bots = buildBotViewGroups(
    [botSummary],
    [topicRow('approval', 'needs_you'), topicRow('release topic', 'working')],
    { activeDevice: 'local', query: '' }
  )
  const tree = projectTree(
    [
      projectRow('broken build', 'failed'),
      projectRow('unread', 'done_unread'),
      { ...projectRow('seen', 'done_unread'), unread: false },
      projectRow('idle', 'idle'),
      projectRow('remote', 'needs_you', 'runtime:paired'),
      projectRow('z worker', 'working'),
      { ...projectRow('new compile', 'working'), lastActivityAt: 100 }
    ],
    bots
  )
  const input = { projectTree: tree, baselineBotView: bots }
  const all = buildMinimalSidebarWorkingView({ ...input, query: '' })
  expect(all).toMatchObject({ totalCount: 5, matchedCount: 5, badgeStatus: 'needs_you' })
  expect(all.sections.map(({ status, entries }) => [status, entries.map(({ id }) => id)])).toEqual([
    ['needs_you', ['approval']],
    ['failed', ['broken build']],
    ['working', ['new compile', 'release topic', 'z worker']]
  ])
  const search = buildMinimalSidebarWorkingView({ ...input, query: 'builder checks' })
  expect(search).toMatchObject({ totalCount: 5, matchedCount: 2, badgeStatus: 'needs_you' })
  expect(search.sections.flatMap(({ entries }) => entries.map(({ id }) => id))).toEqual([
    'approval',
    'release topic'
  ])
})

it('does not fabricate duplicate working fallback row when masked by needs_you', () => {
  const bots = buildBotViewGroups(
    [
      {
        ...botSummary,
        fallbackStatus: 'needs_you',
        fallbackWorkerCounts: { needsYou: 1, failed: 0, working: 3 }
      }
    ],
    [topicRow('asking', 'needs_you', { live: 'needs-you' })],
    { activeDevice: 'local', query: '' }
  )
  const view = buildMinimalSidebarWorkingView({
    projectTree: projectTree([], bots),
    baselineBotView: bots,
    query: 'no match'
  })
  expect(view).toEqual({ totalCount: 1, matchedCount: 0, badgeStatus: 'needs_you', sections: [] })
})

it('omits failed background fallback when credits cover all failed workers', () => {
  const worker = { worktreeId: 'worker', worktreeIdentity: 'local|worker', lastActivityAt: 50 }
  const bots = [
    {
      ...botSummary,
      fallbackStatus: 'failed' as const,
      fallbackWorkerCounts: { needsYou: 0, failed: 1, working: 0 },
      fallbackFailedWorkers: [worker]
    }
  ]
  const approval = topicRow('approval', 'needs_you')
  const project = (rows: readonly MinimalSidebarRow[]) => {
    const baselineBotView = buildBotViewGroups(bots, rows, { activeDevice: 'local', query: '' })
    return buildMinimalSidebarWorkingView({
      projectTree: projectTree([], baselineBotView),
      baselineBotView,
      query: ''
    })
  }
  expect(project([approval]).sections[1]).toMatchObject({
    status: 'failed',
    entries: [
      { kind: 'background', source: { kind: 'failed_worker', worker: { worktreeId: 'worker' } } }
    ]
  })
  const failedTopic = topicRow('settled', 'failed', {
    tab: false,
    running: [
      { key: 'worker:1', state: 'failed', title: 'Worker', worktreeId: 'worker', startedAt: 20 }
    ],
    runningTotal: 1
  })
  expect(project([approval, failedTopic])).toMatchObject({
    totalCount: 1,
    badgeStatus: 'needs_you'
  })
})

it('retains unsettled failed background worker when shared generic failure credit only covers one worker', () => {
  const settled = topicRow('settled', 'failed', { tab: false, turnVerdict: 'failure' })
  const project = (failed: number, otherRows: readonly MinimalSidebarRow[] = []) => {
    const summary: MinimalSidebarBotSummary = {
      ...botSummary,
      fallbackStatus: 'failed',
      fallbackWorkerCounts: { needsYou: 0, failed, working: 0 },
      fallbackFailedWorkers: [
        { worktreeId: 'first', worktreeIdentity: 'local|first', lastActivityAt: 30 },
        { worktreeId: 'second', worktreeIdentity: 'local|second', lastActivityAt: 40 }
      ]
    }
    const baselineBotView = buildBotViewGroups([summary], [settled, ...otherRows], {
      activeDevice: 'local',
      query: ''
    })
    return buildMinimalSidebarWorkingView({
      projectTree: projectTree([], baselineBotView),
      baselineBotView,
      query: ''
    })
  }
  const remaining = project(2)
  expect(remaining).toMatchObject({ totalCount: 1, badgeStatus: 'failed' })
  expect(remaining.sections[0]?.entries[0]).toMatchObject({
    kind: 'background',
    source: { kind: 'failed_worker', worker: { worktreeId: 'second' } }
  })
  const covered = topicRow('run', 'idle', {
    run: { automationId: 'a1', runId: 'r1', worktreeId: 'second' }
  })
  const extra = project(3, [covered])
  expect(extra).toMatchObject({ totalCount: 1, badgeStatus: 'failed' })
  expect(extra.sections[0]?.entries[0]).toMatchObject({ source: { kind: 'bot_status' } })
  expect(project(3, [{ ...covered, status: 'needs_you' }])).toMatchObject({
    totalCount: 1,
    badgeStatus: 'needs_you'
  })
})

it('adds one background entry for independent items before search', () => {
  const item: MinimalSidebarAttributedItem = {
    uid: 'review',
    number: 27,
    title: 'Release review',
    itemStatus: 'needs_you',
    status: 'needs_you',
    question: 'Approve rollout?',
    summary: 'Requires approval',
    unread: true,
    lastActivityAt: 75,
    item: {
      uid: 'review',
      number: 27,
      owner: { botId: bot.id, name: bot.name },
      title: 'Release review',
      description: null,
      doneMeans: null,
      status: 'needs_you',
      chat: { id: 'unloaded', kind: 'chat', title: null },
      madeBy: null,
      question: { eventId: 'e2', text: 'Approve rollout?' },
      closeNote: null,
      wait: null,
      links: [],
      version: 1,
      lastEventId: 'e2',
      othersLastEventId: 'e2',
      snoozedUntil: null,
      lastActivityAt: 75,
      createdAt: 70,
      updatedAt: 75,
      closedAt: null
    }
  }
  const older: MinimalSidebarAttributedItem = {
    ...item,
    uid: 'older',
    number: 26,
    lastActivityAt: 71,
    item: { ...item.item, uid: 'older', number: 26, lastActivityAt: 71 }
  }
  const bots = buildBotViewGroups([botSummary], [topicRow('separate approval', 'needs_you')], {
    activeDevice: 'local',
    query: '',
    unassignedItemsByBotKey: new Map([[botSummary.botKey, [older, item]]])
  })
  expect(
    buildMinimalSidebarWorkingView({
      projectTree: projectTree([], bots),
      baselineBotView: bots,
      query: 'desktop #27 rollout'
    })
  ).toMatchObject({
    totalCount: 2,
    matchedCount: 1,
    badgeStatus: 'needs_you',
    sections: [
      {
        status: 'needs_you',
        entries: [
          {
            kind: 'background',
            status: 'needs_you',
            lastActivityAt: 75,
            source: { kind: 'unassigned_item', item: { uid: 'review' } }
          }
        ]
      }
    ]
  })
})
