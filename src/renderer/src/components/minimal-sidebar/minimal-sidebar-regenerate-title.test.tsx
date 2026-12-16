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
  const feeds = new Map<string, FakeFeed>()
  const getFeed = (key: string): FakeFeed => {
    let feed = feeds.get(key)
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
        emit: () => listeners.forEach((listener) => listener())
      }
      feed = created
      feeds.set(key, feed)
    }
    return feed
  }
  return {
    toastInfo: vi.fn(),
    toastError: vi.fn(),
    toastSuccess: vi.fn(),
    callRuntimeRpc: vi.fn(),
    bots,
    feeds,
    getFeed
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
    getStructuredAgentSessionStatusFeed: (target: { kind: string; environmentId?: string }) =>
      mocks.getFeed(target.kind === 'local' ? 'local' : `environment:${target.environmentId}`)
  }
})

import { useNativeChatNamingFailure } from '@/components/tab-bar/session-actions/use-native-chat-naming-failure'
import { MinimalSidebarBotChatContextMenu } from './MinimalSidebarBotMenus'
import { MinimalSidebarSessionContextMenu } from './MinimalSidebarContextMenus'
import {
  minimalSidebarRowToRegenerateSource,
  REGENERATE_TITLE_OUTCOME_TIMEOUT_MS,
  regenerateChatTitle,
  resetChatTitleRegenerateInFlightForTests,
  resolveRegenerateTitleTarget,
  useStructuredChatRegenerateTitle
} from './minimal-sidebar-regenerate-title'
import type { MinimalSidebarRow } from './minimal-sidebar-types'
import { useMinimalSidebarSessionActions } from './use-minimal-sidebar-session-actions'

const NOOP = (): void => {}
const BASE_ROW = {
  hostLabel: 'Local',
  summary: '',
  status: 'idle' as const,
  unread: false,
  lastActivityAt: 1_000,
  selected: false
}
const BASE_HANDLERS = {
  onRenameSession: NOOP,
  onMarkRowRead: NOOP,
  onMarkRowUnread: NOOP,
  onSettleRow: NOOP,
  onRestoreRow: NOOP,
  onCopyText: NOOP,
  onDeleteSession: NOOP
}

function makeSessionRow(
  overrides: Partial<MinimalSidebarRow> = {},
  targetOverrides: Partial<Extract<MinimalSidebarRow['target'], { kind: 'session' }>> = {}
): MinimalSidebarRow {
  const hostId: ExecutionHostId = targetOverrides.hostId ?? 'local'
  const sessionId =
    targetOverrides.sessionId === undefined ? 'sess-wt-1' : targetOverrides.sessionId
  return {
    ...BASE_ROW,
    id: `session:${hostId}\u0000${sessionId ?? 'pty'}`,
    kind: 'session',
    botKey: null,
    botName: null,
    hostId,
    title: 'Initial prompt seed',
    repoName: 'Orca',
    branch: 'feat',
    path: '/work/orca',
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
    ...BASE_ROW,
    id: `chat:${bot.hostId}:${bot.id}:${chat.chatId}`,
    kind: 'chat',
    origin: chat.origin,
    isHomeChat: chat.origin === 'home' && !chat.closed,
    isTopicChat: chat.origin !== 'home',
    botKey: `${bot.hostId}:${bot.id}`,
    botId: bot.id,
    botName: bot.name,
    hostId: bot.hostId,
    title: chat.title,
    repoName: '',
    branch: '',
    path: '/bots/nova',
    target: { kind: 'chat', bot, chat },
    ...rowOverrides
  }
}

