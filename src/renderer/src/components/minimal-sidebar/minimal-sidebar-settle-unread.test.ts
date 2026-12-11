import { afterEach, describe, expect, it, vi } from 'vitest'
import type * as BotHostsModule from '@/lib/bot-hosts'
import { botRefKey } from '@/lib/bot-hosts'
import type { BotItemActivityMarks } from '@/components/activity/inbox/activity-inbox-bot-item-marks'
import type { BotItemsRead } from '@/components/bots/items/use-bot-items'
import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { MinimalSidebarAttributedItem } from './minimal-sidebar-types'

const callBotRpcSpy = vi.fn<(...args: unknown[]) => Promise<unknown>>(() => Promise.resolve({}))
const markBotItemsSeenSpy = vi.fn<(...args: unknown[]) => Promise<void>>(() => Promise.resolve())
const readBotItemsSeenSpy = vi.fn<(_bot: Bot) => number>(() => 10)
const isBotItemsReadCurrentSpy = vi.fn<(_bot: Bot, _read: BotItemsRead) => boolean>(() => true)
const applyBotItemActivityMarksSpy = vi.fn()
const setWorkspaceUnreadByUserSpy = vi.fn()
const acknowledgeAgentsSpy = vi.fn()

let storeBotItemActivityMarks: BotItemActivityMarks = {}
let storeAgentStatusByPaneKey = new Map<string, AgentStatusEntry>()
let storeAcknowledgedAgentsByPaneKey: Record<string, number> = {}
let storeUnifiedTabsByWorktree: Record<string, readonly Record<string, unknown>[]> = {}

vi.mock('@/store/index', () => ({
  useAppStore: {
    getState: () => ({
      botItemActivityMarks: storeBotItemActivityMarks,
      agentStatusByPaneKey: storeAgentStatusByPaneKey,
      acknowledgedAgentsByPaneKey: storeAcknowledgedAgentsByPaneKey,
      unreadAgentCompletionPanes: {},
      unreadTerminalTabs: {},
      unifiedTabsByWorktree: storeUnifiedTabsByWorktree,
      tabsByWorktree: {},
      terminalLayoutsByTabId: {},
      ptyIdsByTabId: {},
      manuallyUnreadTurnsByPaneKey: {},
      applyBotItemActivityMarks: (patch: Record<string, unknown>) => {
        applyBotItemActivityMarksSpy(patch)
      },
      setWorkspaceUnreadByUser: (...args: unknown[]) => {
        setWorkspaceUnreadByUserSpy(...args)
      },
      acknowledgeAgents: (...args: unknown[]) => {
        acknowledgeAgentsSpy(...args)
      }
    })
  }
}))
vi.mock('@/components/bots/items/use-bot-items', () => ({
  isBotItemsReadCurrent: (bot: Bot, read: BotItemsRead) => isBotItemsReadCurrentSpy(bot, read)
}))
vi.mock('@/lib/bot-hosts', async (importOriginal) => {
  const actual = await importOriginal<typeof BotHostsModule>()
  return {
    ...actual,
    callBotRpc: (...args: unknown[]) => callBotRpcSpy(...args)
  }
})
vi.mock('@/lib/bot-items-seen', () => ({
  markBotItemsSeen: (...args: unknown[]) => markBotItemsSeenSpy(...args),
  readBotItemsSeen: (bot: Bot) => readBotItemsSeenSpy(bot)
}))

import {
  clearMinimalSidebarTargetUnread,
  markDoneBotItemsRead
} from './minimal-sidebar-settle-unread'
import { createMinimalSidebarLiveBotCache } from './MinimalSidebarBotSubscriptions'

function makeBot(
  id: string,
  hostId: ExecutionHostId,
  folderWorkspaceId: string,
  extra: Partial<Bot> = {}
): Bot {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal bot fixture for settle tests.
  return {
    id,
    name: id,
    hostId,
    folderWorkspaceId,
    paused: false,
    chatSessionId: null,
    ...extra
  } as unknown as Bot
}

function makeChat(overrides: Partial<BotChatTreeChat> & { chatId: string }): BotChatTreeChat {
  return {
    title: 'Home chat',
    origin: 'home',
    live: 'idle',
    lastActiveAt: 1_000,
    unread: true,
    unseen: true,
    closed: false,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0,
    ...overrides
  }
}

function makeAttributed(item: BotItem): MinimalSidebarAttributedItem {
  return {
    uid: item.uid,
    number: item.number ?? 1,
    title: item.title ?? 'Done item',
    itemStatus: item.status,
    status: item.status === 'done' ? 'done_unread' : 'needs_you',
    summary: '',
    unread: true,
    lastActivityAt: 1_000,
    item
  }
}

