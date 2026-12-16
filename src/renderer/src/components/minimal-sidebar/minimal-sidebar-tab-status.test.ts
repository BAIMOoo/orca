// @vitest-environment happy-dom
import React from 'react'
import { DndContext } from '@dnd-kit/core'
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import SortableTab from '@/components/tab-bar/terminal-tabs/SortableTab'
import { botRefKey } from '@/lib/bot-hosts'
import { useAppStore } from '@/store/index'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import type { BotChatTreeChat, BotChatTreeWorker } from '../../../../shared/bots/bot-chat-tree'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import { buildBotViewGroups } from './minimal-sidebar-bot-groups'
import { buildProjectTreeView } from './minimal-sidebar-project-tree'
import {
  observeMinimalSidebarRows,
  updateMinimalSidebarReadState
} from './minimal-sidebar-read-ledger'
import { assembleBotConversationRows } from './minimal-sidebar-rows'
import {
  buildMinimalTabStatusIndex,
  lookupMinimalTabStatus,
  type MinimalSidebarTabStatusIndex,
  type MinimalTabStatusTab,
  type MinimalTabStatusTabType
} from './minimal-sidebar-tab-status'
import type {
  MinimalSidebarBotSummary,
  MinimalSidebarRow,
  MinimalSidebarStatus
} from './minimal-sidebar-types'
import {
  MinimalTabStatusContext,
  type MinimalTabStatusSource
} from './use-minimal-sidebar-tab-status'

const FIXED_NOW = 1_700_000_100_000
const ROW_LABELS = {
  localDevice: 'Local',
  homeChat: 'Home Chat',
  untitledChat: 'New chat',
  botHomeSummary: 'Bot home conversation'
} as const
const EMPTY_ACTIVE = {
  activeWorktreeId: null,
  activeWorkspaceExecutionHostId: null,
  selectedTabId: null,
  activeSessionId: null,
  activeSessionWorkspaceId: null,
  activeSessionHostId: null
} as const

type TypedTab = MinimalTabStatusTab & { contentType: MinimalTabStatusTabType }

const makeTab = (
  contentType: MinimalTabStatusTabType,
  id: string,
  entityId: string,
  worktreeId: string,
  executionHostId: ExecutionHostId | null = 'local'
): TypedTab => ({
  id,
  entityId,
  worktreeId,
  contentType,
  ...(executionHostId ? { executionHostId } : {})
})

const chatTab = (
  id: string,
  entityId: string,
  worktreeId: string,
  host: ExecutionHostId | null = 'local'
): TypedTab => makeTab('agent-session', id, entityId, worktreeId, host)

const termTab = (
  id: string,
  entityId: string,
  worktreeId: string,
  host: ExecutionHostId | null = 'local'
): TypedTab => makeTab('terminal', id, entityId, worktreeId, host)

const statusOf = (index: MinimalSidebarTabStatusIndex, tab: TypedTab) =>
  lookupMinimalTabStatus(index, tab.worktreeId, tab.contentType, tab.id, tab.entityId)

function makeBotSummary(bot: ReturnType<typeof makeTestBot>): MinimalSidebarBotSummary {
  return {
    botKey: botRefKey(bot),
    bot,
    name: bot.name,
    hostId: bot.hostId,
    hostLabel: bot.hostId === 'local' ? 'Local' : bot.hostId,
    offline: false,
    sidebarIndex: 0,
    listedNeedsOwner: 0,
    fallbackStatus: 'idle',
    homeStatus: 'idle',
    fallbackUnread: false,
    active: true
  }
}

