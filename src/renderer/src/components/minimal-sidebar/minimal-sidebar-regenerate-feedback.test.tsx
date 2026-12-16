// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLocalRuntimeCapabilitiesForTests } from '@/runtime/hosts/capabilities/local-runtime-capabilities'
import { clearRuntimeCompatibilityCache } from '@/runtime/rpc/compatibility/runtime-compatibility-cache'
import { useAppStore } from '@/store/index'
import { makeStructuredChatTab } from '@/store/slices/tabs/tab-group.test-fixture'
import { STRUCTURED_AGENT_SESSION_REGENERATE_NAME_RUNTIME_CAPABILITY } from '../../../../shared/agent-session/capabilities/structured-agent-session-surface-capabilities'
import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type {
  AgentSessionConversationName,
  ManualConversationNameOutcome
} from '../../../../shared/agent-session/agent-session-wire'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import zhLocale from '@/i18n/locales/zh.json'
import enLocale from '@/i18n/locales/en.json'

type FakeFeed = {
  ready: boolean
  supportsManualOutcomes: boolean
  names: Map<string, AgentSessionConversationName>
  activeIds: Set<string>
  outcomes: Map<string, ManualConversationNameOutcome>
  listeners: Set<() => void>
  activeHandles: number
  getNamingSnapshot: () => Map<string, AgentSessionConversationName>
  getNamingActive: (sessionId: string) => boolean | null
  getManualNamingOutcome: (sessionId: string) => ManualConversationNameOutcome | null
  supportsManualNamingOutcomes: () => boolean | null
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
      const outcomes = new Map<string, ManualConversationNameOutcome>()
      const listeners = new Set<() => void>()
      const created: FakeFeed = {
        ready: true,
        supportsManualOutcomes: true,
        names,
        activeIds,
        outcomes,
        listeners,
        activeHandles: 0,
        getNamingSnapshot: () => names,
        getNamingActive: (id: string) => (created.ready ? activeIds.has(id) : null),
        getManualNamingOutcome: (id: string) => outcomes.get(id) ?? null,
        supportsManualNamingOutcomes: () => (created.ready ? created.supportsManualOutcomes : null),
        activate: () => {
          created.activeHandles += 1
          let released = false
          return () => {
            if (!released) {
              released = true
              created.activeHandles -= 1
            }
          }
        },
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
    toastWarning: vi.fn(),
    callRuntimeRpc: vi.fn(),
    bots,
    feeds,
    getFeed
  }
})