describe('minimal-sidebar-settle-unread (attributed items + sibling protection)', () => {
  afterEach(() => {
    vi.clearAllMocks()
    storeBotItemActivityMarks = {}
    storeAgentStatusByPaneKey = new Map()
    storeAcknowledgedAgentsByPaneKey = {}
    storeUnifiedTabsByWorktree = {}
    readBotItemsSeenSpy.mockReturnValue(10)
    isBotItemsReadCurrentSpy.mockReturnValue(true)
  })

  it('re-checks live isBotItemsReadCurrent synchronously and guards against pagination or unread siblings when settling attributed items', () => {
    const bot = makeBot('cto', 'runtime:mac-mini', 'fw-cto', { chatSessionId: 'sess-home' })
    const botKey = botRefKey(bot)
    const liveCache = createMinimalSidebarLiveBotCache()

    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal done BotItem fixture.
    const doneItem = {
      uid: 'item-done',
      status: 'done',
      othersLastEventId: 'e12'
    } as unknown as BotItem
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal needs_you BotItem fixture.
    const pendingItem = {
      uid: 'item-needs',
      status: 'needs_you',
      othersLastEventId: 'e15'
    } as unknown as BotItem

    const staleSource: BotItemsRead = { items: [doneItem], counts: { done: 1 }, seenEventId: 'e10' }
    isBotItemsReadCurrentSpy.mockReturnValueOnce(false)
    liveCache.setItems(botKey, { items: [doneItem], seenEventId: 'e10', source: staleSource })
    markDoneBotItemsRead(bot, [doneItem], liveCache)
    expect(isBotItemsReadCurrentSpy).toHaveBeenCalledWith(bot, staleSource)
    expect(applyBotItemActivityMarksSpy).toHaveBeenCalledWith({
      [`${botKey}\u0000item-done`]: { seen: 12 }
    })
    expect(markBotItemsSeenSpy).not.toHaveBeenCalled()

    vi.clearAllMocks()
    const pagedSource: BotItemsRead = {
      items: [doneItem],
      counts: { done: 1 },
      seenEventId: 'e10',
      nextClosedCursor: 'cursor-page-2'
    }
    liveCache.setItems(botKey, { items: [doneItem], seenEventId: 'e10', source: pagedSource })
    markDoneBotItemsRead(bot, [doneItem], liveCache)
    expect(applyBotItemActivityMarksSpy).toHaveBeenCalledTimes(1)
    expect(markBotItemsSeenSpy).not.toHaveBeenCalled()

    vi.clearAllMocks()
    const mixedSource: BotItemsRead = {
      items: [doneItem, pendingItem],
      counts: { done: 1, needs_you: 1 },
      seenEventId: 'e10'
    }
    liveCache.setItems(botKey, {
      items: [doneItem, pendingItem],
      seenEventId: 'e10',
      source: mixedSource
    })
    markDoneBotItemsRead(bot, [doneItem], liveCache)
    expect(applyBotItemActivityMarksSpy).toHaveBeenCalledTimes(1)
    expect(markBotItemsSeenSpy).not.toHaveBeenCalled()

    // Live current complete list with all tracked items read advances whole-bot seen cursor via chat settle.
    vi.clearAllMocks()
    const freshSource: BotItemsRead = { items: [doneItem], counts: { done: 1 }, seenEventId: 'e10' }
    liveCache.setItems(botKey, { items: [doneItem], seenEventId: 'e10', source: freshSource })
    clearMinimalSidebarTargetUnread(
      { kind: 'chat', bot, chat: makeChat({ chatId: 'sess-topic', origin: 'side' }) },
      {
        status: 'done_unread',
        unread: true,
        attributedItems: [makeAttributed(doneItem)],
        liveCache
      }
    )
    expect(isBotItemsReadCurrentSpy).toHaveBeenCalledWith(bot, freshSource)
    expect(applyBotItemActivityMarksSpy).toHaveBeenCalledTimes(1)
    expect(markBotItemsSeenSpy).toHaveBeenCalledWith(bot, 'e12')
  })

  it('never clobbers sibling unread topics or sibling session panes and blocks active statuses', () => {
    const bot = makeBot('cto', 'runtime:mac-mini', 'fw-cto', { chatSessionId: 'sess-home' })
    const botKey = botRefKey(bot)
    const liveCache = createMinimalSidebarLiveBotCache()

    const unreadHomeChat = makeChat({
      chatId: 'sess-home',
      origin: 'home',
      turnDone: { paneKey: 'chat:sess-home', at: 1_000 }
    })
    const unreadTopicChat = makeChat({
      chatId: 'sess-topic',
      title: 'Topic chat',
      origin: 'side',
      turnDone: { paneKey: 'chat:sess-topic', at: 1_050 }
    })
    liveCache.setChats(botKey, [unreadHomeChat, unreadTopicChat])

    clearMinimalSidebarTargetUnread(
      { kind: 'chat', bot, chat: unreadTopicChat },
      { status: 'done_unread', unread: true, liveCache }
    )
    expect(acknowledgeAgentsSpy).toHaveBeenCalledWith(['chat:sess-topic'], undefined, 'explicit')
    expect(callBotRpcSpy).toHaveBeenCalledWith(bot, 'bots.chats.seen', {
      sessionIds: ['sess-topic']
    })
    expect(setWorkspaceUnreadByUserSpy).not.toHaveBeenCalled()

    // Folded chatTree MUST NOT call setWorkspaceUnreadByUser.
    vi.clearAllMocks()
    liveCache.setChats(botKey, [unreadHomeChat, unreadTopicChat])
    liveCache.markChatsFolded(botKey)
    clearMinimalSidebarTargetUnread(
      { kind: 'chat', bot, chat: unreadHomeChat },
      { status: 'done_unread', unread: true, liveCache }
    )
    expect(setWorkspaceUnreadByUserSpy).not.toHaveBeenCalled()

    // Live-subscribed clean tree with unacknowledged sibling pane skips blanket workspace clear.
    vi.clearAllMocks()
    const siblingPaneKey = chatPaneKey('sess-topic')
    storeUnifiedTabsByWorktree = {
      'folder:fw-cto': [
        {
          id: 'tab-topic',
          contentType: 'agent-session',
          agentSessionAgent: 'codex',
          entityId: 'sess-topic',
          worktreeId: 'folder:fw-cto',
          executionHostId: 'runtime:mac-mini'
        }
      ]
    }
    const siblingStatus: AgentStatusEntry = {
      paneKey: siblingPaneKey,
      worktreeId: 'folder:fw-cto',
      state: 'done',
      stateStartedAt: 2_000,
      updatedAt: 2_000,
      prompt: '',
      stateHistory: []
    }
    storeAgentStatusByPaneKey = new Map([[siblingPaneKey, siblingStatus]])
    liveCache.setChats(botKey, [
      unreadHomeChat,
      { ...unreadTopicChat, unread: false, unseen: false }
    ])
    clearMinimalSidebarTargetUnread(
      { kind: 'bot_home', bot },
      { status: 'done_unread', unread: true, liveCache }
    )
    expect(setWorkspaceUnreadByUserSpy).not.toHaveBeenCalled()

    // Once sibling pane is acknowledged and live tree is clean, workspace unread clears cleanly.
    vi.clearAllMocks()
    storeAcknowledgedAgentsByPaneKey = { [siblingPaneKey]: 2_000 }
    clearMinimalSidebarTargetUnread(
      { kind: 'bot_home', bot },
      { status: 'done_unread', unread: true, liveCache }
    )
    expect(setWorkspaceUnreadByUserSpy).toHaveBeenCalledWith(
      'folder:fw-cto',
      false,
      'runtime:mac-mini'
    )

    // A2: Session settle acknowledges ONLY that session pane and NEVER calls workspace-wide setWorkspaceUnreadByUser!
    vi.clearAllMocks()
    clearMinimalSidebarTargetUnread(
      {
        kind: 'session',
        worktreeId: 'repo::wt-1',
        hostId: 'runtime:mac-mini',
        tabId: 'tab-1',
        paneKey: 'chat:s-1',
        sessionId: 's-1',
        isStructuredChat: true
      },
      { status: 'done_unread', unread: true, liveCache }
    )
    expect(acknowledgeAgentsSpy).toHaveBeenCalledWith(['chat:s-1'], undefined, 'explicit')
    expect(setWorkspaceUnreadByUserSpy).not.toHaveBeenCalled()

    // Blocked statuses never clear unread.
    vi.clearAllMocks()
    for (const blockedStatus of ['needs_you', 'failed', 'working'] as const) {
      clearMinimalSidebarTargetUnread(
        { kind: 'chat', bot, chat: unreadHomeChat },
        { status: blockedStatus, unread: true, liveCache }
      )
      clearMinimalSidebarTargetUnread(
        {
          kind: 'session',
          worktreeId: 'repo::wt-1',
          hostId: 'local',
          tabId: 'tab-1',
          paneKey: 'chat:s-1',
          sessionId: 's-1',
          isStructuredChat: true
        },
        { status: blockedStatus, unread: true, liveCache }
      )
    }
    expect(acknowledgeAgentsSpy).not.toHaveBeenCalled()
    expect(callBotRpcSpy).not.toHaveBeenCalled()
    expect(setWorkspaceUnreadByUserSpy).not.toHaveBeenCalled()
  })
})
