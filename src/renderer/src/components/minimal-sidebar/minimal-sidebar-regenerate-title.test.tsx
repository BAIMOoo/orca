// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLocalRuntimeCapabilitiesForTests } from '@/runtime/hosts/capabilities/local-runtime-capabilities'
import { stampBotHostEntries } from '@/lib/bot-catalog-host-entry'
import {
  clearRuntimeCompatibilityCache,
  markRuntimeEnvironmentCompatible
} from '@/runtime/rpc/compatibility/runtime-compatibility-cache'
import { useAppStore } from '@/store/index'
import { makeStructuredChatTab } from '@/store/slices/tabs/tab-group.test-fixture'
import { STRUCTURED_AGENT_SESSION_REGENERATE_NAME_RUNTIME_CAPABILITY } from '../../../../shared/agent-session/capabilities/structured-agent-session-surface-capabilities'
import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type { AgentSessionConversationName } from '../../../../shared/agent-session/agent-session-wire'
import { BOTS_SHARE_WORKSPACES_CAPABILITY } from '../../../../shared/bot-runtime-capabilities'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import {
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { ORCHESTRATION_WORKER_KEEP_OPEN_RUNTIME_CAPABILITY } from '../../../../shared/orchestration/orchestration-runtime-capabilities'
import type { RuntimeCapability } from '../../../../shared/remote-runtime/protocol/protocol-version'
import type { RuntimeStatus } from '../../../../shared/remote-runtime/session-graph/runtime-session-contracts'

type FakeFeed = {
  ready: boolean
  names: Map<string, AgentSessionConversationName>
  activeIds: Set<string>
  listeners: Set<() => void>
  getNamingSnapshot: () => Map<string, AgentSessionConversationName>
  getNamingActive: (sessionId: string) => boolean | null
  activate: () => () => void
  subscribeSession: (sessionId: string, listener: () => void) => () => void
  emit: () => void
}

const mocks = vi.hoisted(() => {
  const bots: Bot[] = []
  return {
    toastInfo: vi.fn(),
    toastError: vi.fn(),
    toastSuccess: vi.fn(),
    callRuntimeRpc: vi.fn(),
    bots,
    feeds: new Map<string, FakeFeed>()
  }
})

vi.mock('sonner', () => ({
  toast: { info: mocks.toastInfo, error: mocks.toastError, success: mocks.toastSuccess }
}))

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (...args: unknown[]) => mocks.callRuntimeRpc(...args)
}))

vi.mock('@/components/bots/bot-workspace', () => ({
  useWorkspaceAgents: () => mocks.bots
}))

vi.mock('@/lib/bot-catalog', () => ({
  readBots: () => mocks.bots
}))

vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => vi.fn(async () => false)
}))

vi.mock('@/lib/agent-session/chat-deletion/orca-chat-delete', () => ({
  useDeleteOrcaChat: () => vi.fn(async () => false)
}))

vi.mock('@/runtime/native-chat/status/structured-agent-session-status-feed', async (orig) => {
  const actual = await orig<Record<string, unknown>>()
  return {
    ...actual,
    getStructuredAgentSessionStatusFeed: (target: { kind: string; environmentId?: string }) => {
      const key = target.kind === 'local' ? 'local' : `environment:${target.environmentId}`
      let feed = mocks.feeds.get(key)
      if (!feed) {
        const names = new Map<string, AgentSessionConversationName>()
        const activeIds = new Set<string>()
        const listeners = new Set<() => void>()
        const created: FakeFeed = {
          ready: true,
          names,
          activeIds,
          listeners,
          getNamingSnapshot: () => names,
          getNamingActive: (sessionId: string) => (created.ready ? activeIds.has(sessionId) : null),
          activate: () => () => {},
          subscribeSession: (_sessionId: string, listener: () => void) => {
            listeners.add(listener)
            return () => listeners.delete(listener)
          },
          emit: () => {
            for (const listener of listeners) {
              listener()
            }
          }
        }
        feed = created
        mocks.feeds.set(key, feed)
      }
      return feed
    }
  }
})

import { MinimalSidebarBotChatContextMenu } from './MinimalSidebarBotMenus'
import { MinimalSidebarSessionContextMenu } from './MinimalSidebarContextMenus'
import {
  minimalSidebarRowToRegenerateSource,
  regenerateChatTitle,
  resolveRegenerateTitleTarget
} from './minimal-sidebar-regenerate-title'
import type { MinimalSidebarRow } from './minimal-sidebar-types'
import { useMinimalSidebarSessionActions } from './use-minimal-sidebar-session-actions'

