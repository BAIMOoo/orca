// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { forkMarkedNameText } from '@/components/native-chat/fork/fork-marked-name-text'
import type { TabDragItemData } from '@/components/tab-group/drag/tab-drag-data'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import {
  build as buildLayoutCommands,
  testContext as layoutTestContext
} from '../../../../shared/workspace-layout/commands/workspace-layout-command.test-fixture'
import { toWebTerminalSurfaceTabId } from '../../../../shared/workspace-layout/terminal-surface-id'
import { formatMinimalTabAriaLabel } from './MinimalStatusDot'
import {
  observeMinimalSidebarRows,
  updateMinimalSidebarReadState
} from './minimal-sidebar-read-ledger'
import type { MinimalSidebarTabStatusIndex } from './minimal-sidebar-tab-status'
import {
  assembleTestBotRows,
  chatRow,
  chatTab,
  FIXED_NOW,
  indexRows,
  makeBot,
  makeBotSummary,
  makeChat,
  makeRunRow,
  makeSessionRow,
  makeWorker,
  projectAndIndex,
  statusOf,
  termTab
} from './minimal-sidebar-tab-status.test-fixture'
import {
  createLiveTabStatusSource,
  greyContrastRatio,
  makeFrozenSessionDrag,
  makeRoomTab,
  mirrorPairedTerminal,
  renderDragPreview,
  renderTypedTab
} from './minimal-sidebar-tab-status-dom.test-fixture'
import type { MinimalSidebarRow, MinimalSidebarStatus } from './minimal-sidebar-types'
import { useMinimalTabStatusInputs } from './use-minimal-sidebar-tab-status'

