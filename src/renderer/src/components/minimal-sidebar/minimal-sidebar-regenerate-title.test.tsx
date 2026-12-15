// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLocalRuntimeCapabilitiesForTests } from '@/runtime/hosts/capabilities/local-runtime-capabilities'
import { clearRuntimeCompatibilityCache } from '@/runtime/rpc/compatibility/runtime-compatibility-cache'
import { useAppStore } from '@/store/index'
import { makeStructuredChatTab } from '@/store/slices/tabs/tab-group.test-fixture'
import { STRUCTURED_AGENT_SESSION_REGENERATE_NAME_RUNTIME_CAPABILITY } from '../../../../shared/agent-session/capabilities/structured-agent-session-surface-capabilities'
import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type { AgentSessionConversationName } from '../../../../shared/agent-session/agent-session-wire'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

type FakeFeed = {
  names: Map<string, AgentSessionConversationName>
  activeIds: Set<string>
  listeners: Set<() => void>
  getNamingSnapshot: () => Map<string, AgentSessionConversationName>
  getNamingActive: (sessionId: string) => boolean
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
        feed = {
          names,
          activeIds,
          listeners,
          getNamingSnapshot: () => names,
          getNamingActive: (sessionId: string) => activeIds.has(sessionId),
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

function localFeed(): FakeFeed {
  let feed = mocks.feeds.get('local')
  if (!feed) {
    const names = new Map<string, AgentSessionConversationName>()
    const activeIds = new Set<string>()
    const listeners = new Set<() => void>()
    feed = {
      names,
      activeIds,
      listeners,
      getNamingSnapshot: () => names,
      getNamingActive: (id: string) => activeIds.has(id),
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
    mocks.feeds.set('local', feed)
  }
  return feed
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
    const sessionHandlers = {
      onRenameSession: NOOP,
      onRegenerateSessionTitle: actions.current.handleRegenerateSessionTitle,
      onSettleRow: NOOP,
      onRestoreRow: NOOP,
      onTogglePinSession: NOOP,
      onCopyText: NOOP,
      onCloseSessionTab: NOOP,
      onDeleteSession: NOOP,
      onDeleteSessionBranch: NOOP
    }

    mocks.callRuntimeRpc.mockResolvedValueOnce({ accepted: true })
    const sessionView = render(
      <MinimalSidebarSessionContextMenu row={sessionRow} handlers={sessionHandlers}>
        <button type="button">Open Session Menu</button>
      </MinimalSidebarSessionContextMenu>
    )
    fireEvent.contextMenu(screen.getByText('Open Session Menu'))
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
    expect(mocks.toastInfo).toHaveBeenCalledWith('Started regenerating title')
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    sessionView.unmount()

    // While naming is active, menu renders disabled in-progress item and refuses repeat call.
    localFeed().activeIds.add('sess-wt-1')
    const activeView = render(
      <MinimalSidebarSessionContextMenu row={sessionRow} handlers={sessionHandlers}>
        <button type="button">Open Active Menu</button>
      </MinimalSidebarSessionContextMenu>
    )
    fireEvent.contextMenu(screen.getByText('Open Active Menu'))
    const busyItem = await screen.findByRole('menuitem', { name: 'Regenerating title…' })
    expect(busyItem.getAttribute('aria-disabled')).toBe('true')
    await act(async () => {
      expect(await actions.current.handleRegenerateSessionTitle(sessionRow)).toBe(false)
    })
    expect(mocks.callRuntimeRpc).toHaveBeenCalledTimes(1)
    activeView.unmount()
    localFeed().activeIds.clear()

    // Non-Home Bot Topic renders single item and handles accepted=false without throwing.
    const bot = makeTestBot({ id: 'bot-nova', hostId: 'local', chatSessionId: 'home-sess-1' })
    mocks.bots = [bot]
    const topicRow = makeBotTopicRow(bot, { chatId: 'topic-sess-1', origin: 'side' })
    mocks.callRuntimeRpc.mockResolvedValueOnce({ accepted: false })
    const botView = render(
      <MinimalSidebarBotChatContextMenu
        row={topicRow}
        handlers={{
          onRenameSession: NOOP,
          onRegenerateSessionTitle: actions.current.handleRegenerateSessionTitle,
          onSettleRow: NOOP,
          onRestoreRow: NOOP,
          onCopyText: NOOP,
          onDeleteSession: NOOP,
          onMarkHomeChatRead: NOOP
        }}
      >
        <button type="button">Open Topic Menu</button>
      </MinimalSidebarBotChatContextMenu>
    )
    fireEvent.contextMenu(screen.getByText('Open Topic Menu'))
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
    expect(mocks.toastInfo).toHaveBeenLastCalledWith(
      "Couldn't regenerate title. Current title kept."
    )
    expect(
      mocks.callRuntimeRpc.mock.calls.some(([, method]) => method === 'agentSession.rename')
    ).toBe(false)
    botView.unmount()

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
    const baseHandlers = {
      onRenameSession: NOOP,
      onSettleRow: NOOP,
      onRestoreRow: NOOP,
      onTogglePinSession: NOOP,
      onCopyText: NOOP,
      onCloseSessionTab: NOOP,
      onDeleteSession: NOOP,
      onDeleteSessionBranch: NOOP
    }
    const lockedView = render(
      <MinimalSidebarSessionContextMenu row={lockedRow} handlers={baseHandlers}>
        <button type="button">Open Locked Menu</button>
      </MinimalSidebarSessionContextMenu>
    )
    fireEvent.contextMenu(screen.getByText('Open Locked Menu'))
    expect(await screen.findByRole('menuitem', { name: 'Rename…' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    lockedView.unmount()

    // 7. Host without regenerate capability hides menu item.
    setLocalRuntimeCapabilitiesForTests([])
    const normalRow = makeSessionRow({}, { tabId: 'tab-ok', sessionId: 'sess-ok-1' })
    const unsupportedView = render(
      <MinimalSidebarSessionContextMenu row={normalRow} handlers={baseHandlers}>
        <button type="button">Open Unsupported Menu</button>
      </MinimalSidebarSessionContextMenu>
    )
    fireEvent.contextMenu(screen.getByText('Open Unsupported Menu'))
    expect(await screen.findByRole('menuitem', { name: 'Rename…' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    unsupportedView.unmount()

    // 8. Offline paired remote host hides menu item.
    useAppStore.getState().setRuntimeEnvironmentStatus('mac', { status: null, checkedAt: 1_000 })
    const remoteRow = makeSessionRow(
      { hostId: 'runtime:mac' },
      { hostId: 'runtime:mac', tabId: 'tab-remote', sessionId: 'sess-remote-1' }
    )
    const offlineView = render(
      <MinimalSidebarSessionContextMenu row={remoteRow} handlers={baseHandlers}>
        <button type="button">Open Offline Menu</button>
      </MinimalSidebarSessionContextMenu>
    )
    fireEvent.contextMenu(screen.getByText('Open Offline Menu'))
    expect(await screen.findByRole('menuitem', { name: 'Rename…' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    offlineView.unmount()
  })
})