const NOOP = (): void => {}

function makeSessionRow(
  overrides: Partial<MinimalSidebarRow> = {},
  targetOverrides: Partial<Extract<MinimalSidebarRow['target'], { kind: 'session' }>> = {}
): MinimalSidebarRow {
  const hostId: ExecutionHostId = targetOverrides.hostId ?? 'local'
  const sessionId =
    targetOverrides.sessionId === undefined ? 'sess-wt-1' : targetOverrides.sessionId
  return {
    id: `session:${hostId}\u0000${sessionId ?? 'pty'}`,
    kind: 'session',
    botKey: null,
    botName: null,
    hostId,
    hostLabel: 'Local',
    title: 'Initial prompt seed',
    summary: '',
    status: 'idle',
    unread: false,
    lastActivityAt: 1_000,
    repoName: 'Orca',
    branch: 'feat',
    path: '/work/orca',
    selected: false,
    sessionId,
    target: {
      kind: 'session',
      worktreeId: 'repo::feat',
      hostId,
      tabId: 'tab-wt-1',
      paneKey: sessionId ? chatPaneKey(sessionId) : 'pty:main',
      sessionId,
      isStructuredChat: true,
      ...targetOverrides
    },
    ...overrides
  }
}

function makeBotTopicRow(
  bot: Bot,
  chatOverrides: Partial<BotChatTreeChat> = {},
  rowOverrides: Partial<MinimalSidebarRow> = {}
): MinimalSidebarRow {
  const chat: BotChatTreeChat = {
    chatId: 'topic-sess-1',
    title: 'Topic seed',
    origin: 'side',
    live: 'idle',
    lastActiveAt: 1_000,
    unread: false,
    closed: false,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0,
    ...chatOverrides
  }
  return {
    id: `chat:${bot.hostId}:${bot.id}:${chat.chatId}`,
    kind: 'chat',
    origin: chat.origin,
    isHomeChat: chat.origin === 'home' && !chat.closed,
    isTopicChat: chat.origin !== 'home',
    botKey: `${bot.hostId}:${bot.id}`,
    botId: bot.id,
    botName: bot.name,
    hostId: bot.hostId,
    hostLabel: 'Local',
    title: chat.title,
    summary: '',
    status: 'idle',
    unread: false,
    lastActivityAt: 1_000,
    repoName: '',
    branch: '',
    path: '/bots/nova',
    selected: false,
    target: { kind: 'chat', bot, chat },
    ...rowOverrides
  }
}