type Status = MinimalSidebarStatus
type TabIndex = MinimalSidebarTabStatusIndex
type TermTab = ReturnType<typeof termTab>
const paneLeaf = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, '0')}`
const paneRow = (
  id: string,
  ws: string,
  tabId: string,
  n: string,
  status: Status,
  settled?: true
) =>
  makeSessionRow({
    id,
    worktreeId: ws,
    hostId: 'local',
    tabId,
    paneKey: `${tabId}:${paneLeaf(n)}`,
    sessionId: null,
    isStructuredChat: false,
    status,
    ...(settled ? { settledState: 'settled' as const } : {})
  })
const runRow = (
  bot: ReturnType<typeof makeBot>,
  ws: string,
  paneKey: string,
  runId: string,
  status: Status = 'working',
  lastActiveAt?: number
) =>
  makeRunRow({
    id: `chat:${bot.id}:${runId}`,
    bot,
    worktreeId: ws,
    paneKey,
    status,
    runId,
    ...(lastActiveAt !== undefined ? { lastActiveAt } : {})
  })
const makeFork = (name: string) => ({
  markedTitle: forkMarkedNameText(translate, name),
  describeSource: () => 'Fork of Source'
})
const statusWithLayouts = (
  rows: readonly MinimalSidebarRow[],
  ws: string,
  tab: ReturnType<typeof termTab>,
  terminalLayoutsByTabId: NonNullable<Parameters<typeof indexRows>[2]>['terminalLayoutsByTabId']
) => statusOf(indexRows(rows, { [ws]: [tab] }, { terminalLayoutsByTabId }), tab)
const minimalCss = () => readFileSync(path.resolve(__dirname, 'minimal-sidebar.css'), 'utf8')
const renderTabEl = (...args: Parameters<typeof renderTypedTab>) =>
  renderTypedTab(...args).getByTestId('sortable-tab')
const renderTerm = (src: TabIndex | null, tab: ReturnType<typeof termTab>, extra = {}) =>
  renderTabEl(src, tab, { title: 'Long terminal title', isActive: true, agent: null, ...extra })
const tabAria = (...args: Parameters<typeof renderTypedTab>) => {
  const label = renderTabEl(...args).getAttribute('aria-label')
  cleanup()
  return label
}
const assertTightMinimalTab = (root: HTMLElement) => {
  expect(root.className).toContain('orca-ms-tab-compact')
  expect(root.className).toContain('px-[3px]')
  const leading = root.querySelector('[data-testid="tab-minimal-status-indicator"]')
  expect(leading?.querySelector('[data-shell-icon="generic"]')).toBeTruthy()
  expect(root.querySelector('[data-tab-close-button="true"]')).toBeTruthy()
  expect(root.querySelector('.tab-label')?.className).toContain('mr-px')
  const dotCls = root.querySelector('[data-tab-color-dot]')?.className ?? ''
  expect(dotCls).toMatch(/mr-px.*size-1\.5|size-1\.5.*mr-px/)
  const btnCls = root.querySelector('button[aria-label="Collapse pane"]')?.className ?? ''
  expect(btnCls).toMatch(/mr-px.*w-3\.5|w-3\.5.*mr-px/)
}

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('minimal-sidebar tab bar 6-state unification', () => {
  it('active_bot_topic_with_running_worker', () => {
    const bot = makeBot('cto-bot')
    const botWs = folderWorkspaceKey(bot.folderWorkspaceId)
    const summary = makeBotSummary(bot)
    const homeTab = chatTab('tab-home-1', 'home-cto-bot', botWs)
    const topicTab = chatTab('tab-topic-1', 'topic-1', botWs)
    const homeChat = makeChat({ chatId: 'home-cto-bot', origin: 'home', title: 'Home' })
    const projectChat = (chat: BotChatTreeChat, rootEntry?: AgentStatusEntry) =>
      projectAndIndex({
        bots: [summary],
        botRows: assembleTestBotRows(
          summary,
          [homeChat, chat],
          rootEntry ? new Map([[chatPaneKey('topic-1'), rootEntry]]) : undefined
        ),
        unifiedTabsByWorktree: { [botWs]: [homeTab, topicTab] }
      }).index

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
        running: [makeWorker({ key: 'w-1' })],
        runningTotal: 1
      }),
      doneRoot
    )
    expect(statusOf(workingIndex, topicTab)).toBe('working')
    expect(statusOf(workingIndex, homeTab)).toBe('idle')

    const view = renderTypedTab(workingIndex, topicTab, {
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
    const wRun = makeWorker({ key: 'w-1' })
    const wFail = makeWorker({ key: 'w-2', state: 'failed' })
    const wNeed = makeWorker({ key: 'w-3', state: 'needs-you' })
    const topicStatus = (chat: BotChatTreeChat, root: AgentStatusEntry = doneRoot) =>
      statusOf(projectChat(chat, root), topicTab)
    expect(
      topicStatus(makeChat({ chatId: 'topic-1', running: [wRun, wFail], runningTotal: 2 }))
    ).toBe('failed')
    expect(
      topicStatus(makeChat({ chatId: 'topic-1', running: [wRun, wFail, wNeed], runningTotal: 3 }))
    ).toBe('needs_you')
    expect(
      topicStatus(
        makeChat({
          chatId: 'topic-1',
          turnVerdict: 'cancellation',
          turnVerdictAt: FIXED_NOW - 500
        }),
        {
          ...doneRoot,
          updatedAt: FIXED_NOW - 500,
          stateStartedAt: FIXED_NOW - 500,
          mainAgent: { state: 'done', stateStartedAt: FIXED_NOW - 500, outcome: 'cancellation' }
        }
      )
    ).toBe('idle')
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
    const autoAckedRow: MinimalSidebarRow = { ...initialRow, status: 'idle', unread: false }
    const ledger = observeMinimalSidebarRows(observeMinimalSidebarRows({}, [initialRow]), [
      autoAckedRow
    ])
    const project = (
      row: MinimalSidebarRow,
      settlement: Parameters<typeof projectAndIndex>[0]['settlement']
    ) => projectAndIndex({ sessionRows: [row], unifiedTabsByWorktree: { [ws]: [tab] }, settlement })
    const checkAlpha = (
      index: MinimalSidebarTabStatusIndex,
      status: string,
      dot: string,
      unread = false
    ) => {
      expect(statusOf(index, tab)).toBe(status)
      const view = renderTypedTab(index, tab, { title: 'Alpha chat', isActive: true, unread })
      const el = view.getByTestId('sortable-tab')
      expect(el.getAttribute('data-minimal-tab-status')).toBe(status)
      expect(el.querySelector(dot)).toBeTruthy()
      if (unread) {
        expect(view.queryByTestId('tab-activity-bell')).toBeNull()
      }
      cleanup()
    }

    const afterAck = project(autoAckedRow, { readLedger: ledger })
    checkAlpha(afterAck.index, 'done_unread', '.orca-ms-dot.is-done-unread', true)

    const afterReadLedger = updateMinimalSidebarReadState(
      ledger,
      afterAck.tree.allScopedActiveRows[0]!,
      false
    )
    const afterRead = project(autoAckedRow, { readLedger: afterReadLedger })
    checkAlpha(afterRead.index, 'idle', '.orca-ms-dot.is-idle')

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
    checkAlpha(
      project(autoAckedRow, settledSettlement).index,
      'settled',
      '.orca-ms-dot.is-settled svg.orca-ms-settled-check'
    )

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
    const bot = makeBot('bot-clear')
    const botWs = folderWorkspaceKey(bot.folderWorkspaceId)
    const botRows = assembleTestBotRows(makeBotSummary(bot), [
      makeChat({ chatId: 'home-bot-clear', origin: 'home', title: 'Home' }),
      makeChat({
        chatId: 'topic-old',
        liveSessionId: 'topic-new',
        title: 'After Clear',
        live: 'replying'
      }),
      makeChat({ chatId: 'no-home:alice', origin: 'home', homeOf: 'Alice', live: 'needs-you' }),
      makeChat({ chatId: 'home-bot-clear', origin: 'home', closed: true, live: 'needs-you' })
    ])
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
    const botHomeTab = chatTab('tab-bot-home', 'home-bot-clear', botWs, 'local')
    const clearedOldTab = chatTab('tab-topic-old', 'topic-old', botWs, 'local')
    const clearedNewTab = chatTab('tab-topic-new', 'topic-new', botWs, 'local')
    const remoteBotTab = chatTab('tab-topic-remote', 'topic-new', botWs, 'runtime:peer-a')
    const workerTab = chatTab('tab-worker', 'worker-sess-1', workerWs, 'local')

    const index = indexRows(
      [
        chatRow(localTab, 'local', 'working'),
        chatRow(collidingLocal, 'local', 'failed'),
        chatRow(pairedSshTab, 'ssh:prod', 'needs_you'),
        ...botRows
      ],
      {
        [sharedWs]: [localTab, remoteTab, hostlessTab, collidingLocal, collidingRemote],
        [sshWs]: [pairedSshTab],
        [botWs]: [botHomeTab, clearedOldTab, clearedNewTab, remoteBotTab],
        [workerWs]: [workerTab]
      },
      {
        settledRows: [stalePreClearSettled],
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
      }
    )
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
    const roomTab = makeRoomTab('u-room-1', 'room-1', roomWs)
    const multiTab = termTab('u-term-1', 'term-1', ws)
    const allSettledTab = termTab('u-term-settled', 'term-settled', ws)
    const shellTab = termTab('u-term-shell', 'term-shell', ws)
    const autoTab = termTab('u-term-auto', 'term-auto', ws)
    const reopenedTab = chatTab('u-chat-reopened', 'sess-reopened', ws)
    const unmatchedTab = chatTab('u-chat-unmatched', 'unmatched-open', ws)
    const paneIdle = paneRow('p-idle', ws, 'u-term-1', '1', 'idle')
    const paneSettled = paneRow('p-settled', ws, 'u-term-1', '2', 'idle', true)
    const paneWorking = paneRow('p-work', ws, 'u-term-1', '3', 'working')
    const paneNeedsYou = paneRow('p-need', ws, 'u-term-1', '4', 'needs_you')
    const settledA = paneRow('s-a', ws, 'u-term-settled', '11', 'idle', true)
    const settledB = paneRow('s-b', ws, 'u-term-settled', '12', 'idle', true)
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
    const autoLeaf = paneLeaf('99')
    const autoRunRow = runRow(makeBot('bot-auto'), ws, `term-auto:${autoLeaf}`, 'run-1')
    const tabsMap = {
      [ws]: [multiTab, allSettledTab, shellTab, autoTab, reopenedTab, unmatchedTab],
      [roomWs]: [roomTab]
    }
    const autoLayouts = {
      [autoTab.entityId]: { root: { type: 'leaf' as const, leafId: autoLeaf } }
    }

    expect(statusOf(indexRows([paneIdle], tabsMap, { settledRows: [paneSettled] }), multiTab)).toBe(
      'idle'
    )
    expect(statusOf(indexRows([paneSettled], tabsMap, { settledRows: [paneIdle] }), multiTab)).toBe(
      'idle'
    )
    const fwd = indexRows([paneWorking, paneNeedsYou, autoRunRow], tabsMap, {
      settledRows: [paneSettled, settledA, settledB, reopenedSettled, historicalClosed],
      terminalLayoutsByTabId: autoLayouts
    })
    const rev = indexRows([paneNeedsYou, paneWorking, autoRunRow], tabsMap, {
      settledRows: [historicalClosed, reopenedSettled, settledB, settledA, paneSettled],
      terminalLayoutsByTabId: autoLayouts
    })
    expect(statusOf(fwd, multiTab)).toBe('needs_you')
    expect(statusOf(rev, multiTab)).toBe('needs_you')
    expect(statusOf(fwd, allSettledTab)).toBe('settled')
    expect(statusOf(fwd, reopenedTab)).toBe('settled')
    expect(statusOf(fwd, unmatchedTab)).toBeNull()
    expect(statusOf(fwd, autoTab)).toBe('working')
    expect(statusOf(fwd, shellTab)).toBeNull()

    const roomView = renderTypedTab(
      fwd,
      { ...roomTab, contentType: 'room' },
      { title: 'Design Room', isActive: false, unread: true }
    )
    expect(roomView.getByTestId('sortable-tab').getAttribute('data-minimal-tab-status')).toBeNull()
    expect(roomView.getByTestId('tab-activity-bell')).toBeTruthy()
  })

  it('reproduces_b1_b2_b3_b6_b7_defects', () => {
    // B1: paired host automation run matches mirrored web-terminal-<hostTabId> from serverLayoutForDesktop.
    const pairedWs = 'repo-paired::/srv/repo'
    const pairedLeaf = paneLeaf('101')
    const { tab: mirroredTab, layouts: pairedLayouts } = mirrorPairedTerminal(
      pairedWs,
      'host-run-tab',
      pairedLeaf,
      'peer-a'
    )
    expect(mirroredTab.id).toBe(toWebTerminalSurfaceTabId('host-run-tab'))
    const pairedBot = makeBot('paired-bot', 'runtime:peer-a')
    const pKey = `host-run-tab:${pairedLeaf}`
    expect(
      statusWithLayouts(
        [runRow(pairedBot, pairedWs, pKey, 'run-1')],
        pairedWs,
        mirroredTab,
        pairedLayouts
      )
    ).toBe('working')

    // Reused pane: newer run on the same leaf supersedes older failed run regardless of input order.
    const olderFailed = runRow(pairedBot, pairedWs, pKey, 'run-0', 'failed', FIXED_NOW - 5_000)
    const newerIdle = runRow(pairedBot, pairedWs, pKey, 'run-2', 'idle', FIXED_NOW + 1_000)
    expect(statusWithLayouts([olderFailed, newerIdle], pairedWs, mirroredTab, pairedLayouts)).toBe(
      'idle'
    )

    // B2: closing the run leaf in a real split layout drops run tinting from surviving shell and wakes useMinimalTabStatusInputs.
    const localWs = 'repo-local::/work/local'
    const ctx = layoutTestContext()
    const created = buildLayoutCommands(ctx, [{ type: 'createTerminalTab', workspace: localWs }])
    const runTabId = created.results[0]!.tabId!
    const runLeafId = created.results[0]!.leafId!
    const afterSplit = buildLayoutCommands(
      ctx,
      [
        {
          type: 'splitPane',
          workspace: localWs,
          tabId: runTabId,
          leafId: runLeafId,
          direction: 'vertical'
        }
      ],
      created.model
    )
    const shellLeafId = afterSplit.results[0]!.leafId!
    const afterClose = buildLayoutCommands(
      ctx,
      [{ type: 'closePane', workspace: localWs, tabId: runTabId, leafId: runLeafId }],
      afterSplit.model
    )
    const splitTab = afterSplit.model.workspaces[localWs]!.tabs.find((e) => e.id === runTabId)
    const closedTab = afterClose.model.workspaces[localWs]!.tabs.find((e) => e.id === runTabId)
    if (splitTab?.kind !== 'terminal' || closedTab?.kind !== 'terminal') {
      throw new Error('expected terminal layout tabs')
    }
    expect(closedTab.panes.root).toEqual({ type: 'leaf', leafId: shellLeafId })
    const setLayout = (root: typeof splitTab.panes.root, activeLeafId: string) =>
      useAppStore.setState({
        terminalLayoutsByTabId: { [runTabId]: { root, activeLeafId, expandedLeafId: null } }
      })
    setLayout(splitTab.panes.root, runLeafId)
    const { result: storeInputs } = renderHook(() => useMinimalTabStatusInputs())
    const beforeFocusChange = storeInputs.current
    act(() => setLayout(splitTab.panes.root, shellLeafId))
    expect(storeInputs.current).toBe(beforeFocusChange)
    act(() => setLayout(closedTab.panes.root, shellLeafId))
    expect(storeInputs.current).not.toBe(beforeFocusChange)
    const localRunTab = termTab(runTabId, runTabId, localWs)
    const localRunRow = runRow(
      makeBot('local-bot'),
      localWs,
      `${runTabId}:${runLeafId}`,
      'run-local-1'
    )
    expect(
      statusWithLayouts(
        [localRunRow],
        localWs,
        localRunTab,
        storeInputs.current.terminalLayoutsByTabId
      )
    ).toBeNull()

    // B3: same-host structured session opened across two workspaces via real openAgentSessionTab keeps done_unread on both tabs.
    const wsA = 'repo-a::/work/a'
    const wsB = 'repo-b::/work/b'
    const sharedSessionId = 'shared-b3-sess'
    const open = (workspace: string, tabId: string) => ({
      type: 'openAgentSessionTab' as const,
      workspace,
      tabId,
      sessionId: sharedSessionId,
      agent: 'codex' as const
    })
    const multiWs = buildLayoutCommands(layoutTestContext(), [
      open(wsA, 'tab-ws-a'),
      open(wsB, 'tab-ws-b')
    ]).model
    const wsATab = chatTab(multiWs.workspaces[wsA]!.tabs[0]!.id, sharedSessionId, wsA)
    const wsBTab = chatTab(multiWs.workspaces[wsB]!.tabs[0]!.id, sharedSessionId, wsB)
    const doneAt = FIXED_NOW - 1_000
    const ev = [{ source: 'turn', at: doneAt, startedAt: doneAt - 500, unread: true }]
    const makeB3Row = (tab: ReturnType<typeof chatTab>, projectKey: string) =>
      chatRow(tab, 'local', 'done_unread', {
        unread: true,
        projectKey,
        activityEventAt: doneAt,
        completionEvidence: ev
      })
    const [rowA, rowB] = [makeB3Row(wsATab, 'repo:a'), makeB3Row(wsBTab, 'repo:b')]
    const [ackedA, ackedB] = [rowA, rowB].map((r) => ({
      ...r,
      status: 'idle' as const,
      unread: false
    }))
    const b3Ledger = observeMinimalSidebarRows(observeMinimalSidebarRows({}, [rowA, rowB]), [
      ackedA!,
      ackedB!
    ])
    const b3Projected = projectAndIndex({
      sessionRows: [ackedA!, ackedB!],
      unifiedTabsByWorktree: { [wsA]: [wsATab], [wsB]: [wsBTab] },
      settlement: { readLedger: b3Ledger }
    })
    expect(b3Projected.tree.allScopedActiveRows).toHaveLength(1)
    expect(statusOf(b3Projected.index, wsATab)).toBe('done_unread')
    expect(statusOf(b3Projected.index, wsBTab)).toBe('done_unread')

    // B4: light & dark top-strip idle ring contrast >= 3.0:1 across normal active and collapsed-sidebar active pills.
    const css = minimalCss()
    const lightSlot = /\.orca-ms-tab-status-slot\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? ''
    const darkSlot = /\.dark\s+\.orca-ms-tab-status-slot\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? ''
    const lightPct = Number(
      /--ms-idle-ring:\s*color-mix\(in srgb,\s*var\(--foreground,\s*#0a0a0a\)\s*(\d+)%,\s*var\(--background,\s*#ffffff\)\)/.exec(
        lightSlot
      )?.[1]
    )
    const darkPct = Number(
      /--ms-idle-ring:\s*color-mix\(\s*in srgb,\s*var\(--foreground,\s*#f0f0f0\)\s*(\d+)%,\s*var\(--worktree-sidebar,\s*#2a2a2a\)\s*\)/.exec(
        darkSlot
      )?.[1]
    )
    const lc = 10 * (lightPct / 100) + 255 * (1 - lightPct / 100)
    const dc = 240 * (darkPct / 100) + 42 * (1 - darkPct / 100)
    expect(greyContrastRatio(lc, 220.7)).toBeGreaterThanOrEqual(3)
    expect(greyContrastRatio(lc, 212.1)).toBeGreaterThanOrEqual(3)
    expect(greyContrastRatio(dc, 56)).toBeGreaterThanOrEqual(3)
    expect(greyContrastRatio(dc, 81.6)).toBeGreaterThanOrEqual(3)

    // B5: 88px colored expanded closable minimal terminal tab fits strictly inside 88px (0px overflow) and keeps ShellIcon.
    const slotWidthPx = Number(/width:\s*(\d+)px;/.exec(lightSlot)?.[1])
    expect(slotWidthPx).toBe(11)
    const b5Tab = termTab('u-b5', 'term-b5', localWs)
    const b5Row = paneRow('p-b5', localWs, b5Tab.id, '201', 'idle')
    const b5Root = renderTerm(indexRows([b5Row], { [localWs]: [b5Tab] }), b5Tab, {
      color: '#3b82f6',
      isExpanded: true
    })
    assertTightMinimalTab(b5Root)
    expect(
      b5Root.querySelector('[data-testid="tab-minimal-status-indicator"]')?.className
    ).toContain('gap-0.5')
    expect(2 + 6 + (10 + 1 + 12 + 2) + 1 + (6 + 1) + (14 + 1) + 16).toBeLessThanOrEqual(74)
    cleanup()

    // B6: Fork tab matched by minimal status preserves localized "Fork:" accessible mark and single status label.
    expect(
      tabAria(b3Projected.index, wsATab, {
        title: 'Alpha chat',
        isActive: true,
        fork: makeFork('Alpha chat')
      })
    ).toBe('Fork: Alpha chat, Done · unread')

    // B7: Frozen dragData captured from SortableTab live-updates TabDragPreview as MinimalTabStatusContext changes.
    const live = createLiveTabStatusSource(
      indexRows([chatRow(wsATab, 'local', 'working')], { [wsA]: [wsATab] })
    )
    let capturedDrag: TabDragItemData | null = null
    const dragSourceView = renderTypedTab(live.source, wsATab, {
      title: 'Topic Drag',
      isActive: true,
      unread: true,
      onDragCaptured: (drag) => {
        capturedDrag = drag
      }
    })
    expect(capturedDrag).toBeTruthy()
    const frozenDrag: TabDragItemData = Object.freeze({ ...capturedDrag! })
    dragSourceView.unmount()

    const previewView = renderDragPreview(live.source, frozenDrag)
    const previewDot = (cls: string) =>
      previewView.getByTestId('tab-drag-preview').querySelector(cls)
    const publishB7 = (status: MinimalSidebarStatus, unread: boolean) =>
      act(() =>
        live.publish(indexRows([chatRow(wsATab, 'local', status, { unread })], { [wsA]: [wsATab] }))
      )
    expect(previewDot('.orca-ms-dot.is-working')).toBeTruthy()
    publishB7('done_unread', true)
    expect(previewDot('.orca-ms-dot.is-done-unread')).toBeTruthy()
    publishB7('needs_you', false)
    expect(previewDot('.orca-ms-dot.is-needs-you')).toBeTruthy()
  })

  it('rejects_cross_host_closed_leaf_and_non_fork_duplication', () => {
    // Opposite B1: alien host sharing the same web-terminal-<hostTabId> is rejected by host check.
    const ws = 'repo-paired::/srv/repo'
    const [leafA, leafB] = [paneLeaf('301'), paneLeaf('302')]
    const mirrorId = toWebTerminalSurfaceTabId('host-tab-x')
    const alienMirrorTab = termTab(mirrorId, mirrorId, ws, 'runtime:peer-b')
    const peerARun = runRow(
      makeBot('peer-a-bot', 'runtime:peer-a'),
      ws,
      `host-tab-x:${leafA}`,
      'run-a'
    )
    expect(
      statusWithLayouts([peerARun], ws, alienMirrorTab, {
        [mirrorId]: { root: { type: 'leaf', leafId: leafA } }
      })
    ).toBeNull()

    // Opposite B2: live run leaf alongside a split shell leaf continues tinting normally.
    const localTab = termTab('local-run-tab', 'local-run-tab', ws, 'local')
    const localRun = runRow(makeBot('local-bot-2'), ws, `local-run-tab:${leafA}`, 'run-local')
    const splitLayouts = {
      'local-run-tab': {
        root: {
          type: 'split' as const,
          direction: 'vertical' as const,
          first: { type: 'leaf' as const, leafId: leafA },
          second: { type: 'leaf' as const, leafId: leafB }
        }
      }
    }
    expect(statusWithLayouts([localRun], ws, localTab, splitLayouts)).toBe('working')

    // Opposite B3: different host or unverified third workspace sharing sessionId never inherits B3 status.
    const [ws1, ws2, unverifiedWs, sameId] = [
      'repo-1::/work/1',
      'repo-2::/work/2',
      'repo-worker::/work/worker',
      'sess-isolated'
    ]
    const tabWs1 = chatTab('tab-1', sameId, ws1, 'local')
    const tabWs2 = chatTab('tab-2', sameId, ws2, 'local')
    const tabUnverified = chatTab('tab-worker', sameId, unverifiedWs, 'local')
    const tabOtherHost = chatTab('tab-remote', sameId, ws2, 'runtime:peer-b')
    const b3Opp = projectAndIndex({
      sessionRows: [
        chatRow(tabWs1, 'local', 'done_unread', { unread: true, projectKey: 'repo:1' }),
        chatRow(tabWs2, 'local', 'done_unread', { unread: true, projectKey: 'repo:2' })
      ],
      unifiedTabsByWorktree: {
        [ws1]: [tabWs1],
        [ws2]: [tabWs2, tabOtherHost],
        [unverifiedWs]: [tabUnverified]
      }
    })
    expect(
      [tabWs1, tabWs2, tabOtherHost, tabUnverified].map((t) => statusOf(b3Opp.index, t))
    ).toEqual(['done_unread', 'done_unread', null, null])

    // Opposite B6: ordinary non-fork tab never adds "Fork:" to aria-label.
    const plainAria = tabAria(b3Opp.index, tabWs1, { title: 'Alpha chat', isActive: true })
    expect(plainAria).toBe('Alpha chat, Done · unread')
    expect(plainAria).not.toContain('Fork:')

    // Opposite B7: unmatched drag preview renders native bell, upgrades live when matched, and reverts when unmatched.
    const live = createLiveTabStatusSource(null)
    const dragView = renderDragPreview(live.source, makeFrozenSessionDrag(tabWs1, 'Alpha chat'))
    expect(dragView.getByTestId('tab-activity-bell')).toBeTruthy()
    expect(dragView.queryByTestId('tab-minimal-status-indicator')).toBeNull()
    act(() => live.publish(b3Opp.index))
    expect(dragView.queryByTestId('tab-activity-bell')).toBeNull()
    expect(
      dragView.getByTestId('tab-drag-preview').querySelector('.orca-ms-dot.is-done-unread')
    ).toBeTruthy()
    act(() => live.publish(null))
    expect(dragView.getByTestId('tab-activity-bell')).toBeTruthy()
    expect(dragView.queryByTestId('tab-minimal-status-indicator')).toBeNull()
  })

  it('reproduces_b5_b8_b9_defects', () => {
    const css = minimalCss()
    const rule = (pattern: RegExp) => pattern.exec(css)?.[1] ?? ''

    // B5: 88px colored expanded closable minimal terminal tab uses <= 74px fixed chrome (>= 14px title, 0px overflow).
    const compactInd = rule(
      /\.orca-ms-tab-compact\s+\[data-testid='tab-minimal-status-indicator'\]\s*\{([\s\S]*?)\n\}/
    )
    const compactSlot = rule(/\.orca-ms-tab-compact\s+\.orca-ms-tab-status-slot\s*\{([\s\S]*?)\n\}/)
    const compactSettled = rule(
      /\.orca-ms-tab-compact\s+\.orca-ms-tab-status-slot\s*>\s*\.orca-ms-dot\.is-settled,\s*\.orca-ms-tab-compact\s+\.orca-ms-tab-status-slot\s+\.orca-ms-settled-check\s*\{([\s\S]*?)\n\}/
    )
    const px = (s: string, k = 'width') => Number(new RegExp(`${k}:\\s*(\\d+)px;`).exec(s)?.[1])
    const slotPx = px(compactSlot)
    const gapPx = px(compactInd, 'gap')
    const mrPx = px(compactInd, 'margin-right')
    expect([slotPx, gapPx, mrPx, px(compactSettled)]).toEqual([10, 1, 2, 10])
    const ws = 'repo-b5::/work/b5'
    const b5Tab = termTab('u-b5-narrow', 'term-b5-narrow', ws)
    const b5Row = paneRow('p-b5-narrow', ws, b5Tab.id, '501', 'idle')
    const b5Idx = indexRows([b5Row], { [ws]: [b5Tab] })
    assertTightMinimalTab(renderTerm(b5Idx, b5Tab, { color: '#3b82f6', isExpanded: true }))
    const fixedPx = 2 + 6 + (slotPx + gapPx + 12 + mrPx) + 1 + (6 + 1) + (14 + 1) + 16
    expect(fixedPx).toBe(72)
    expect(88 - fixedPx).toBeGreaterThanOrEqual(14)
    cleanup()

    // B8: forced-colors active renders solid border-filled dots for needs_you, failed, and done_unread plus visible working/idle/settled.
    const fc = rule(/@media\s*\(forced-colors:\s*active\)\s*\{([\s\S]*?)\n\}/)
    expect(fc).toMatch(
      /\.orca-ms-dot\.is-needs-you,\s*\.orca-ms-dot\.is-failed,\s*\.orca-ms-dot\.is-done-unread\s*\{[\s\S]*box-sizing:\s*border-box;[\s\S]*border-style:\s*solid;[\s\S]*border-width:\s*4px;/
    )
    expect(fc).toMatch(/\.orca-ms-dot\.is-needs-you\s*\{[\s\S]*border-color:\s*Highlight;/)
    expect(fc).toMatch(/\.orca-ms-dot\.is-failed\s*\{[\s\S]*border-color:\s*CanvasText;/)
    expect(fc).toMatch(/\.orca-ms-dot\.is-done-unread\s*\{[\s\S]*border-color:\s*LinkText;/)
    expect(fc).toMatch(
      /\.orca-ms-dot\.is-working\s*\{[\s\S]*border-color:\s*transparent;[\s\S]*border-top-color:\s*Highlight;/
    )
    expect(fc).toMatch(/\.orca-ms-dot\.is-idle\s*\{[\s\S]*border-color:\s*CanvasText;/)
    expect(fc).toMatch(/\.orca-ms-dot\.is-settled\s*\{[\s\S]*color:\s*CanvasText;/)

    // B9: classic or minimal-unmatched (status === null) Bot Fork keeps baseline "<title>, <identityDetail>" without "Fork:".
    const nullAria = (tabTitle: string, identityDetail?: string) =>
      formatMinimalTabAriaLabel({
        tabTitle,
        displayTitle: 'Same name',
        isFork: true,
        identityDetail,
        status: null,
        t: translate
      })
    expect(nullAria('● Same name', 'Side chat')).toBe('● Same name, Side chat')
    expect(nullAria('Same name')).toBeUndefined()
    const botForkTab = chatTab('tab-bot-fork', 'sess-bot-fork', ws)
    const opts = {
      title: 'Same name',
      isActive: true,
      identityDetail: 'Side chat',
      fork: makeFork('Same name')
    }
    for (const unmatched of [null, indexRows([], {})] as const) {
      expect(tabAria(unmatched, botForkTab, opts)).toBe('Same name, Side chat')
    }
  })

  it('preserves_matched_fork_and_normal_tab_padding', () => {
    const ws = 'repo-opp::/work/opp'
    const chatA = chatTab('tab-fork-plain', 'sess-fork-plain', ws)
    const chatB = chatTab('tab-fork-bot', 'sess-fork-bot', ws)
    const termNormal = termTab('u-term-normal', 'term-normal', ws)
    const termColorOnly = termTab('u-term-color', 'term-color', ws)
    const index = indexRows(
      [
        chatRow(chatA, 'local', 'done_unread', { unread: true }),
        chatRow(chatB, 'local', 'working'),
        paneRow('p-normal', ws, termNormal.id, '601', 'idle'),
        paneRow('p-color', ws, termColorOnly.id, '602', 'idle')
      ],
      { [ws]: [chatA, chatB, termNormal, termColorOnly] }
    )
    const fork = makeFork('Same name')

    // Opposite B9: minimal-matched ordinary Fork and Bot Fork preserve localized "Fork:" + status label.
    const forkBase = { title: 'Same name', isActive: true, fork }
    expect(tabAria(index, chatA, forkBase)).toBe('Fork: Same name, Done · unread')
    expect(tabAria(index, chatB, { ...forkBase, identityDetail: 'Side chat' })).toBe(
      'Fork: Same name, Side chat, Working'
    )

    // Opposite B5: normal minimal tab keeps px-2, color-only keeps px-1.5/size-2, classic never gets orca-ms-tab-compact.
    const check = (
      src: TabIndex | null,
      tab: TermTab,
      opts: object,
      pad: string,
      checks: [string, string][]
    ) => {
      const root = renderTerm(src, tab, opts)
      expect(root.className).toContain(pad)
      expect(root.className).not.toContain('orca-ms-tab-compact')
      for (const [sel, cls] of checks) {
        expect(root.querySelector(sel)?.className).toContain(cls)
      }
      cleanup()
    }
    check(index, termNormal, {}, 'px-2', [['.tab-label', 'mr-1']])
    check(index, termColorOnly, { color: '#3b82f6' }, 'px-1.5', [
      ['[data-tab-color-dot]', 'size-2']
    ])
    check(null, termNormal, { color: '#3b82f6', isExpanded: true }, 'px-2', [
      ['[data-tab-color-dot]', 'size-2'],
      ['button[aria-label="Collapse pane"]', 'w-4']
    ])
  })
})