const feedFor = (key: string): FakeFeed => mocks.getFeed(key)
const localFeed = (): FakeFeed => feedFor('local')
type RegenFn = (row: MinimalSidebarRow) => void | Promise<unknown>
const makeSessionHandlers = (onRegenerateSessionTitle?: RegenFn) => ({
  ...BASE_HANDLERS,
  ...(onRegenerateSessionTitle ? { onRegenerateSessionTitle } : {}),
  onTogglePinSession: NOOP,
  onCloseSessionTab: NOOP,
  onDeleteSessionBranch: NOOP
})
const makeBotHandlers = (onRegenerateSessionTitle?: RegenFn) => ({
  ...BASE_HANDLERS,
  ...(onRegenerateSessionTitle ? { onRegenerateSessionTitle } : {})
})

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
  const status: RuntimeStatus = {
    runtimeId: `rt-${envId}`,
    rendererGraphEpoch: 1,
    graphStatus: 'ready',
    authoritativeWindowId: 1,
    liveTabCount: 0,
    liveLeafCount: 0,
    capabilities: [...capabilities]
  }
  markRuntimeEnvironmentCompatible(envId, status)
  useAppStore
    .getState()
    .setRuntimeEnvironmentStatus(envId, { status: online ? status : null, checkedAt: 1_000 })
  feedFor(`environment:${envId}`).ready = true
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

const flush = () => act(async () => void (await Promise.resolve()))
const advance = (ms: number) =>
  act(async () => {
    vi.advanceTimersByTime(ms)
    await Promise.resolve()
  })
const resolveDeferred = async <T,>(d: { resolve: (v: T) => void }, v: T) => {
  await act(async () => {
    d.resolve(v)
    await Promise.resolve()
  })
}
const mountLockPair = (sessionId: string, executionHostId: ExecutionHostId) => {
  const fail = { sessionId, executionHostId, error: { message: 'failed', failedAt: 100 } }
  const fallbackOwner = executionHostId === 'local' ? undefined : executionHostId
  return renderHook(() => ({
    menu: useStructuredChatRegenerateTitle({ worktreeId: 'repo::feat', sessionId, fallbackOwner }),
    failure: useNativeChatNamingFailure(fail)
  }))
}
const lockPair = (r: {
  current: { menu: { disabled: boolean }; failure: { regenerating: boolean } | null }
}) => [r.current.menu.disabled, r.current.failure?.regenerating]
const resolveRow = (row: MinimalSidebarRow, bots: readonly Bot[] = []) =>
  resolveRegenerateTitleTarget(
    minimalSidebarRowToRegenerateSource(row),
    useAppStore.getState(),
    bots
  )
const renderActions = () =>
  renderHook(() =>
    useMinimalSidebarSessionActions({
      onMarkSessionDeleted: NOOP,
      promptRename: async () => null
    })
  ).result