vi.mock('sonner', () => ({
  toast: {
    info: mocks.toastInfo,
    error: mocks.toastError,
    success: mocks.toastSuccess,
    warning: mocks.toastWarning
  }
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

import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import { formatManualConversationNameOutcome } from '@/runtime/native-chat/naming/manual-conversation-name-outcome-feedback'
import { MinimalSidebarBotChatContextMenu } from './MinimalSidebarBotMenus'
import { MinimalSidebarSessionContextMenu } from './MinimalSidebarContextMenus'
import {
  createMinimalSidebarLiveBotCache,
  MinimalSidebarBotSubscriptions
} from './MinimalSidebarBotSubscriptions'
import { assembleBotConversationRows } from './minimal-sidebar-rows'
import {
  REGENERATE_TITLE_OUTCOME_TIMEOUT_MS,
  regenerateChatTitle,
  resetChatTitleRegenerateInFlightForTests
} from './minimal-sidebar-regenerate-title'
import type { MinimalSidebarRow } from './minimal-sidebar-types'
import { useMinimalSidebarSessionActions } from './use-minimal-sidebar-session-actions'

const NOOP = (): void => {}
const BASE_HANDLERS = {
  onRenameSession: NOOP,
  onMarkRowRead: NOOP,
  onMarkRowUnread: NOOP,
  onSettleRow: NOOP,
  onRestoreRow: NOOP,
  onCopyText: NOOP,
  onDeleteSession: NOOP
}

function makeInterpolatingTranslate(dict: Record<string, string>) {
  return (key: string, fallback: string, options?: Record<string, unknown>): string => {
    const shortKey = key.startsWith('minimalSidebar.') ? key.slice('minimalSidebar.'.length) : key
    let text = dict[shortKey] ?? fallback
    if (options) {
      for (const [k, v] of Object.entries(options)) {
        text = text.replaceAll(`{{${k}}}`, String(v))
      }
    }
    return text
  }
}

function makeBotTopicRow(
  bot: Bot,
  chatOverrides: Partial<BotChatTreeChat> = {}
): MinimalSidebarRow {
  const chat: BotChatTreeChat = {
    chatId: 'topic-item87',
    title: '查看当前待办事项',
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
    isHomeChat: false,
    isTopicChat: true,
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
    selected: false,
    repoName: '',
    branch: '',
    path: '/bots/nova',
    target: { kind: 'chat', bot, chat }
  }
}

function makeSessionRow(sessionId = 'sess-wt-87'): MinimalSidebarRow {
  return {
    id: `session:local\u0000${sessionId}`,
    kind: 'session',
    botKey: null,
    botName: null,
    hostId: 'local',
    hostLabel: 'Local',
    title: 'Old title',
    summary: '',
    status: 'idle',
    unread: false,
    lastActivityAt: 1_000,
    selected: false,
    repoName: 'Orca',
    branch: 'feat',
    path: '/work/orca',
    sessionId,
    target: {
      kind: 'session',
      worktreeId: 'repo::feat',
      hostId: 'local',
      tabId: 'tab-wt-87',
      paneKey: chatPaneKey(sessionId),
      sessionId,
      isStructuredChat: true
    }
  }
}

const renderActions = () =>
  renderHook(() =>
    useMinimalSidebarSessionActions({
      onMarkSessionDeleted: NOOP,
      promptRename: async () => null
    })
  ).result

describe('minimal-sidebar manual title regeneration terminal feedback', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetChatTitleRegenerateInFlightForTests()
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

  it('CTO-Scenario S1-admits-denied-surface: delivers admission-denied toast with exact reason code after menu closes and releases feed subscriptions', async () => {
    const bot = makeTestBot({ id: 'bot-nova', hostId: 'local', chatSessionId: 'home-sess' })
    mocks.bots = [bot]
    const topicRow = makeBotTopicRow(bot)
    const actions = renderActions()
    const feed = mocks.getFeed('local')

    mocks.callRuntimeRpc.mockResolvedValueOnce({ accepted: true })
    const view = render(
      <MinimalSidebarBotChatContextMenu
        row={topicRow}
        handlers={{
          ...BASE_HANDLERS,
          onRegenerateSessionTitle: actions.current.handleRegenerateSessionTitle
        }}
      >
        <button type="button">Topic</button>
      </MinimalSidebarBotChatContextMenu>
    )
    fireEvent.contextMenu(screen.getByText('Topic'))
    const item = await screen.findByRole('menuitem', { name: 'Regenerate title' })
    await act(async () => {
      fireEvent.click(item)
      await Promise.resolve()
    })
    expect(mocks.toastInfo).toHaveBeenCalledWith('Title regeneration requested')

    // Menu unmounts right after click; observer must retain its own feed activation & subscription.
    view.unmount()
    expect(feed.activeHandles).toBe(1)
    expect(feed.listeners.size).toBe(1)

    act(() => {
      feed.outcomes.set('topic-item87', {
        seq: 1,
        kind: 'skipped',
        reason: 'admission-denied:file-gateway-configured',
        at: 2_000
      })
      feed.emit()
    })

    expect(mocks.toastWarning).toHaveBeenCalledTimes(1)
    expect(mocks.toastWarning.mock.calls[0]?.[0]).toContain(
      'admission-denied:file-gateway-configured'
    )
    // Subscriptions and feed activations are released with zero leaks.
    expect(feed.activeHandles).toBe(0)
    expect(feed.listeners.size).toBe(0)

    // Verify exact zh and en localization parity for admission-denied reasons.
    const zhT = makeInterpolatingTranslate(zhLocale.minimalSidebar)
    const enT = makeInterpolatingTranslate(enLocale.minimalSidebar)
    expect(
      formatManualConversationNameOutcome(
        {
          kind: 'host-outcome',
          outcome: {
            seq: 2,
            kind: 'skipped',
            reason: 'admission-denied:file-gateway-configured',
            at: 2_001
          }
        },
        zhT
      )
    ).toEqual({
      level: 'warning',
      message:
        '未重新生成标题：当前账号配置未通过安全准入（admission-denied:file-gateway-configured）'
    })
    expect(
      formatManualConversationNameOutcome(
        {
          kind: 'host-outcome',
          outcome: {
            seq: 3,
            kind: 'skipped',
            reason: 'admission-denied:credentials-absent',
            at: 2_002
          }
        },
        enT
      )
    ).toEqual({
      level: 'warning',
      message:
        'Title was not regenerated: Current account setup did not pass naming safety checks (admission-denied:credentials-absent)'
    })
  })

  it('CTO-Scenario S2-same-title-and-updated: surfaces unchanged for same-title, updated for new title, and refreshes Bot topic row through MinimalSidebarBotSubscriptions and bots.chatTree', async () => {
    vi.useFakeTimers()
    try {
      const bot = makeTestBot({ id: 'bot-nova-b8', hostId: 'local', chatSessionId: 'home-sess' })
      mocks.bots = [bot]
      const feed = mocks.getFeed('local')
      const zhT = makeInterpolatingTranslate(zhLocale.minimalSidebar)

      let hostTopicTitle = '查看当前待办事项'
      mocks.callRuntimeRpc.mockImplementation(async (_target: unknown, method: unknown) => {
        if (method === 'bots.chatTree') {
          return {
            chats: [
              {
                chatId: 'topic-item87',
                title: hostTopicTitle,
                origin: 'side',
                live: 'idle',
                lastActiveAt: 1_000,
                unread: false,
                closed: false,
                running: [],
                runningTotal: 0,
                finished: [],
                finishedTotal: 0,
                failedTotal: 0
              } satisfies BotChatTreeChat
            ],
            workspaceChats: {}
          }
        }
        if (method === 'agentSession.regenerateName') {
          return { accepted: true }
        }
        return {}
      })

      const cache = createMinimalSidebarLiveBotCache()
      const botKey = `${bot.hostId}\u0000${bot.id}`
      const botSummary = {
        bot,
        botKey,
        name: bot.name,
        hostId: bot.hostId,
        hostLabel: 'Local',
        homeStatus: 'idle' as const,
        homePath: '/bots/nova',
        offline: false,
        sidebarIndex: 0,
        listedNeedsOwner: 0,
        fallbackStatus: 'idle' as const,
        fallbackUnread: false,
        active: true
      }
      const assemble = () => {
        const snap = cache.getSnapshot()
        return assembleBotConversationRows({
          bots: [botSummary],
          homeByBotKey: new Map(),
          itemsByBotKey: snap.itemsByBotKey,
          liveItemBotKeys: snap.liveItemBotKeys,
          botSeenCursorByBotKey: new Map(),
          botItemActivityMarks: {},
          chatsByBotKey: snap.chatsByBotKey,
          liveChatBotKeys: snap.liveChatBotKeys,
          active: {
            activeWorktreeId: null,
            activeWorkspaceExecutionHostId: null,
            selectedTabId: null,
            activeSessionId: null,
            activeSessionWorkspaceId: null,
            activeSessionHostId: null
          },
          labels: {
            localDevice: 'Local',
            homeChat: 'Home',
            untitledChat: 'Untitled',
            botHomeSummary: ''
          },
          now: 3_000
        })
      }

      // Mount real MinimalSidebarBotSubscriptions so chatTree reads populate cache through production useBotOwnChatTree -> cache.setChats.
      const subView = render(
        <MinimalSidebarBotSubscriptions
          bots={[botSummary]}
          itemsSubscribedBotKeys={new Set()}
          chatSubscribedBotKeys={new Set([botKey])}
          cache={cache}
        />
      )
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_100)
      })
      expect(assemble().find((r) => r.target.kind === 'chat')?.title).toBe('查看当前待办事项')

      // 1. Same title -> unchanged info toast, sidebar row stays on original title.
      await act(async () => {
        await regenerateChatTitle({ kind: 'local' }, 'topic-item87', zhT)
      })
      feed.outcomes.set('topic-item87', {
        seq: 1,
        kind: 'unchanged',
        reason: 'same-title',
        at: 2_000
      })
      feed.emit()
      expect(mocks.toastInfo).toHaveBeenLastCalledWith('生成的标题与当前一致，未更改')
      expect(mocks.toastSuccess).not.toHaveBeenCalled()
      expect(assemble().find((r) => r.target.kind === 'chat')?.title).toBe('查看当前待办事项')

      // 2. Different title -> host updates tree, emits botsChanged('chats') -> MinimalSidebarBotSubscriptions re-reads bots.chatTree and updates cache + row.
      await act(async () => {
        await regenerateChatTitle({ kind: 'local' }, 'topic-item87', zhT)
      })
      hostTopicTitle = '整理待办事项与优先级'
      feed.names.set('topic-item87', {
        sessionId: 'topic-item87',
        conversationName: hostTopicTitle
      })
      feed.outcomes.set('topic-item87', { seq: 2, kind: 'updated', at: 3_000 })
      feed.emit()
      expect(mocks.toastSuccess).toHaveBeenCalledWith('标题已重新生成')

      await act(async () => {
        emitBotsChangedWindowEvent('local', { botIds: [bot.id], kinds: ['chats'] })
        await vi.advanceTimersByTimeAsync(1_200)
      })
      expect(assemble().find((r) => r.target.kind === 'chat')?.title).toBe('整理待办事项与优先级')
      subView.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('CTO-Scenario S4-precheck-busy-no-silent-drop: surfaces explicit toast instead of silent false when busy or blocked and sends no duplicate RPC', async () => {
    const wtTab = makeStructuredChatTab({
      id: 'tab-wt-87',
      worktreeId: 'repo::feat',
      entityId: 'sess-wt-87',
      executionHostId: 'local'
    })
    useAppStore.setState({ unifiedTabsByWorktree: { 'repo::feat': [wtTab] } })
    const row = makeSessionRow('sess-wt-87')
    const actions = renderActions()
    const feed = mocks.getFeed('local')

    // 1. Feed active -> busy toast, zero RPCs.
    feed.activeIds.add('sess-wt-87')
    await act(async () => {
      expect(await actions.current.handleRegenerateSessionTitle(row)).toBe(false)
    })
    expect(mocks.callRuntimeRpc).not.toHaveBeenCalled()
    expect(mocks.toastInfo).toHaveBeenLastCalledWith(
      'Title regeneration is already in progress. Please wait.'
    )

    // 2. Feed unready -> unavailable toast, zero RPCs.
    feed.activeIds.clear()
    feed.ready = false
    await act(async () => {
      expect(await actions.current.handleRegenerateSessionTitle(row)).toBe(false)
    })
    expect(mocks.callRuntimeRpc).not.toHaveBeenCalled()
    expect(mocks.toastInfo).toHaveBeenLastCalledWith("Couldn't request title regeneration")

    // 3. In-flight repeat click -> busy toast, single RPC only.
    feed.ready = true
    mocks.callRuntimeRpc.mockResolvedValueOnce({ accepted: true })
    const view = render(
      <MinimalSidebarSessionContextMenu
        row={row}
        handlers={{
          ...BASE_HANDLERS,
          onRegenerateSessionTitle: actions.current.handleRegenerateSessionTitle,
          onTogglePinSession: NOOP,
          onCloseSessionTab: NOOP,
          onDeleteSessionBranch: NOOP
        }}
      >
        <button type="button">Session</button>
      </MinimalSidebarSessionContextMenu>
    )
    fireEvent.contextMenu(screen.getByText('Session'))
    const item = await screen.findByRole('menuitem', { name: 'Regenerate title' })
    await act(async () => {
      fireEvent.click(item)
      await Promise.resolve()
    })
    view.unmount()
    await act(async () => {
      expect(await actions.current.handleRegenerateSessionTitle(row)).toBe(false)
    })
    expect(mocks.callRuntimeRpc).toHaveBeenCalledTimes(1)
    expect(mocks.toastInfo).toHaveBeenLastCalledWith(
      'Title regeneration is already in progress. Please wait.'
    )
  })

  it('degrades gracefully on legacy hosts without manualNamingOutcome and settles cleanly on fast local outcomes or 65s timeout', async () => {
    vi.useFakeTimers()
    try {
      const feed = mocks.getFeed('local')
      const enT = makeInterpolatingTranslate(enLocale.minimalSidebar)

      // 1. Legacy host (does not announce manualNamingOutcomes): namingActive rises then falls without title change.
      feed.supportsManualOutcomes = false
      mocks.callRuntimeRpc.mockResolvedValueOnce({ accepted: true })
      await regenerateChatTitle({ kind: 'local' }, 'sess-legacy-1', enT)
      feed.activeIds.add('sess-legacy-1')
      feed.emit()
      feed.activeIds.delete('sess-legacy-1')
      feed.emit()
      expect(mocks.toastInfo).toHaveBeenLastCalledWith(
        'Title regeneration finished without changes'
      )
      expect(feed.activeHandles).toBe(0)
      expect(vi.getTimerCount()).toBe(0)

      // 2. Legacy host: namingError arrives without manual outcome.
      mocks.callRuntimeRpc.mockResolvedValueOnce({ accepted: true })
      await regenerateChatTitle({ kind: 'local' }, 'sess-legacy-2', enT)
      feed.names.set('sess-legacy-2', {
        sessionId: 'sess-legacy-2',
        conversationName: 'Old',
        namingError: { message: 'Timed out', failedAt: 500, messageCode: 'timedOut' }
      })
      feed.emit()
      expect(mocks.toastError).toHaveBeenLastCalledWith(
        'Failed to regenerate title: Title generation timed out (timeout)'
      )
      expect(feed.activeHandles).toBe(0)

      // 3. New host emits outcome BEFORE RPC promise resolves.
      feed.supportsManualOutcomes = true
      mocks.toastInfo.mockClear()
      mocks.toastWarning.mockClear()
      mocks.callRuntimeRpc.mockImplementationOnce(async () => {
        feed.outcomes.set('sess-fast', {
          seq: 1,
          kind: 'skipped',
          reason: 'no-first-prompt',
          at: 600
        })
        feed.emit()
        return { accepted: true }
      })
      await regenerateChatTitle({ kind: 'local' }, 'sess-fast', enT)
      expect(mocks.toastInfo).toHaveBeenCalledWith('Title regeneration requested')
      expect(mocks.toastWarning).toHaveBeenCalledWith(
        'Title was not regenerated: No eligible first message was found (no-first-prompt)'
      )
      expect(feed.activeHandles).toBe(0)
      expect(vi.getTimerCount()).toBe(0)

      // 4. Silent host hits 65s timeout -> error toast & clean release.
      mocks.callRuntimeRpc.mockResolvedValueOnce({ accepted: true })
      await regenerateChatTitle({ kind: 'local' }, 'sess-timeout', enT)
      vi.advanceTimersByTime(REGENERATE_TITLE_OUTCOME_TIMEOUT_MS)
      expect(mocks.toastError).toHaveBeenLastCalledWith('Title regeneration timed out (timeout)')
      expect(feed.activeHandles).toBe(0)
      expect(vi.getTimerCount()).toBe(0)

      // 5. S3: Background automatic naming without manual click never emits any manual toast.
      mocks.toastInfo.mockClear()
      mocks.toastSuccess.mockClear()
      mocks.toastWarning.mockClear()
      mocks.toastError.mockClear()
      feed.activeIds.add('sess-auto-only')
      feed.emit()
      feed.activeIds.delete('sess-auto-only')
      feed.names.set('sess-auto-only', {
        sessionId: 'sess-auto-only',
        conversationName: 'Auto Generated'
      })
      feed.emit()
      expect(mocks.toastInfo).not.toHaveBeenCalled()
      expect(mocks.toastSuccess).not.toHaveBeenCalled()
      expect(mocks.toastWarning).not.toHaveBeenCalled()
      expect(mocks.toastError).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps all zh.json and en.json minimalSidebar regenerateTitle keys synchronized', () => {
    const zhKeys = Object.keys(zhLocale.minimalSidebar)
      .filter((k) => k.startsWith('regenerateTitle') || k === 'regeneratingTitle')
      .sort()
    const enKeys = Object.keys(enLocale.minimalSidebar)
      .filter((k) => k.startsWith('regenerateTitle') || k === 'regeneratingTitle')
      .sort()
    expect(zhKeys).toEqual(enKeys)
    expect(zhKeys.length).toBeGreaterThanOrEqual(25)
  })
})