function feedFor(key: string): FakeFeed {
  let feed = mocks.feeds.get(key)
  if (!feed) {
    const names = new Map<string, AgentSessionConversationName>()
    const activeIds = new Set<string>()
    const listeners = new Set<() => void>()
    const created: FakeFeed = {
      ready: true,
      names,
      activeIds,
      listeners,
      getNamingSnapshot: () => names,
      getNamingActive: (id: string) => (created.ready ? activeIds.has(id) : null),
      activate: () => () => {},
      subscribeSession: (_id: string, listener: () => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      emit: () => {
        for (const listener of listeners) {
          listener()
        }
      }
    }
    feed = created
    mocks.feeds.set(key, feed)
  }
  return feed
}

function localFeed(): FakeFeed {
  return feedFor('local')
}

function makeRuntimeStatus(
  runtimeId: string,
  capabilities: readonly RuntimeCapability[]
): RuntimeStatus {
  return {
    runtimeId,
    rendererGraphEpoch: 1,
    graphStatus: 'ready',
    authoritativeWindowId: 1,
    liveTabCount: 0,
    liveLeafCount: 0,
    capabilities: [...capabilities]
  }
}

function makeSessionHandlers(
  onRegenerateSessionTitle?: (row: MinimalSidebarRow) => void | Promise<unknown>
) {
  return {
    onRenameSession: NOOP,
    ...(onRegenerateSessionTitle ? { onRegenerateSessionTitle } : {}),
    onSettleRow: NOOP,
    onRestoreRow: NOOP,
    onTogglePinSession: NOOP,
    onCopyText: NOOP,
    onCloseSessionTab: NOOP,
    onDeleteSession: NOOP,
    onDeleteSessionBranch: NOOP
  }
}

function makeBotHandlers(
  onRegenerateSessionTitle?: (row: MinimalSidebarRow) => void | Promise<unknown>
) {
  return {
    onRenameSession: NOOP,
    ...(onRegenerateSessionTitle ? { onRegenerateSessionTitle } : {}),
    onSettleRow: NOOP,
    onRestoreRow: NOOP,
    onCopyText: NOOP,
    onDeleteSession: NOOP,
    onMarkHomeChatRead: NOOP
  }
}

function openSessionMenu(row: MinimalSidebarRow, label: string, handlers = makeSessionHandlers()) {
  const view = render(
    <MinimalSidebarSessionContextMenu row={row} handlers={handlers}>
      <button type="button">{label}</button>
    </MinimalSidebarSessionContextMenu>
  )
  fireEvent.contextMenu(screen.getByText(label))
  return view
}

function openBotMenu(row: MinimalSidebarRow, label: string, handlers = makeBotHandlers()) {
  const view = render(
    <MinimalSidebarBotChatContextMenu row={row} handlers={handlers}>
      <button type="button">{label}</button>
    </MinimalSidebarBotChatContextMenu>
  )
  fireEvent.contextMenu(screen.getByText(label))
  return view
}

function setupRemoteHost(envId: string, capabilities: readonly RuntimeCapability[], online = true) {
  const status = makeRuntimeStatus(`rt-${envId}`, capabilities)
  markRuntimeEnvironmentCompatible(envId, status)
  useAppStore
    .getState()
    .setRuntimeEnvironmentStatus(envId, { status: online ? status : null, checkedAt: 1_000 })
  feedFor(`environment:${envId}`).ready = true
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function unmountMenu(view: { unmount: () => void }): Promise<void> {
  view.unmount()
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0))
  })
}

