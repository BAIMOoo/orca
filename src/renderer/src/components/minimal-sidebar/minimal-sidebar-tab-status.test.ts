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
    expect(
      statusOf(
        projectChat(
          makeChat({ chatId: 'topic-1', running: [wRun, wFail], runningTotal: 2 }),
          doneRoot
        ),
        topicTab
      )
    ).toBe('failed')
    expect(
      statusOf(
        projectChat(
          makeChat({ chatId: 'topic-1', running: [wRun, wFail, wNeed], runningTotal: 3 }),
          doneRoot
        ),
        topicTab
      )
    ).toBe('needs_you')
    expect(
      statusOf(
        projectChat(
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
        ),
        topicTab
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
    const renderAlpha = (index: MinimalSidebarTabStatusIndex, unread = false) =>
      renderTypedTab(index, tab, { title: 'Alpha chat', isActive: true, unread })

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
    const leaf = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, '0')}`
    const pane = (
      id: string,
      tabId: string,
      n: string,
      status: MinimalSidebarStatus,
      settled?: true
    ) =>
      makeSessionRow({
        id,
        worktreeId: ws,
        hostId: 'local',
        tabId,
        paneKey: `${tabId}:${leaf(n)}`,
        sessionId: null,
        isStructuredChat: false,
        status,
        ...(settled ? { settledState: 'settled' as const } : {})
      })

    const paneIdle = pane('p-idle', 'u-term-1', '1', 'idle')
    const paneSettled = pane('p-settled', 'u-term-1', '2', 'idle', true)
    const paneWorking = pane('p-work', 'u-term-1', '3', 'working')
    const paneNeedsYou = pane('p-need', 'u-term-1', '4', 'needs_you')
    const settledA = pane('s-a', 'u-term-settled', '11', 'idle', true)
    const settledB = pane('s-b', 'u-term-settled', '12', 'idle', true)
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
    const autoLeaf = leaf('99')
    const autoRunRow = makeRunRow({
      id: 'chat:auto:run-1',
      bot: makeBot('bot-auto'),
      worktreeId: ws,
      paneKey: `term-auto:${autoLeaf}`,
      status: 'working',
      runId: 'run-1'
    })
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
    const pairedLeaf = '00000000-0000-4000-8000-000000000101'
    const { tab: mirroredTab, layouts: pairedLayouts } = mirrorPairedTerminal(
      pairedWs,
      'host-run-tab',
      pairedLeaf,
      'peer-a'
    )
    expect(mirroredTab.id).toBe(toWebTerminalSurfaceTabId('host-run-tab'))
    const pairedBot = makeBot('paired-bot', 'runtime:peer-a')
    const pairedRun = makeRunRow({
      id: 'chat:paired:run-1',
      bot: pairedBot,
      worktreeId: pairedWs,
      paneKey: `host-run-tab:${pairedLeaf}`,
      status: 'working',
      runId: 'run-1'
    })
    expect(
      statusOf(
        indexRows(
          [pairedRun],
          { [pairedWs]: [mirroredTab] },
          { terminalLayoutsByTabId: pairedLayouts }
        ),
        mirroredTab
      )
    ).toBe('working')

    // Reused pane: newer run on the same leaf supersedes older failed run regardless of input order.
    const olderFailed = makeRunRow({
      id: 'chat:paired:run-0',
      bot: pairedBot,
      worktreeId: pairedWs,
      paneKey: `host-run-tab:${pairedLeaf}`,
      status: 'failed',
      runId: 'run-0',
      lastActiveAt: FIXED_NOW - 5_000
    })
    const newerIdle = makeRunRow({
      id: 'chat:paired:run-2',
      bot: pairedBot,
      worktreeId: pairedWs,
      paneKey: `host-run-tab:${pairedLeaf}`,
      status: 'idle',
      runId: 'run-2',
      lastActiveAt: FIXED_NOW + 1_000
    })
    expect(
      statusOf(
        indexRows(
          [olderFailed, newerIdle],
          { [pairedWs]: [mirroredTab] },
          { terminalLayoutsByTabId: pairedLayouts }
        ),
        mirroredTab
      )
    ).toBe('idle')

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
    useAppStore.setState({
      terminalLayoutsByTabId: {
        [runTabId]: { root: splitTab.panes.root, activeLeafId: runLeafId, expandedLeafId: null }
      }
    })
    const { result: storeInputs } = renderHook(() => useMinimalTabStatusInputs())
    const beforeFocusChange = storeInputs.current
    act(() =>
      useAppStore.setState({
        terminalLayoutsByTabId: {
          [runTabId]: { root: splitTab.panes.root, activeLeafId: shellLeafId, expandedLeafId: null }
        }
      })
    )
    expect(storeInputs.current).toBe(beforeFocusChange)
    act(() =>
      useAppStore.setState({
        terminalLayoutsByTabId: {
          [runTabId]: {
            root: closedTab.panes.root,
            activeLeafId: shellLeafId,
            expandedLeafId: null
          }
        }
      })
    )
    expect(storeInputs.current).not.toBe(beforeFocusChange)
    const localRunTab = termTab(runTabId, runTabId, localWs)
    const localRunRow = makeRunRow({
      id: 'chat:local:run-1',
      bot: makeBot('local-bot'),
      worktreeId: localWs,
      paneKey: `${runTabId}:${runLeafId}`,
      status: 'working',
      runId: 'run-local-1'
    })
    expect(
      statusOf(
        indexRows(
          [localRunRow],
          { [localWs]: [localRunTab] },
          { terminalLayoutsByTabId: storeInputs.current.terminalLayoutsByTabId }
        ),
        localRunTab
      )
    ).toBeNull()

    // B3: same-host structured session opened across two workspaces via real openAgentSessionTab keeps done_unread on both tabs.
    const wsA = 'repo-a::/work/a'
    const wsB = 'repo-b::/work/b'
    const sharedSessionId = 'shared-b3-sess'
    const multiWs = buildLayoutCommands(layoutTestContext(), [
      {
        type: 'openAgentSessionTab',
        workspace: wsA,
        tabId: 'tab-ws-a',
        sessionId: sharedSessionId,
        agent: 'codex'
      },
      {
        type: 'openAgentSessionTab',
        workspace: wsB,
        tabId: 'tab-ws-b',
        sessionId: sharedSessionId,
        agent: 'codex'
      }
    ]).model
    const wsATab = chatTab(multiWs.workspaces[wsA]!.tabs[0]!.id, sharedSessionId, wsA)
    const wsBTab = chatTab(multiWs.workspaces[wsB]!.tabs[0]!.id, sharedSessionId, wsB)
    const doneAt = FIXED_NOW - 1_000
    const ev = [{ source: 'turn', at: doneAt, startedAt: doneAt - 500, unread: true }]
    const rowA = chatRow(wsATab, 'local', 'done_unread', {
      unread: true,
      projectKey: 'repo:a',
      activityEventAt: doneAt,
      completionEvidence: ev
    })
    const rowB = chatRow(wsBTab, 'local', 'done_unread', {
      unread: true,
      projectKey: 'repo:b',
      activityEventAt: doneAt,
      completionEvidence: ev
    })
    const ackedA: MinimalSidebarRow = { ...rowA, status: 'idle', unread: false }
    const ackedB: MinimalSidebarRow = { ...rowB, status: 'idle', unread: false }
    const b3Ledger = observeMinimalSidebarRows(observeMinimalSidebarRows({}, [rowA, rowB]), [
      ackedA,
      ackedB
    ])
    const b3Projected = projectAndIndex({
      sessionRows: [ackedA, ackedB],
      unifiedTabsByWorktree: { [wsA]: [wsATab], [wsB]: [wsBTab] },
      settlement: { readLedger: b3Ledger }
    })
    expect(b3Projected.tree.allScopedActiveRows).toHaveLength(1)
    expect(statusOf(b3Projected.index, wsATab)).toBe('done_unread')
    expect(statusOf(b3Projected.index, wsBTab)).toBe('done_unread')

    // B4: light & dark top-strip idle ring contrast >= 3.0:1 across normal active and collapsed-sidebar active pills.
    const css = readFileSync(path.resolve(__dirname, 'minimal-sidebar.css'), 'utf8')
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
    const lightChannel = 10 * (lightPct / 100) + 255 * (1 - lightPct / 100)
    const darkChannel = 240 * (darkPct / 100) + 42 * (1 - darkPct / 100)
    expect(greyContrastRatio(lightChannel, 220.7)).toBeGreaterThanOrEqual(3)
    expect(greyContrastRatio(lightChannel, 212.1)).toBeGreaterThanOrEqual(3)
    expect(greyContrastRatio(darkChannel, 56)).toBeGreaterThanOrEqual(3)
    expect(greyContrastRatio(darkChannel, 81.6)).toBeGreaterThanOrEqual(3)

    // B5: 88px colored expanded closable minimal terminal tab fits strictly inside 88px (0px overflow) and keeps ShellIcon.
    const slotWidthPx = Number(/width:\s*(\d+)px;/.exec(lightSlot)?.[1])
    expect(slotWidthPx).toBe(11)
    const b5Tab = termTab('u-b5', 'term-b5', localWs)
    const b5Index = indexRows(
      [
        makeSessionRow({
          id: 'p-b5',
          worktreeId: localWs,
          hostId: 'local',
          tabId: b5Tab.id,
          paneKey: `${b5Tab.id}:00000000-0000-4000-8000-000000000201`,
          sessionId: null,
          isStructuredChat: false,
          status: 'idle'
        })
      ],
      { [localWs]: [b5Tab] }
    )
    const b5View = renderTypedTab(b5Index, b5Tab, {
      title: 'Long terminal title',
      isActive: true,
      color: '#3b82f6',
      isExpanded: true,
      agent: null
    })
    const b5Root = b5View.getByTestId('sortable-tab')
    const b5Leading = b5View.getByTestId('tab-minimal-status-indicator')
    expect(b5Root.className).toContain('px-1')
    expect(b5Leading.className).toContain('gap-0.5')
    expect(b5Leading.querySelector('[data-shell-icon="generic"]')).toBeTruthy()
    expect(b5Root.querySelector('.tab-label')?.className).toContain('mr-0.5')
    expect(b5Root.querySelector('[data-tab-color-dot]')?.className).toContain('mr-0.5')
    expect(b5Root.querySelector('button[aria-label="Collapse pane"]')?.className).toContain(
      'mr-0.5'
    )
    expect(2 + 8 + (slotWidthPx + 2 + 12 + 4) + 2 + (8 + 2) + (16 + 2) + 16).toBeLessThanOrEqual(88)
    cleanup()

    // B6: Fork tab matched by minimal status preserves localized "Fork:" accessible mark and single status label.
    const forkView = renderTypedTab(b3Projected.index, wsATab, {
      title: 'Alpha chat',
      isActive: true,
      fork: {
        markedTitle: forkMarkedNameText(translate, 'Alpha chat'),
        describeSource: () => 'Fork of Source'
      }
    })
    expect(forkView.getByTestId('sortable-tab').getAttribute('aria-label')).toBe(
      'Fork: Alpha chat, Done · unread'
    )
    cleanup()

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
    expect(
      previewView.getByTestId('tab-drag-preview').querySelector('.orca-ms-dot.is-working')
    ).toBeTruthy()
    act(() =>
      live.publish(
        indexRows([chatRow(wsATab, 'local', 'done_unread', { unread: true })], { [wsA]: [wsATab] })
      )
    )
    expect(
      previewView.getByTestId('tab-drag-preview').querySelector('.orca-ms-dot.is-done-unread')
    ).toBeTruthy()
    act(() =>
      live.publish(
        indexRows([chatRow(wsATab, 'local', 'needs_you', { unread: false })], { [wsA]: [wsATab] })
      )
    )
    expect(
      previewView.getByTestId('tab-drag-preview').querySelector('.orca-ms-dot.is-needs-you')
    ).toBeTruthy()
  })

  it('rejects_cross_host_closed_leaf_and_non_fork_duplication', () => {
    // Opposite B1: alien host sharing the same web-terminal-<hostTabId> is rejected by host check.
    const ws = 'repo-paired::/srv/repo'
    const leafA = '00000000-0000-4000-8000-000000000301'
    const leafB = '00000000-0000-4000-8000-000000000302'
    const mirrorId = toWebTerminalSurfaceTabId('host-tab-x')
    const alienMirrorTab = termTab(mirrorId, mirrorId, ws, 'runtime:peer-b')
    const peerARun = makeRunRow({
      id: 'chat:peer-a:run-1',
      bot: makeBot('peer-a-bot', 'runtime:peer-a'),
      worktreeId: ws,
      paneKey: `host-tab-x:${leafA}`,
      status: 'working',
      runId: 'run-a'
    })
    expect(
      statusOf(
        indexRows(
          [peerARun],
          { [ws]: [alienMirrorTab] },
          { terminalLayoutsByTabId: { [mirrorId]: { root: { type: 'leaf', leafId: leafA } } } }
        ),
        alienMirrorTab
      )
    ).toBeNull()

    // Opposite B2: live run leaf alongside a split shell leaf continues tinting normally.
    const localTab = termTab('local-run-tab', 'local-run-tab', ws, 'local')
    const localRun = makeRunRow({
      id: 'chat:local:run-2',
      bot: makeBot('local-bot-2'),
      worktreeId: ws,
      paneKey: `local-run-tab:${leafA}`,
      status: 'working',
      runId: 'run-local'
    })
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
    expect(
      statusOf(
        indexRows([localRun], { [ws]: [localTab] }, { terminalLayoutsByTabId: splitLayouts }),
        localTab
      )
    ).toBe('working')

    // Opposite B3: different host or unverified third workspace sharing sessionId never inherits B3 status.
    const ws1 = 'repo-1::/work/1'
    const ws2 = 'repo-2::/work/2'
    const unverifiedWs = 'repo-worker::/work/worker'
    const sameId = 'sess-isolated'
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
    expect(statusOf(b3Opp.index, tabWs1)).toBe('done_unread')
    expect(statusOf(b3Opp.index, tabWs2)).toBe('done_unread')
    expect(statusOf(b3Opp.index, tabOtherHost)).toBeNull()
    expect(statusOf(b3Opp.index, tabUnverified)).toBeNull()

    // Opposite B6: ordinary non-fork tab never adds "Fork:" to aria-label.
    const plainAria = renderTypedTab(b3Opp.index, tabWs1, { title: 'Alpha chat', isActive: true })
      .getByTestId('sortable-tab')
      .getAttribute('aria-label')
    expect(plainAria).toBe('Alpha chat, Done · unread')
    expect(plainAria).not.toContain('Fork:')
    cleanup()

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
})