function makeChat(overrides: Partial<BotChatTreeChat> & { chatId: string }): BotChatTreeChat {
  return {
    title: overrides.chatId,
    origin: 'side',
    live: 'idle',
    lastActiveAt: FIXED_NOW - 1_000,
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

const makeWorker = (
  overrides: Partial<BotChatTreeWorker> & { key: string }
): BotChatTreeWorker => ({
  title: overrides.key,
  state: 'running',
  startedAt: FIXED_NOW - 2_000,
  ...overrides
})

function makeSessionRow(overrides: {
  id: string
  worktreeId: string
  hostId: ExecutionHostId
  tabId: string
  paneKey: string
  sessionId: string | null
  isStructuredChat: boolean
  status: MinimalSidebarStatus
  unread?: boolean
  settledState?: MinimalSidebarRow['settledState']
  activityEventAt?: number
  completionEvidence?: MinimalSidebarRow['completionEvidence']
}): MinimalSidebarRow {
  return {
    id: overrides.id,
    settlementKey: overrides.id,
    kind: 'session',
    botKey: null,
    botId: null,
    botName: null,
    hostId: overrides.hostId,
    hostLabel: 'Local',
    title: overrides.id,
    summary: '',
    status: overrides.status,
    ...(overrides.settledState ? { settledState: overrides.settledState } : {}),
    ...(overrides.activityEventAt !== undefined
      ? { activityEventAt: overrides.activityEventAt }
      : {}),
    ...(overrides.completionEvidence ? { completionEvidence: overrides.completionEvidence } : {}),
    unread: overrides.unread ?? overrides.status === 'done_unread',
    lastActivityAt: FIXED_NOW - 500,
    repoName: 'Repo',
    branch: 'main',
    path: '/work/repo',
    selected: false,
    target: {
      kind: 'session',
      worktreeId: overrides.worktreeId,
      hostId: overrides.hostId,
      tabId: overrides.tabId,
      paneKey: overrides.paneKey,
      sessionId: overrides.sessionId,
      isStructuredChat: overrides.isStructuredChat
    }
  }
}

const chatRow = (
  tab: TypedTab,
  hostId: ExecutionHostId,
  status: MinimalSidebarStatus,
  extra?: Partial<
    Pick<MinimalSidebarRow, 'unread' | 'settledState' | 'activityEventAt' | 'completionEvidence'>
  >
): MinimalSidebarRow =>
  makeSessionRow({
    id: `session:${hostId}\u0000${tab.entityId}`,
    worktreeId: tab.worktreeId,
    hostId,
    tabId: tab.id,
    paneKey: chatPaneKey(tab.entityId),
    sessionId: tab.entityId,
    isStructuredChat: true,
    status,
    ...extra
  })

function projectAndIndex(args: {
  sessionRows?: readonly MinimalSidebarRow[]
  botRows?: readonly MinimalSidebarRow[]
  bots?: readonly MinimalSidebarBotSummary[]
  unifiedTabsByWorktree: Readonly<Record<string, readonly MinimalTabStatusTab[]>>
  settlement?: Parameters<typeof buildProjectTreeView>[0]['settlement']
}) {
  const bots = args.bots ?? []
  const botRows = args.botRows ?? []
  const projectedBots =
    bots.length > 0
      ? buildBotViewGroups(bots, botRows, { activeDevice: 'all', query: '', now: FIXED_NOW })
      : undefined
  const tree = buildProjectTreeView({
    catalog: [],
    sessionRows: args.sessionRows ?? [],
    botRows,
    bots,
    boundProjectKeysByBotKey: new Map(),
    closedSessions: [],
    hostLabels: new Map([['local', 'Local']]),
    localDeviceLabel: 'Local',
    activeDevice: 'all',
    query: '',
    now: FIXED_NOW,
    settlement: args.settlement,
    projectedBots
  })
  return {
    tree,
    index: buildMinimalTabStatusIndex({
      activeRows: tree.allScopedActiveRows,
      settledRows: tree.settledRows,
      unifiedTabsByWorktree: args.unifiedTabsByWorktree,
      ownerState: {}
    })
  }
}

function renderTab(
  index: MinimalSidebarTabStatusIndex | null,
  opts: {
    worktreeId: string
    unifiedTabId: string
    visibleTabId: string
    tabType: 'agent-session' | 'terminal' | 'room'
    sessionId?: string
    title: string
    isActive: boolean
    unread?: boolean
    identityDetail?: string
  }
) {
  const noop = (): void => {}
  const source: MinimalTabStatusSource = { getSnapshot: () => index, subscribe: () => () => {} }
  return render(
    React.createElement(
      MinimalTabStatusContext.Provider,
      { value: source },
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(
          DndContext,
          null,
          React.createElement(SortableTab, {
            tab: {
              id: opts.visibleTabId,
              worktreeId: opts.worktreeId,
              title: opts.title,
              customTitle: null,
              color: null
            },
            agent: opts.tabType === 'room' ? null : 'codex',
            unifiedTabId: opts.unifiedTabId,
            groupId: 'group-1',
            tabCount: 2,
            hasTabsToRight: true,
            hasTabsToLeft: false,
            isActive: opts.isActive,
            isPinned: false,
            isExpanded: false,
            onActivate: noop,
            onClose: noop,
            onCloseOthers: noop,
            onCloseToRight: noop,
            onCloseToLeft: noop,
            onSetCustomTitle: noop,
            onSetTabColor: noop,
            onTogglePin: noop,
            onToggleExpand: noop,
            dragData: {
              kind: 'tab',
              worktreeId: opts.worktreeId,
              groupId: 'group-1',
              unifiedTabId: opts.unifiedTabId,
              visibleTabId: opts.visibleTabId,
              tabType: opts.tabType,
              label: opts.title
            },
            nativeChat:
              opts.tabType === 'agent-session' && opts.sessionId
                ? { sessionId: opts.sessionId, agent: 'codex' }
                : undefined,
            identityDetail: opts.identityDetail,
            unread: opts.unread ?? false
          })
        )
      )
    )
  )
}

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('minimal-sidebar tab bar 6-state unification', () => {
  it('active_bot_topic_with_running_worker', () => {
    const bot = makeTestBot({
      id: 'cto-bot',
      name: 'CTO Bot',
      folderWorkspaceId: 'fw-cto',
      chatSessionId: 'home-cto'
    })
    const botKey = botRefKey(bot)
    const botWs = folderWorkspaceKey(bot.folderWorkspaceId)
    const summary = makeBotSummary(bot)
    const homeTab = chatTab('tab-home-1', 'home-cto', botWs)
    const topicTab = chatTab('tab-topic-1', 'topic-1', botWs)

    const projectChat = (chat: BotChatTreeChat, rootEntry?: AgentStatusEntry) => {
      const botRows = assembleBotConversationRows({
        bots: [summary],
        homeByBotKey: new Map(),
        itemsByBotKey: new Map(),
        liveItemBotKeys: new Set(),
        botSeenCursorByBotKey: new Map(),
        botItemActivityMarks: {},
        chatsByBotKey: new Map([
          [botKey, [makeChat({ chatId: 'home-cto', origin: 'home', title: 'Home' }), chat]]
        ]),
        liveChatBotKeys: new Set([botKey]),
        agentEntriesByBotKey: rootEntry
          ? new Map([[botKey, new Map([[chatPaneKey('topic-1'), rootEntry]])]])
          : undefined,
        active: EMPTY_ACTIVE,
        labels: ROW_LABELS,
        now: FIXED_NOW
      })
      return projectAndIndex({
        bots: [summary],
        botRows,
        unifiedTabsByWorktree: { [botWs]: [homeTab, topicTab] }
      }).index
    }

    const doneRoot: AgentStatusEntry = {
      state: 'done',
      agentType: 'codex',
      prompt: 'Topic A prompt',
      paneKey: chatPaneKey('topic-1'),
      stateHistory: [],
      updatedAt: FIXED_NOW - 2_000,
      stateStartedAt: FIXED_NOW - 2_000,
      mainAgent: { state: 'done', stateStartedAt: FIXED_NOW - 2_000, outcome: 'success' }
    }
    const workingIndex = projectChat(
      makeChat({
        chatId: 'topic-1',
        title: 'Topic A',
        running: [makeWorker({ key: 'w-1', state: 'running' })],
        runningTotal: 1
      }),
      doneRoot
    )
    expect(statusOf(workingIndex, topicTab)).toBe('working')
    expect(statusOf(workingIndex, homeTab)).toBe('idle')

    const view = renderTab(workingIndex, {
      worktreeId: botWs,
      unifiedTabId: topicTab.id,
      visibleTabId: topicTab.id,
      tabType: 'agent-session',
      sessionId: topicTab.entityId,
      title: 'Topic A',
      isActive: true,
      unread: true,
      identityDetail: 'Side chat: a separate topic with this bot.'
    })
    const tabEl = view.getByTestId('sortable-tab')
    expect(tabEl.getAttribute('data-active')).toBe('true')
    expect(tabEl.getAttribute('data-minimal-tab-status')).toBe('working')
    expect(
      tabEl.querySelector('.orca-ms-status-scope.orca-ms-tab-status-slot .orca-ms-dot.is-working')
    ).toBeTruthy()
    expect(view.queryByTestId('tab-activity-bell')).toBeNull()
    expect(view.queryByTestId('tab-agent-activity-indicator')).toBeNull()
    expect(tabEl.querySelector('[data-agent-spinner]')).toBeNull()
    expect(tabEl.getAttribute('aria-label')).toBe(
      'Topic A, Side chat: a separate topic with this bot., Working'
    )

    // Strict priority: needs_you > failed > working; manual Stop ends idle (never failed red).
    const failedIndex = projectChat(
      makeChat({
        chatId: 'topic-1',
        running: [
          makeWorker({ key: 'w-1', state: 'running' }),
          makeWorker({ key: 'w-2', state: 'failed' })
        ],
        runningTotal: 2
      }),
      doneRoot
    )
    expect(statusOf(failedIndex, topicTab)).toBe('failed')

    const needsYouIndex = projectChat(
      makeChat({
        chatId: 'topic-1',
        running: [
          makeWorker({ key: 'w-1', state: 'running' }),
          makeWorker({ key: 'w-2', state: 'failed' }),
          makeWorker({ key: 'w-3', state: 'needs-you' })
        ],
        runningTotal: 3
      }),
      doneRoot
    )
    expect(statusOf(needsYouIndex, topicTab)).toBe('needs_you')

    const stoppedIndex = projectChat(
      makeChat({ chatId: 'topic-1', turnVerdict: 'cancellation', turnVerdictAt: FIXED_NOW - 500 }),
      {
        ...doneRoot,
        updatedAt: FIXED_NOW - 500,
        stateStartedAt: FIXED_NOW - 500,
        mainAgent: { state: 'done', stateStartedAt: FIXED_NOW - 500, outcome: 'cancellation' }
      }
    )
    expect(statusOf(stoppedIndex, topicTab)).toBe('idle')
  })

  it('active_tab_preserves_done_unread_until_explicit_read', () => {
    const ws = folderWorkspaceKey('fw-alpha')
    const tab = chatTab('tab-alpha', 'sess-alpha', ws)
    const completionAt = FIXED_NOW - 2_000
    const initialRow = chatRow(tab, 'local', 'done_unread', {
      unread: true,
      activityEventAt: completionAt,
      completionEvidence: [
        { source: 'turn', at: completionAt, startedAt: completionAt - 500, unread: true }
      ]
    })

    let ledger = observeMinimalSidebarRows({}, [initialRow])
    const autoAckedRow: MinimalSidebarRow = { ...initialRow, status: 'idle', unread: false }
    ledger = observeMinimalSidebarRows(ledger, [autoAckedRow])
    const project = (
      row: MinimalSidebarRow,
      settlement: Parameters<typeof buildProjectTreeView>[0]['settlement']
    ) => projectAndIndex({ sessionRows: [row], unifiedTabsByWorktree: { [ws]: [tab] }, settlement })

    const renderAlpha = (index: MinimalSidebarTabStatusIndex, unread = false) =>
      renderTab(index, {
        worktreeId: ws,
        unifiedTabId: tab.id,
        visibleTabId: tab.id,
        tabType: 'agent-session',
        sessionId: tab.entityId,
        title: 'Alpha chat',
        isActive: true,
        unread
      })

    const afterAck = project(autoAckedRow, { readLedger: ledger })
    expect(statusOf(afterAck.index, tab)).toBe('done_unread')
    const greenView = renderAlpha(afterAck.index, true)
    expect(greenView.getByTestId('sortable-tab').getAttribute('data-minimal-tab-status')).toBe(
      'done_unread'
    )
    expect(
      greenView.getByTestId('sortable-tab').querySelector('.orca-ms-dot.is-done-unread')
    ).toBeTruthy()
    expect(greenView.queryByTestId('tab-activity-bell')).toBeNull()
    cleanup()

    const afterReadLedger = updateMinimalSidebarReadState(
      ledger,
      afterAck.tree.allScopedActiveRows[0]!,
      false
    )
    const afterRead = project(autoAckedRow, { readLedger: afterReadLedger })
    expect(statusOf(afterRead.index, tab)).toBe('idle')
    const idleView = renderAlpha(afterRead.index)
    expect(idleView.getByTestId('sortable-tab').getAttribute('data-minimal-tab-status')).toBe(
      'idle'
    )
    expect(idleView.getByTestId('sortable-tab').querySelector('.orca-ms-dot.is-idle')).toBeTruthy()
    cleanup()

    const afterUnreadLedger = updateMinimalSidebarReadState(
      afterReadLedger,
      afterRead.tree.allScopedActiveRows[0]!,
      true
    )
    expect(statusOf(project(autoAckedRow, { readLedger: afterUnreadLedger }).index, tab)).toBe(
      'done_unread'
    )

    const settledSettlement = {
      readLedger: afterReadLedger,
      settledRows: { [initialRow.id]: FIXED_NOW - 1_000 },
      settledRowBaselines: {
        [initialRow.id]: {
          activityEventAt: completionAt,
          versions: afterReadLedger[initialRow.id]?.versions
        }
      }
    }
    const settled = project(autoAckedRow, settledSettlement)
    expect(statusOf(settled.index, tab)).toBe('settled')
    const settledView = renderAlpha(settled.index)
    expect(settledView.getByTestId('sortable-tab').getAttribute('data-minimal-tab-status')).toBe(
      'settled'
    )
    expect(
      settledView
        .getByTestId('sortable-tab')
        .querySelector('.orca-ms-dot.is-settled svg.orca-ms-settled-check')
    ).toBeTruthy()
    cleanup()

    const newerRow: MinimalSidebarRow = {
      ...initialRow,
      status: 'done_unread',
      unread: true,
      activityEventAt: FIXED_NOW,
      completionEvidence: [
        { source: 'turn', at: FIXED_NOW, startedAt: FIXED_NOW - 200, unread: true }
      ]
    }
    const newerLedger = observeMinimalSidebarRows(afterReadLedger, [newerRow])
    expect(
      statusOf(project(newerRow, { ...settledSettlement, readLedger: newerLedger }).index, tab)
    ).toBe('done_unread')
  })

  it('isolates_cross_host_and_post_clear_sessions', () => {
    const sharedWs = 'repo-shared::/work/app'
    const sshWs = 'repo-ssh::/srv/api'
    const workerWs = 'repo-worker::/work/worker-1'
    const bot = makeTestBot({
      id: 'bot-clear',
      name: 'Clear Bot',
      folderWorkspaceId: 'fw-clear',
      chatSessionId: 'home-live'
    })
    const botWs = folderWorkspaceKey(bot.folderWorkspaceId)
    const botSummary = makeBotSummary(bot)
    const botRows = assembleBotConversationRows({
      bots: [botSummary],
      homeByBotKey: new Map(),
      itemsByBotKey: new Map(),
      liveItemBotKeys: new Set(),
      botSeenCursorByBotKey: new Map(),
      botItemActivityMarks: {},
      chatsByBotKey: new Map([
        [
          botSummary.botKey,
          [
            makeChat({ chatId: 'home-live', origin: 'home', title: 'Home' }),
            makeChat({
              chatId: 'topic-old',
              liveSessionId: 'topic-new',
              title: 'After Clear',
              live: 'replying'
            }),
            makeChat({
              chatId: 'no-home:alice',
              origin: 'home',
              homeOf: 'Alice',
              live: 'needs-you'
            }),
            makeChat({ chatId: 'home-live', origin: 'home', closed: true, live: 'needs-you' })
          ]
        ]
      ]),
      liveChatBotKeys: new Set([botSummary.botKey]),
      active: EMPTY_ACTIVE,
      labels: ROW_LABELS,
      now: FIXED_NOW
    })
    const stalePreClearSettled: MinimalSidebarRow = {
      ...botRows[1]!,
      id: 'chat:stale:topic-old',
      status: 'idle',
      settledState: 'settled',
      target: { kind: 'chat', bot, chat: makeChat({ chatId: 'topic-old', closed: true }) }
    }

    const localTab = chatTab('tab-local', 'same-sess', sharedWs, 'local')
    const remoteTab = chatTab('tab-remote', 'same-sess', sharedWs, 'runtime:peer-a')
    const hostlessTab = chatTab('tab-hostless', 'same-sess', sharedWs, null)
    const collidingLocal = chatTab('tab-colliding', 'colliding', sharedWs, 'local')
    const collidingRemote = chatTab('tab-colliding', 'colliding', sharedWs, 'runtime:peer-a')
    const pairedSshTab = chatTab('tab-ssh', 'sess-ssh', sshWs, 'runtime:hub-1')
    const botHomeTab = chatTab('tab-bot-home', 'home-live', botWs, 'local')
    const clearedOldTab = chatTab('tab-topic-old', 'topic-old', botWs, 'local')
    const clearedNewTab = chatTab('tab-topic-new', 'topic-new', botWs, 'local')
    const remoteBotTab = chatTab('tab-topic-remote', 'topic-new', botWs, 'runtime:peer-a')
    const workerTab = chatTab('tab-worker', 'worker-sess-1', workerWs, 'local')

    const index = buildMinimalTabStatusIndex({
      activeRows: [
        chatRow(localTab, 'local', 'working'),
        chatRow(collidingLocal, 'local', 'failed'),
        chatRow(pairedSshTab, 'ssh:prod', 'needs_you'),
        ...botRows
      ],
      settledRows: [stalePreClearSettled],
      unifiedTabsByWorktree: {
        [sharedWs]: [localTab, remoteTab, hostlessTab, collidingLocal, collidingRemote],
        [sshWs]: [pairedSshTab],
        [botWs]: [botHomeTab, clearedOldTab, clearedNewTab, remoteBotTab],
        [workerWs]: [workerTab]
      },
      ownerState: {
        repos: [{ id: 'repo-ssh', connectionId: 'prod', executionHostId: 'runtime:hub-1' }],
        worktreesByRepo: {
          'repo-ssh': [
            {
              id: sshWs,
              repoId: 'repo-ssh',
              hostId: 'ssh:prod',
              runtimeOwnerEnvironmentId: 'hub-1'
            }
          ]
        }
      }
    })

    expect(statusOf(index, localTab)).toBe('working')
    expect(statusOf(index, remoteTab)).toBeNull()
    expect(statusOf(index, hostlessTab)).toBeNull()
    expect(statusOf(index, collidingLocal)).toBeNull()
    expect(statusOf(index, pairedSshTab)).toBe('needs_you')
    expect(statusOf(index, clearedNewTab)).toBe('working')
    expect(statusOf(index, remoteBotTab)).toBeNull()
    expect(statusOf(index, clearedOldTab)).toBe('settled')
    expect(statusOf(index, botHomeTab)).toBe('idle')
    expect(statusOf(index, workerTab)).toBeNull()
  })

  it('multipane_order_independent_rollup_and_room_exclusion', () => {
    const ws = 'repo-cli::/work/cli'
    const roomWs = folderWorkspaceKey('fw-room')
    const roomTab: Tab = {
      id: 'u-room-1',
      entityId: 'room-1',
      worktreeId: roomWs,
      groupId: 'group-1',
      contentType: 'room',
      label: 'Design Room',
      customLabel: null,
      color: null,
      sortOrder: 0,
      createdAt: FIXED_NOW - 10_000,
      executionHostId: 'local'
    }
    const multiTab = termTab('u-term-1', 'term-1', ws)
    const allSettledTab = termTab('u-term-settled', 'term-settled', ws)
    const shellTab = termTab('u-term-shell', 'term-shell', ws)
    const autoTab = termTab('u-term-auto', 'term-auto', ws)
    const reopenedTab = chatTab('u-chat-reopened', 'sess-reopened', ws)
    const unmatchedTab = chatTab('u-chat-unmatched', 'unmatched-open', ws)

    const pane = (
      id: string,
      tabId: string,
      leaf: string,
      status: MinimalSidebarStatus,
      settled?: true
    ) =>
      makeSessionRow({
        id,
        worktreeId: ws,
        hostId: 'local',
        tabId,
        paneKey: `${tabId}:${leaf}`,
        sessionId: null,
        isStructuredChat: false,
        status,
        ...(settled ? { settledState: 'settled' as const } : {})
      })

    const paneIdle = pane('p-idle', 'u-term-1', '00000000-0000-4000-8000-000000000001', 'idle')
    const paneSettled = pane(
      'p-settled',
      'u-term-1',
      '00000000-0000-4000-8000-000000000002',
      'idle',
      true
    )
    const paneWorking = pane(
      'p-work',
      'u-term-1',
      '00000000-0000-4000-8000-000000000003',
      'working'
    )
    const paneNeedsYou = pane(
      'p-need',
      'u-term-1',
      '00000000-0000-4000-8000-000000000004',
      'needs_you'
    )
    const settledA = pane(
      's-a',
      'u-term-settled',
      '00000000-0000-4000-8000-000000000011',
      'idle',
      true
    )
    const settledB = pane(
      's-b',
      'u-term-settled',
      '00000000-0000-4000-8000-000000000012',
      'idle',
      true
    )
    const reopenedSettled = chatRow(reopenedTab, 'local', 'idle', { settledState: 'settled' })
    const historicalClosed: MinimalSidebarRow = {
      ...reopenedSettled,
      id: 'closed:local\u0000unmatched-open',
      kind: 'closed_session',
      target: {
        kind: 'closed_session',
        sessionId: 'unmatched-open',
        workspaceId: ws,
        hostId: 'local',
        isStructuredChat: true
      }
    }
    const autoBot = makeTestBot({
      id: 'bot-auto',
      name: 'Auto Bot',
      folderWorkspaceId: 'fw-auto',
      chatSessionId: 'home-auto'
    })
    const autoRunRow: MinimalSidebarRow = {
      id: 'chat:auto:run-1',
      kind: 'chat',
      origin: 'automation',
      botKey: botRefKey(autoBot),
      botId: autoBot.id,
      botName: autoBot.name,
      hostId: 'local',
      hostLabel: 'Local',
      title: 'Nightly script',
      summary: '',
      status: 'working',
      unread: false,
      lastActivityAt: FIXED_NOW,
      repoName: '',
      branch: '',
      path: '/work/auto',
      selected: false,
      target: {
        kind: 'chat',
        bot: autoBot,
        chat: makeChat({
          chatId: 'auto-chat-1',
          origin: 'automation',
          live: 'replying',
          run: {
            automationId: 'auto-1',
            runId: 'run-1',
            worktreeId: ws,
            paneKey: 'term-auto:00000000-0000-4000-8000-000000000099'
          }
        })
      }
    }
    const tabsMap = {
      [ws]: [multiTab, allSettledTab, shellTab, autoTab, reopenedTab, unmatchedTab],
      [roomWs]: [roomTab]
    }

    const idleFwd = buildMinimalTabStatusIndex({
      activeRows: [paneIdle],
      settledRows: [paneSettled],
      unifiedTabsByWorktree: tabsMap,
      ownerState: {}
    })
    const idleRev = buildMinimalTabStatusIndex({
      activeRows: [paneSettled],
      settledRows: [paneIdle],
      unifiedTabsByWorktree: tabsMap,
      ownerState: {}
    })
    expect(statusOf(idleFwd, multiTab)).toBe('idle')
    expect(statusOf(idleRev, multiTab)).toBe('idle')

    const fwd = buildMinimalTabStatusIndex({
      activeRows: [paneWorking, paneNeedsYou, autoRunRow],
      settledRows: [paneSettled, settledA, settledB, reopenedSettled, historicalClosed],
      unifiedTabsByWorktree: tabsMap,
      ownerState: {}
    })
    const rev = buildMinimalTabStatusIndex({
      activeRows: [paneNeedsYou, paneWorking, autoRunRow],
      settledRows: [historicalClosed, reopenedSettled, settledB, settledA, paneSettled],
      unifiedTabsByWorktree: tabsMap,
      ownerState: {}
    })
    expect(statusOf(fwd, multiTab)).toBe('needs_you')
    expect(statusOf(rev, multiTab)).toBe('needs_you')
    expect(statusOf(fwd, allSettledTab)).toBe('settled')
    expect(statusOf(fwd, reopenedTab)).toBe('settled')
    expect(statusOf(fwd, unmatchedTab)).toBeNull()
    expect(statusOf(fwd, autoTab)).toBe('working')
    expect(statusOf(fwd, shellTab)).toBeNull()

    const roomView = renderTab(fwd, {
      worktreeId: roomWs,
      unifiedTabId: roomTab.id,
      visibleTabId: roomTab.id,
      tabType: 'room',
      title: 'Design Room',
      isActive: false,
      unread: true
    })
    expect(roomView.getByTestId('sortable-tab').getAttribute('data-minimal-tab-status')).toBeNull()
    expect(roomView.getByTestId('tab-activity-bell')).toBeTruthy()
  })
})