describe('minimal-sidebar regenerate title eligibility and menu integration', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.bots = []
    mocks.feeds.clear()
    clearRuntimeCompatibilityCache()
    setLocalRuntimeCapabilitiesForTests([
      STRUCTURED_AGENT_SESSION_REGENERATE_NAME_RUNTIME_CAPABILITY
    ])
    useAppStore.setState(useAppStore.getInitialState())
  })

  afterEach(() => {
    cleanup()
    setLocalRuntimeCapabilitiesForTests(null)
    useAppStore.setState(useAppStore.getInitialState())
  })

  it('CTO-Scenario non-locked-structured-chat-shows-regenerate-without-failure: worktree chat and non-Home bot topic show single Regenerate title without failure, invoke agentSession.regenerateName without release, and handle accepted true/false and active state', async () => {
    const wtTab = makeStructuredChatTab({
      id: 'tab-wt-1',
      worktreeId: 'repo::feat',
      entityId: 'sess-wt-1',
      executionHostId: 'local'
    })
    useAppStore.setState({ unifiedTabsByWorktree: { 'repo::feat': [wtTab] } })

    const sessionRow = makeSessionRow()
    const { result: actions } = renderHook(() =>
      useMinimalSidebarSessionActions({
        onMarkSessionDeleted: NOOP,
        promptRename: async () => null
      })
    )
    const sessionHandlers = makeSessionHandlers(actions.current.handleRegenerateSessionTitle)

    mocks.callRuntimeRpc.mockResolvedValueOnce({ accepted: true })
    const sessionView = openSessionMenu(sessionRow, 'Open Session Menu', sessionHandlers)
    const regenItems = await screen.findAllByRole('menuitem', { name: 'Regenerate title' })
    expect(regenItems).toHaveLength(1)
    await act(async () => {
      fireEvent.click(regenItems[0]!)
      await Promise.resolve()
    })
    expect(mocks.callRuntimeRpc).toHaveBeenCalledTimes(1)
    expect(mocks.callRuntimeRpc).toHaveBeenCalledWith(
      { kind: 'local' },
      'agentSession.regenerateName',
      { sessionId: 'sess-wt-1' }
    )
    expect(mocks.toastInfo).toHaveBeenCalledWith('Title regeneration requested')
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    await unmountMenu(sessionView)

    // While naming is active, menu renders disabled in-progress item and refuses repeat call.
    localFeed().activeIds.add('sess-wt-1')
    localFeed().emit()
    const activeView = openSessionMenu(sessionRow, 'Open Active Menu', sessionHandlers)
    const busyItem = await screen.findByRole('menuitem', { name: 'Regenerating title…' })
    expect(busyItem.getAttribute('aria-disabled')).toBe('true')
    await act(async () => {
      expect(await actions.current.handleRegenerateSessionTitle(sessionRow)).toBe(false)
    })
    expect(mocks.callRuntimeRpc).toHaveBeenCalledTimes(1)
    await unmountMenu(activeView)
    localFeed().activeIds.clear()
    localFeed().emit()

    // Non-Home Bot Topic renders single item and handles accepted=false without throwing.
    const bot = makeTestBot({ id: 'bot-nova', hostId: 'local', chatSessionId: 'home-sess-1' })
    mocks.bots = [bot]
    const topicRow = makeBotTopicRow(bot, { chatId: 'topic-sess-1', origin: 'side' })
    mocks.callRuntimeRpc.mockResolvedValueOnce({ accepted: false })
    const botView = openBotMenu(
      topicRow,
      'Open Topic Menu',
      makeBotHandlers(actions.current.handleRegenerateSessionTitle)
    )
    const topicRegenItems = await screen.findAllByRole('menuitem', { name: 'Regenerate title' })
    expect(topicRegenItems).toHaveLength(1)
    await act(async () => {
      fireEvent.click(topicRegenItems[0]!)
      await Promise.resolve()
    })
    expect(mocks.callRuntimeRpc).toHaveBeenLastCalledWith(
      { kind: 'local' },
      'agentSession.regenerateName',
      { sessionId: 'topic-sess-1' }
    )
    expect(mocks.toastInfo).toHaveBeenLastCalledWith("Couldn't request title regeneration")
    expect(
      mocks.callRuntimeRpc.mock.calls.some(([, method]) => method === 'agentSession.rename')
    ).toBe(false)
    await unmountMenu(botView)

    // Folder structured session and closed structured session are also eligible without failure.
    const folderRow = makeSessionRow(
      {},
      { worktreeId: 'folder:fw-notes', tabId: 'tab-folder-1', sessionId: 'sess-folder-1' }
    )
    const closedStructuredRow: MinimalSidebarRow = {
      ...sessionRow,
      id: 'closed:sess-closed-1',
      kind: 'closed_session',
      sessionId: 'sess-closed-1',
      target: {
        kind: 'closed_session',
        sessionId: 'sess-closed-1',
        workspaceId: 'repo::feat',
        hostId: 'local',
        isStructuredChat: true
      }
    }
    expect(
      resolveRegenerateTitleTarget(
        minimalSidebarRowToRegenerateSource(folderRow),
        useAppStore.getState(),
        []
      )
    ).toMatchObject({ sessionId: 'sess-folder-1', target: { kind: 'local' } })
    expect(
      resolveRegenerateTitleTarget(
        minimalSidebarRowToRegenerateSource(closedStructuredRow),
        useAppStore.getState(),
        []
      )
    ).toMatchObject({ sessionId: 'sess-closed-1', target: { kind: 'local' } })

    // Rejected RPC never throws an uncaught error and keeps existing title messaging.
    mocks.callRuntimeRpc.mockRejectedValueOnce(new Error('host busy'))
    await expect(
      regenerateChatTitle({ kind: 'local' }, 'sess-wt-1', (_k, fallback) => fallback)
    ).resolves.toBe(false)
  })

  it('CTO-Scenario home-worker-user-locked-and-terminal-hide-regenerate: hides entry for own/teammate Home, Worker, user-locked, legacy customLabel, terminal/PTY, unsupported/offline/SSH hosts', async () => {
    const bot = makeTestBot({
      id: 'bot-nova',
      hostId: 'local',
      chatSessionId: 'home-owner-1',
      shares: [
        {
          kind: 'account',
          shareId: 'share-1',
          accountId: 'teammate-1',
          name: 'Alex',
          email: 'alex@example.com',
          addedAt: 1,
          acceptedAt: 2,
          homeSessionId: 'home-teammate-1'
        }
      ]
    })
    mocks.bots = [bot]

    // 1. Own Bot Home & Teammate Home (both chat rows and session rows).
    const ownHomeRow = makeBotTopicRow(bot, { chatId: 'home-owner-1', origin: 'home' })
    const teammateHomeRow = makeBotTopicRow(bot, {
      chatId: 'home-teammate-1',
      origin: 'side',
      homeOf: 'Alex'
    })
    const terminalAutomationRow = makeBotTopicRow(bot, {
      chatId: 'auto-run-1',
      origin: 'automation',
      run: { automationId: 'a1', runId: 'r1' }
    })
    expect(minimalSidebarRowToRegenerateSource(ownHomeRow)).toBeNull()
    expect(minimalSidebarRowToRegenerateSource(teammateHomeRow)).toBeNull()
    expect(minimalSidebarRowToRegenerateSource(terminalAutomationRow)).toBeNull()
    expect(
      resolveRegenerateTitleTarget(
        { worktreeId: 'folder:fw-1', sessionId: 'home-teammate-1' },
        useAppStore.getState(),
        [bot]
      )
    ).toBeNull()

    // 2. Worker session (orchestration context in store).
    const workerPaneKey = chatPaneKey('worker-sess-1')
    useAppStore.setState({
      runtimeAgentOrchestrationByPaneKey: {
        [workerPaneKey]: { taskId: 't1', dispatchId: 'd1' }
      }
    })
    const workerRow = makeSessionRow({}, { sessionId: 'worker-sess-1', paneKey: workerPaneKey })
    expect(
      resolveRegenerateTitleTarget(
        minimalSidebarRowToRegenerateSource(workerRow),
        useAppStore.getState(),
        [bot]
      )
    ).toBeNull()

    // 3. Plain terminal / PTY session (open & closed).
    const ptyRow = makeSessionRow({}, { isStructuredChat: false, sessionId: 'pty-1' })
    const closedPtyRow: MinimalSidebarRow = {
      ...ptyRow,
      kind: 'closed_session',
      target: {
        kind: 'closed_session',
        sessionId: 'pty-closed-1',
        workspaceId: 'repo::feat',
        hostId: 'local',
        isStructuredChat: false
      }
    }
    expect(minimalSidebarRowToRegenerateSource(ptyRow)).toBeNull()
    expect(minimalSidebarRowToRegenerateSource(closedPtyRow)).toBeNull()

    // 4. SSH host session has no structured runtime target.
    const sshRow = makeSessionRow(
      { hostId: 'ssh:prod' },
      { hostId: 'ssh:prod', sessionId: 'ssh-s1' }
    )
    expect(
      resolveRegenerateTitleTarget(
        minimalSidebarRowToRegenerateSource(sshRow),
        useAppStore.getState(),
        [bot]
      )
    ).toBeNull()

    // 5. Legacy customLabel on open tab hides regenerate.
    const customTab = makeStructuredChatTab({
      id: 'tab-custom',
      worktreeId: 'repo::feat',
      entityId: 'sess-custom-1',
      customLabel: 'Manual alias',
      executionHostId: 'local'
    })
    useAppStore.setState({ unifiedTabsByWorktree: { 'repo::feat': [customTab] } })
    const customRow = makeSessionRow({}, { tabId: 'tab-custom', sessionId: 'sess-custom-1' })
    expect(
      resolveRegenerateTitleTarget(
        minimalSidebarRowToRegenerateSource(customRow),
        useAppStore.getState(),
        [bot]
      )
    ).toBeNull()

    // 6. conversationNameSource === 'user' hides menu item in UI and blocks handler.
    const lockedRow = makeSessionRow({}, { tabId: 'tab-locked', sessionId: 'sess-locked-1' })
    localFeed().names.set('sess-locked-1', {
      sessionId: 'sess-locked-1',
      conversationName: 'User Locked Name',
      conversationNameSource: 'user'
    })
    const baseHandlers = makeSessionHandlers()
    const lockedView = openSessionMenu(lockedRow, 'Open Locked Menu', baseHandlers)
    expect(await screen.findByRole('menuitem', { name: 'Rename…' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    await unmountMenu(lockedView)

    // 7. Host without regenerate capability hides menu item.
    setLocalRuntimeCapabilitiesForTests([])
    const normalRow = makeSessionRow({}, { tabId: 'tab-ok', sessionId: 'sess-ok-1' })
    const unsupportedView = openSessionMenu(normalRow, 'Open Unsupported Menu', baseHandlers)
    expect(await screen.findByRole('menuitem', { name: 'Rename…' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    await unmountMenu(unsupportedView)

    // 8. Offline paired remote host hides menu item even when capability is proven supported & feed is ready.
    setupRemoteHost('mac', [STRUCTURED_AGENT_SESSION_REGENERATE_NAME_RUNTIME_CAPABILITY], false)
    const remoteRow = makeSessionRow(
      { hostId: 'runtime:mac' },
      { hostId: 'runtime:mac', tabId: 'tab-remote', sessionId: 'sess-remote-1' }
    )
    const offlineView = openSessionMenu(remoteRow, 'Open Offline Menu', baseHandlers)
    expect(await screen.findByRole('menuitem', { name: 'Rename…' })).toBeTruthy()
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    await unmountMenu(offlineView)
  })

  it('CTO-Scenario unready-feed-inflight-kept-worker-and-agent-share-guarded: hides while feed unready, while worker auto-close check is pending or kept, for agent-only shared topics, and disables immediately after click to prevent duplicate RPC', async () => {
    const { result: actions } = renderHook(() =>
      useMinimalSidebarSessionActions({
        onMarkSessionDeleted: NOOP,
        promptRename: async () => null
      })
    )
    const sessionHandlers = makeSessionHandlers(actions.current.handleRegenerateSessionTitle)
    const botHandlers = makeBotHandlers(actions.current.handleRegenerateSessionTitle)

    // B1: Keep-open worker check hides menu while pending and when kept=true, and reveals once confirmed null.
    setLocalRuntimeCapabilitiesForTests([
      STRUCTURED_AGENT_SESSION_REGENERATE_NAME_RUNTIME_CAPABILITY,
      ORCHESTRATION_WORKER_KEEP_OPEN_RUNTIME_CAPABILITY
    ])
    const keptDeferred = deferred<{ autoClose: { kept: true } | null }>()
    const clearDeferred = deferred<{ autoClose: null }>()
    mocks.callRuntimeRpc.mockImplementation(
      (_target, method: string, params: { sessionId?: string }) =>
        method === 'orchestration.workerAutoClose'
          ? params.sessionId === 'sess-kept-worker'
            ? keptDeferred.promise
            : clearDeferred.promise
          : Promise.resolve({ accepted: false })
    )

    const keptRow = makeSessionRow({}, { tabId: 'tab-kept', sessionId: 'sess-kept-worker' })
    const keptView = openSessionMenu(keptRow, 'Open Kept Worker', sessionHandlers)
    expect(await screen.findByRole('menuitem', { name: 'Rename…' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    await act(async () => {
      keptDeferred.resolve({ autoClose: { kept: true } })
      await Promise.resolve()
    })
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    await unmountMenu(keptView)

    const normalRow = makeSessionRow({}, { tabId: 'tab-clear', sessionId: 'sess-clear-1' })
    const clearView = openSessionMenu(normalRow, 'Open Clear Chat', sessionHandlers)
    expect(await screen.findByRole('menuitem', { name: 'Rename…' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    await act(async () => {
      clearDeferred.resolve({ autoClose: null })
      await Promise.resolve()
    })
    expect(await screen.findByRole('menuitem', { name: 'Regenerate title' })).toBeTruthy()
    await unmountMenu(clearView)

    // B2-a: Unready status feed (getNamingActive === null) hides entry and blocks invocation until first snapshot arrives.
    setLocalRuntimeCapabilitiesForTests([
      STRUCTURED_AGENT_SESSION_REGENERATE_NAME_RUNTIME_CAPABILITY
    ])
    mocks.callRuntimeRpc.mockReset()
    localFeed().ready = false
    const unreadyRow = makeSessionRow({}, { tabId: 'tab-unready', sessionId: 'sess-unready-1' })
    const unreadyView = openSessionMenu(unreadyRow, 'Open Unready Feed', sessionHandlers)
    expect(await screen.findByRole('menuitem', { name: 'Rename…' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    await act(async () => {
      expect(await actions.current.handleRegenerateSessionTitle(unreadyRow)).toBe(false)
    })
    expect(mocks.callRuntimeRpc).not.toHaveBeenCalled()
    await act(async () => {
      localFeed().ready = true
      localFeed().emit()
      await Promise.resolve()
    })
    expect(await screen.findByRole('menuitem', { name: 'Regenerate title' })).toBeTruthy()
    await unmountMenu(unreadyView)

    // User-locked session whose first naming snapshot arrives later stays hidden throughout.
    localFeed().ready = false
    const lateLockRow = makeSessionRow({}, { tabId: 'tab-latelock', sessionId: 'sess-latelock-1' })
    const lateLockView = openSessionMenu(lateLockRow, 'Open Late Lock', sessionHandlers)
    expect(await screen.findByRole('menuitem', { name: 'Rename…' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    await act(async () => {
      localFeed().names.set('sess-latelock-1', {
        sessionId: 'sess-latelock-1',
        conversationName: 'Manual Title',
        conversationNameSource: 'user'
      })
      localFeed().ready = true
      localFeed().emit()
      await Promise.resolve()
    })
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    await unmountMenu(lateLockView)

    // B2-b: First click enters pending/disabled immediately across reopens, blocks duplicate RPCs, and clears via feed or bounded timeout.
    const regenDeferred = deferred<{ accepted: boolean }>()
    mocks.callRuntimeRpc.mockImplementationOnce(() => regenDeferred.promise)
    const inflightRow = makeSessionRow({}, { tabId: 'tab-inflight', sessionId: 'sess-inflight-1' })
    const inflightView = openSessionMenu(inflightRow, 'Open Inflight', sessionHandlers)
    const firstItem = await screen.findByRole('menuitem', { name: 'Regenerate title' })
    act(() => {
      fireEvent.click(firstItem)
    })
    await act(async () => {
      expect(await actions.current.handleRegenerateSessionTitle(inflightRow)).toBe(false)
    })
    expect(mocks.callRuntimeRpc).toHaveBeenCalledTimes(1)
    await unmountMenu(inflightView)

    await act(async () => {
      regenDeferred.resolve({ accepted: true })
      await Promise.resolve()
    })
    const reopenView = openSessionMenu(inflightRow, 'Reopen Pending', sessionHandlers)
    const disabledReopen = await screen.findByRole('menuitem', { name: 'Regenerate title' })
    expect(disabledReopen.getAttribute('aria-disabled')).toBe('true')
    await act(async () => {
      expect(await actions.current.handleRegenerateSessionTitle(inflightRow)).toBe(false)
    })
    expect(mocks.callRuntimeRpc).toHaveBeenCalledTimes(1)
    await act(async () => {
      localFeed().activeIds.add('sess-inflight-1')
      localFeed().emit()
      await Promise.resolve()
    })
    const hostActiveItem = await screen.findByRole('menuitem', { name: 'Regenerating title…' })
    expect(hostActiveItem.getAttribute('aria-disabled')).toBe('true')
    await act(async () => {
      localFeed().activeIds.delete('sess-inflight-1')
      localFeed().names.set('sess-inflight-1', {
        sessionId: 'sess-inflight-1',
        conversationName: 'Generated title'
      })
      localFeed().emit()
      await Promise.resolve()
    })
    const reenabledItem = await screen.findByRole('menuitem', { name: 'Regenerate title' })
    expect(reenabledItem.getAttribute('aria-disabled')).not.toBe('true')
    await unmountMenu(reopenView)

    // Silent-exit safety timeout (empty/image-only chat): accepted=true without feed update clears after bounded timeout.
    vi.useFakeTimers()
    try {
      mocks.callRuntimeRpc.mockResolvedValueOnce({ accepted: true })
      const silentRow = makeSessionRow({}, { tabId: 'tab-silent', sessionId: 'sess-silent-1' })
      await act(async () => {
        expect(await actions.current.handleRegenerateSessionTitle(silentRow)).toBe(true)
      })
      expect(await actions.current.handleRegenerateSessionTitle(silentRow)).toBe(false)
      await act(async () => {
        vi.advanceTimersByTime(10_000)
        await Promise.resolve()
      })
      mocks.callRuntimeRpc.mockResolvedValueOnce({ accepted: false })
      await act(async () => {
        expect(await actions.current.handleRegenerateSessionTitle(silentRow)).toBe(false)
      })
      expect(mocks.callRuntimeRpc).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }

    // B3: Agent-only shared bot Topic (no Workspace Access) hides entry and blocks invocation;
    // workspace-tier shared bot Topic shows entry for non-Home topic.
    setupRemoteHost('share-only', [STRUCTURED_AGENT_SESSION_REGENERATE_NAME_RUNTIME_CAPABILITY])
    const agentOnlyBot = stampBotHostEntries(toRuntimeExecutionHostId('share-only'), [
      makeTestBot({
        id: 'bot-shared-only',
        chatSessionId: 'share-only-home',
        shareViewer: {
          accountId: 'acct-tm',
          ownerName: 'Sam',
          ownerHomeSessionId: 'share-only-owner-home',
          teammates: []
        }
      })
    ])[0]!
    const agentOnlyTopicRow = makeBotTopicRow(agentOnlyBot, {
      chatId: 'share-only-topic-1',
      origin: 'side'
    })
    const agentOnlyView = openBotMenu(agentOnlyTopicRow, 'Open Agent-Only Share', botHandlers)
    expect(await screen.findByRole('menuitem', { name: 'Rename…' })).toBeTruthy()
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    const rpcCountBeforeAgentOnly = mocks.callRuntimeRpc.mock.calls.length
    await act(async () => {
      expect(await actions.current.handleRegenerateSessionTitle(agentOnlyTopicRow)).toBe(false)
    })
    expect(mocks.callRuntimeRpc).toHaveBeenCalledTimes(rpcCountBeforeAgentOnly)
    await unmountMenu(agentOnlyView)

    setupRemoteHost('share-ws', [
      STRUCTURED_AGENT_SESSION_REGENERATE_NAME_RUNTIME_CAPABILITY,
      BOTS_SHARE_WORKSPACES_CAPABILITY
    ])
    const wsSharedBot = stampBotHostEntries(toRuntimeExecutionHostId('share-ws'), [
      makeTestBot({
        id: 'bot-shared-ws',
        chatSessionId: 'share-ws-home',
        shareViewer: {
          accountId: 'acct-tm',
          ownerName: 'Sam',
          ownerHomeSessionId: 'share-ws-owner-home',
          teammates: []
        }
      })
    ])[0]!
    const wsSharedTopicRow = makeBotTopicRow(wsSharedBot, {
      chatId: 'share-ws-topic-1',
      origin: 'side'
    })
    const wsSharedView = openBotMenu(wsSharedTopicRow, 'Open Workspace Share', botHandlers)
    expect(await screen.findByRole('menuitem', { name: 'Regenerate title' })).toBeTruthy()
    await unmountMenu(wsSharedView)
  })

  it('CTO-Scenario resolved-idle-non-worker-chat-requests-once-with-truthful-copy: requests once with truthful copy for accepted, rejected, and transport-error outcomes', async () => {
    setLocalRuntimeCapabilitiesForTests([
      STRUCTURED_AGENT_SESSION_REGENERATE_NAME_RUNTIME_CAPABILITY,
      ORCHESTRATION_WORKER_KEEP_OPEN_RUNTIME_CAPABILITY
    ])
    const { result: actions } = renderHook(() =>
      useMinimalSidebarSessionActions({
        onMarkSessionDeleted: NOOP,
        promptRename: async () => null
      })
    )
    const sessionHandlers = makeSessionHandlers(actions.current.handleRegenerateSessionTitle)
    mocks.callRuntimeRpc.mockImplementation((_target, method: string) =>
      method === 'orchestration.workerAutoClose'
        ? Promise.resolve({ autoClose: null })
        : Promise.resolve({ accepted: true })
    )
    const row = makeSessionRow({}, { tabId: 'tab-truth', sessionId: 'sess-truth-1' })
    const view = openSessionMenu(row, 'Open Truthful Copy', sessionHandlers)
    const item = await screen.findByRole('menuitem', { name: 'Regenerate title' })
    await act(async () => {
      fireEvent.click(item)
      await Promise.resolve()
    })
    const regenCalls = mocks.callRuntimeRpc.mock.calls.filter(
      ([, method]) => method === 'agentSession.regenerateName'
    )
    expect(regenCalls).toHaveLength(1)
    expect(mocks.toastInfo).toHaveBeenLastCalledWith('Title regeneration requested')
    await unmountMenu(view)

    localFeed().activeIds.add('sess-truth-1')
    localFeed().emit()
    localFeed().activeIds.delete('sess-truth-1')
    localFeed().emit()

    mocks.callRuntimeRpc.mockResolvedValueOnce({ accepted: false })
    expect(
      await regenerateChatTitle({ kind: 'local' }, 'sess-truth-2', (_k, fallback) => fallback)
    ).toBe(false)
    expect(mocks.toastInfo).toHaveBeenLastCalledWith("Couldn't request title regeneration")

    mocks.callRuntimeRpc.mockRejectedValueOnce(new Error('connection dropped'))
    expect(
      await regenerateChatTitle({ kind: 'local' }, 'sess-truth-3', (_k, fallback) => fallback)
    ).toBe(false)
    expect(mocks.toastInfo).toHaveBeenLastCalledWith("Couldn't request title regeneration")
  })
})