const makeClosedRow = (sessionId: string, isStructuredChat: boolean): MinimalSidebarRow => ({
  ...makeSessionRow(),
  id: `closed:${sessionId}`,
  kind: 'closed_session',
  sessionId,
  target: {
    kind: 'closed_session',
    sessionId,
    workspaceId: 'repo::feat',
    hostId: 'local',
    isStructuredChat
  }
})
const makeSharedBot = (envId: string, id: string) =>
  stampBotHostEntries(toRuntimeExecutionHostId(envId), [
    makeTestBot({
      id,
      chatSessionId: `${envId}-home`,
      shareViewer: {
        accountId: 'acct-tm',
        ownerName: 'Sam',
        ownerHomeSessionId: `${envId}-owner-home`,
        teammates: []
      }
    })
  ])[0]!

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
    resetChatTitleRegenerateInFlightForTests()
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
    const actions = renderActions()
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
    expect(resolveRow(folderRow)).toMatchObject({
      sessionId: 'sess-folder-1',
      target: { kind: 'local' }
    })
    expect(resolveRow(makeClosedRow('sess-closed-1', true))).toMatchObject({
      sessionId: 'sess-closed-1',
      target: { kind: 'local' }
    })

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
    expect(resolveRow(workerRow, [bot])).toBeNull()

    // 3. Plain terminal / PTY session (open & closed).
    expect(
      minimalSidebarRowToRegenerateSource(
        makeSessionRow({}, { isStructuredChat: false, sessionId: 'pty-1' })
      )
    ).toBeNull()
    expect(minimalSidebarRowToRegenerateSource(makeClosedRow('pty-closed-1', false))).toBeNull()

    // 4. SSH host session has no structured runtime target.
    expect(
      resolveRow(
        makeSessionRow({ hostId: 'ssh:prod' }, { hostId: 'ssh:prod', sessionId: 'ssh-s1' }),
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
    expect(
      resolveRow(makeSessionRow({}, { tabId: 'tab-custom', sessionId: 'sess-custom-1' }), [bot])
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
    await flush()
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    await unmountMenu(offlineView)
  })

  it('CTO-Scenario unready-feed-inflight-kept-worker-and-agent-share-guarded: hides while feed unready, while worker auto-close check is pending or kept, for agent-only shared topics, and disables immediately after click to prevent duplicate RPC', async () => {
    const actions = renderActions()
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

    const regenItem = () => screen.queryByRole('menuitem', { name: 'Regenerate title' })
    const keptRow = makeSessionRow({}, { tabId: 'tab-kept', sessionId: 'sess-kept-worker' })
    const keptView = openSessionMenu(keptRow, 'Open Kept Worker', sessionHandlers)
    expect(await screen.findByRole('menuitem', { name: 'Rename…' })).toBeTruthy()
    expect(regenItem()).toBeNull()
    await resolveDeferred(keptDeferred, { autoClose: { kept: true } })
    expect(regenItem()).toBeNull()
    await unmountMenu(keptView)

    const normalRow = makeSessionRow({}, { tabId: 'tab-clear', sessionId: 'sess-clear-1' })
    const clearView = openSessionMenu(normalRow, 'Open Clear Chat', sessionHandlers)
    expect(await screen.findByRole('menuitem', { name: 'Rename…' })).toBeTruthy()
    expect(regenItem()).toBeNull()
    await resolveDeferred(clearDeferred, { autoClose: null })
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
    expect(regenItem()).toBeNull()
    await act(async () =>
      expect(await actions.current.handleRegenerateSessionTitle(unreadyRow)).toBe(false)
    )
    expect(mocks.callRuntimeRpc).not.toHaveBeenCalled()
    act(() => ((localFeed().ready = true), localFeed().emit()))
    await flush()
    expect(await screen.findByRole('menuitem', { name: 'Regenerate title' })).toBeTruthy()
    await unmountMenu(unreadyView)

    // User-locked session whose first naming snapshot arrives later stays hidden throughout.
    localFeed().ready = false
    const lateLockRow = makeSessionRow({}, { tabId: 'tab-latelock', sessionId: 'sess-latelock-1' })
    const lateLockView = openSessionMenu(lateLockRow, 'Open Late Lock', sessionHandlers)
    expect(await screen.findByRole('menuitem', { name: 'Rename…' })).toBeTruthy()
    expect(regenItem()).toBeNull()
    act(() => {
      localFeed().names.set('sess-latelock-1', {
        sessionId: 'sess-latelock-1',
        conversationName: 'Manual Title',
        conversationNameSource: 'user'
      })
      localFeed().ready = true
      localFeed().emit()
    })
    await flush()
    expect(regenItem()).toBeNull()
    await unmountMenu(lateLockView)

    // B2-b: First click enters pending/disabled immediately across reopens, blocks duplicate RPCs, and clears via feed.
    const regenDeferred = deferred<{ accepted: boolean }>()
    mocks.callRuntimeRpc.mockImplementationOnce(() => regenDeferred.promise)
    const inflightRow = makeSessionRow({}, { tabId: 'tab-inflight', sessionId: 'sess-inflight-1' })
    const inflightView = openSessionMenu(inflightRow, 'Open Inflight', sessionHandlers)
    const firstItem = await screen.findByRole('menuitem', { name: 'Regenerate title' })
    act(() => fireEvent.click(firstItem))
    await act(async () =>
      expect(await actions.current.handleRegenerateSessionTitle(inflightRow)).toBe(false)
    )
    expect(mocks.callRuntimeRpc).toHaveBeenCalledTimes(1)
    await unmountMenu(inflightView)

    await resolveDeferred(regenDeferred, { accepted: true })
    const reopenView = openSessionMenu(inflightRow, 'Reopen Pending', sessionHandlers)
    expect(
      (await screen.findByRole('menuitem', { name: 'Regenerate title' })).getAttribute(
        'aria-disabled'
      )
    ).toBe('true')
    await act(async () =>
      expect(await actions.current.handleRegenerateSessionTitle(inflightRow)).toBe(false)
    )
    expect(mocks.callRuntimeRpc).toHaveBeenCalledTimes(1)
    act(() => (localFeed().activeIds.add('sess-inflight-1'), localFeed().emit()))
    await flush()
    expect(
      (await screen.findByRole('menuitem', { name: 'Regenerating title…' })).getAttribute(
        'aria-disabled'
      )
    ).toBe('true')
    act(() => {
      localFeed().activeIds.delete('sess-inflight-1')
      localFeed().names.set('sess-inflight-1', {
        sessionId: 'sess-inflight-1',
        conversationName: 'Generated title'
      })
      localFeed().emit()
    })
    await flush()
    expect(
      (await screen.findByRole('menuitem', { name: 'Regenerate title' })).getAttribute(
        'aria-disabled'
      )
    ).not.toBe('true')
    await unmountMenu(reopenView)

    // B3: Agent-only shared bot Topic (no Workspace Access) hides entry and blocks invocation;
    // workspace-tier shared bot Topic shows entry for non-Home topic.
    setupRemoteHost('share-only', [STRUCTURED_AGENT_SESSION_REGENERATE_NAME_RUNTIME_CAPABILITY])
    const agentOnlyTopicRow = makeBotTopicRow(makeSharedBot('share-only', 'bot-shared-only'), {
      chatId: 'share-only-topic-1',
      origin: 'side'
    })
    const agentOnlyView = openBotMenu(agentOnlyTopicRow, 'Open Agent-Only Share', botHandlers)
    expect(await screen.findByRole('menuitem', { name: 'Rename…' })).toBeTruthy()
    await flush()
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
    const wsSharedTopicRow = makeBotTopicRow(makeSharedBot('share-ws', 'bot-shared-ws'), {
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
    const actions = renderActions()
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

  it('CTO-Scenario unsettled-rpc-stays-disabled-past-8s-and-failure-card-shares-pending-lock: slow paired RPC stays locked past 12s and syncs lock bidirectionally with useNativeChatNamingFailure without extra toast', async () => {
    vi.useFakeTimers()
    try {
      setupRemoteHost('slow-paired', [STRUCTURED_AGENT_SESSION_REGENERATE_NAME_RUNTIME_CAPABILITY])
      const hostId = toRuntimeExecutionHostId('slow-paired')
      const feed = feedFor('environment:slow-paired')
      const { result, unmount } = mountLockPair('sess-slow-1', hostId)
      await flush()
      expect(result.current.menu.visible).toBe(true)
      expect(lockPair(result)).toEqual([false, false])

      // Right-click triggers slow RPC: immediately locks both entries, stays locked at 12s while unsettled,
      // and starts the 65s outcome-timeout timer only after accepted=true.
      const slowRpc = deferred<{ accepted: boolean }>()
      mocks.callRuntimeRpc.mockImplementationOnce(() => slowRpc.promise)
      act(() => void result.current.menu.regenerate())
      expect(lockPair(result)).toEqual([true, true])
      act(() => (result.current.failure?.regenerate(), void result.current.menu.regenerate()))
      expect(mocks.callRuntimeRpc).toHaveBeenCalledTimes(1)
      await advance(12_000)
      expect(lockPair(result)).toEqual([true, true])
      act(() => (result.current.failure?.regenerate(), void result.current.menu.regenerate()))
      expect(mocks.callRuntimeRpc).toHaveBeenCalledTimes(1)
      await resolveDeferred(slowRpc, { accepted: true })
      expect(lockPair(result)).toEqual([true, true])
      await advance(REGENERATE_TITLE_OUTCOME_TIMEOUT_MS - 1)
      expect(lockPair(result)).toEqual([true, true])
      await advance(1)
      expect(lockPair(result)).toEqual([false, false])
      expect(mocks.toastError).toHaveBeenCalledWith('Title regeneration timed out (timeout)')

      // Reverse direction: failure card regenerate locks menu immediately without toast and blocks repeat RPC.
      mocks.toastInfo.mockClear()
      mocks.callRuntimeRpc.mockClear()
      const cardRpc = deferred<{ accepted: boolean }>()
      mocks.callRuntimeRpc.mockImplementationOnce(() => cardRpc.promise)
      act(() => result.current.failure?.regenerate())
      expect(lockPair(result)).toEqual([true, true])
      await act(async () => expect(await result.current.menu.regenerate()).toBe(false))
      expect(mocks.callRuntimeRpc).toHaveBeenCalledTimes(1)
      expect(mocks.toastInfo).not.toHaveBeenCalled()
      await advance(12_000)
      expect(lockPair(result)).toEqual([true, true])
      await resolveDeferred(cardRpc, { accepted: true })
      act(
        () => (
          feed.activeIds.add('sess-slow-1'),
          feed.emit(),
          feed.activeIds.delete('sess-slow-1'),
          feed.emit()
        )
      )
      expect(lockPair(result)).toEqual([false, false])
      expect(mocks.toastInfo).not.toHaveBeenCalled()
      unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('CTO-Scenario post-accept-timeout-clears-at-65s-and-false-clears-immediately: clears at 65s post-accept, clears immediately on false/error without timers, and guards new requests from old timers', async () => {
    vi.useFakeTimers()
    try {
      const { result, unmount } = mountLockPair('sess-counter-1', 'local')
      await flush()

      // accepted=true with silent idle host clears at REGENERATE_TITLE_OUTCOME_TIMEOUT_MS with timeout toast.
      mocks.callRuntimeRpc.mockResolvedValueOnce({ accepted: true })
      await act(async () => void (await result.current.menu.regenerate()))
      expect(lockPair(result)).toEqual([true, true])
      await advance(REGENERATE_TITLE_OUTCOME_TIMEOUT_MS - 1)
      expect(result.current.menu.disabled).toBe(true)
      await advance(1)
      expect([...lockPair(result), vi.getTimerCount()]).toEqual([false, false, 0])
      expect(mocks.toastError).toHaveBeenLastCalledWith('Title regeneration timed out (timeout)')

      // accepted=false and rejected RPC clear immediately with zero leftover timers.
      mocks.callRuntimeRpc.mockResolvedValueOnce({ accepted: false })
      await act(async () => expect(await result.current.menu.regenerate()).toBe(false))
      expect([...lockPair(result), vi.getTimerCount()]).toEqual([false, false, 0])

      mocks.callRuntimeRpc.mockRejectedValueOnce(new Error('rpc aborted'))
      act(() => result.current.failure?.regenerate())
      await flush()
      await flush()
      expect([...lockPair(result), vi.getTimerCount()]).toEqual([false, false, 0])

      // Feed update cancels request #1's timer so request #2 stays locked past request #1's original timeout window.
      mocks.callRuntimeRpc.mockResolvedValueOnce({ accepted: true })
      await act(async () => void (await result.current.menu.regenerate()))
      expect(vi.getTimerCount()).toBe(1)
      await advance(2_000)
      act(() => {
        localFeed().names.set('sess-counter-1', {
          sessionId: 'sess-counter-1',
          conversationName: 'Generated Title'
        })
        localFeed().emit()
      })
      expect([result.current.menu.disabled, vi.getTimerCount()]).toEqual([false, 0])

      const secondRpc = deferred<{ accepted: boolean }>()
      mocks.callRuntimeRpc.mockImplementationOnce(() => secondRpc.promise)
      act(() => void result.current.menu.regenerate())
      await advance(10_000)
      expect(lockPair(result)).toEqual([true, true])
      await resolveDeferred(secondRpc, { accepted: false })
      expect([result.current.menu.disabled, vi.getTimerCount()]).toEqual([false, 0])
      unmount()
    } finally {
      vi.useRealTimers()
    }
  })
})
