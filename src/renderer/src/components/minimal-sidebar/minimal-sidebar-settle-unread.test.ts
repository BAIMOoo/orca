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

import { clearMinimalSidebarTargetUnread } from './minimal-sidebar-settle-unread'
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

describe('minimal-sidebar-settle-unread (#1 & #2 invariants)', () => {
  afterEach(() => {
    vi.clearAllMocks()
    storeBotItemActivityMarks = {}
    storeAgentStatusByPaneKey = new Map()
    storeAcknowledgedAgentsByPaneKey = {}
    storeUnifiedTabsByWorktree = {}
    readBotItemsSeenSpy.mockReturnValue(10)
    isBotItemsReadCurrentSpy.mockReturnValue(true)
  })

  it('re-checks live isBotItemsReadCurrent synchronously and guards against pagination or unread siblings (#1)', () => {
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

    // Live isBotItemsReadCurrent returns false synchronously (pending refresh within 1-frame effect lag) -> mark item only.
    const staleSource: BotItemsRead = { items: [doneItem], counts: { done: 1 }, seenEventId: 'e10' }
    isBotItemsReadCurrentSpy.mockReturnValueOnce(false)
    liveCache.setItems(botKey, { items: [doneItem], seenEventId: 'e10', source: staleSource })
    clearMinimalSidebarTargetUnread(
      { kind: 'item', bot, uid: doneItem.uid, item: doneItem },
      { status: 'done_unread', unread: true, liveCache }
    )
    expect(isBotItemsReadCurrentSpy).toHaveBeenCalledWith(bot, staleSource)
    expect(applyBotItemActivityMarksSpy).toHaveBeenCalledWith({
      [`${botKey}\u0000item-done`]: { seen: 12 }
    })
    expect(markBotItemsSeenSpy).not.toHaveBeenCalled()

    // Paginated read with nextClosedCursor -> mark item only, skip bot cursor advance.
    vi.clearAllMocks()
    const pagedSource: BotItemsRead = {
      items: [doneItem],
      counts: { done: 1 },
      seenEventId: 'e10',
      nextClosedCursor: 'cursor-page-2'
    }
    liveCache.setItems(botKey, { items: [doneItem], seenEventId: 'e10', source: pagedSource })
    clearMinimalSidebarTargetUnread(
      { kind: 'item', bot, uid: doneItem.uid, item: doneItem },
      { status: 'done_unread', unread: true, liveCache }
    )
    expect(applyBotItemActivityMarksSpy).toHaveBeenCalledTimes(1)
    expect(markBotItemsSeenSpy).not.toHaveBeenCalled()

    // Another unread needs_you item blocks advancing bot cursor.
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
    clearMinimalSidebarTargetUnread(
      { kind: 'item', bot, uid: doneItem.uid, item: doneItem },
      { status: 'done_unread', unread: true, liveCache }
    )
    expect(applyBotItemActivityMarksSpy).toHaveBeenCalledTimes(1)
    expect(markBotItemsSeenSpy).not.toHaveBeenCalled()

    // Live current complete list with all tracked items read advances whole-bot seen cursor.
    vi.clearAllMocks()
    const freshSource: BotItemsRead = { items: [doneItem], counts: { done: 1 }, seenEventId: 'e10' }
    liveCache.setItems(botKey, { items: [doneItem], seenEventId: 'e10', source: freshSource })
    clearMinimalSidebarTargetUnread(
      { kind: 'item', bot, uid: doneItem.uid, item: doneItem },
      { status: 'done_unread', unread: true, liveCache }
    )
    expect(isBotItemsReadCurrentSpy).toHaveBeenCalledWith(bot, freshSource)
    expect(applyBotItemActivityMarksSpy).toHaveBeenCalledTimes(1)
    expect(markBotItemsSeenSpy).toHaveBeenCalledWith(bot, 'e12')
  })

  it('never clobbers sibling unread topics when settling folded, unloaded, or store-pending Bot Home rows (#2)', () => {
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

    // Topic settle acks its own pane + bots.chats.seen only.
    clearMinimalSidebarTargetUnread(
      { kind: 'chat', bot, chat: unreadTopicChat },
      { status: 'done_unread', unread: true, liveCache }
    )
    expect(acknowledgeAgentsSpy).toHaveBeenCalledWith(['chat:sess-topic'], undefined, 'explicit')
    expect(callBotRpcSpy).toHaveBeenCalledWith(bot, 'bots.chats.seen', {
      sessionIds: ['sess-topic']
    })
    expect(setWorkspaceUnreadByUserSpy).not.toHaveBeenCalled()
    expect(liveCache.getSnapshot().chatsByBotKey.get(botKey)?.[0]?.unread).toBe(true)

    // Live-subscribed Home settle with unread sibling topic skips blanket workspace clear.
    vi.clearAllMocks()
    liveCache.setChats(botKey, [unreadHomeChat, unreadTopicChat])
    clearMinimalSidebarTargetUnread(
      { kind: 'chat', bot, chat: unreadHomeChat },
      { status: 'done_unread', unread: true, liveCache }
    )
    expect(acknowledgeAgentsSpy).toHaveBeenCalledWith(['chat:sess-home'], undefined, 'explicit')
    expect(callBotRpcSpy).toHaveBeenCalledWith(bot, 'bots.chats.seen', {
      sessionIds: ['sess-home']
    })
    expect(setWorkspaceUnreadByUserSpy).not.toHaveBeenCalled()

    // Folded chatTree (markChatsFolded stripped sibling unread flags) MUST NOT call setWorkspaceUnreadByUser.
    vi.clearAllMocks()
    liveCache.setChats(botKey, [unreadHomeChat, unreadTopicChat])
    liveCache.markChatsFolded(botKey)
    clearMinimalSidebarTargetUnread(
      { kind: 'chat', bot, chat: unreadHomeChat },
      { status: 'done_unread', unread: true, liveCache }
    )
    expect(acknowledgeAgentsSpy).toHaveBeenCalledWith(['chat:sess-home'], undefined, 'explicit')
    expect(callBotRpcSpy).toHaveBeenCalledWith(bot, 'bots.chats.seen', {
      sessionIds: ['sess-home']
    })
    expect(setWorkspaceUnreadByUserSpy).not.toHaveBeenCalled()

    // Unloaded chatTree settling bot_home acks ONLY Home pane + bots.chats.seen and skips workspace clear.
    vi.clearAllMocks()
    const unloadedCache = createMinimalSidebarLiveBotCache()
    clearMinimalSidebarTargetUnread(
      { kind: 'bot_home', bot },
      { status: 'done_unread', unread: true, liveCache: unloadedCache }
    )
    expect(acknowledgeAgentsSpy).toHaveBeenCalledWith(
      [chatPaneKey('sess-home')],
      undefined,
      'explicit'
    )
    expect(callBotRpcSpy).toHaveBeenCalledWith(bot, 'bots.chats.seen', {
      sessionIds: ['sess-home']
    })
    expect(setWorkspaceUnreadByUserSpy).not.toHaveBeenCalled()

    // Live-subscribed clean tree with an unacknowledged sibling pane in store skips blanket workspace clear.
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
    expect(acknowledgeAgentsSpy).toHaveBeenCalledWith(['chat:sess-home'], undefined, 'explicit')
    expect(callBotRpcSpy).toHaveBeenCalledWith(bot, 'bots.chats.seen', {
      sessionIds: ['sess-home']
    })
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

    // Worktree target clears workspace unread on host; blocked statuses never clear unread.
    vi.clearAllMocks()
    clearMinimalSidebarTargetUnread(
      { kind: 'worktree', worktreeId: 'repo::wt-1', hostId: 'runtime:mac-mini' },
      { status: 'done_unread', unread: true, liveCache }
    )
    expect(setWorkspaceUnreadByUserSpy).toHaveBeenCalledWith(
      'repo::wt-1',
      false,
      'runtime:mac-mini'
    )

    vi.clearAllMocks()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal done BotItem fixture.
    const doneItem = {
      uid: 'item-done',
      status: 'done',
      othersLastEventId: 'e12'
    } as unknown as BotItem
    for (const blockedStatus of ['needs_you', 'failed', 'working'] as const) {
      clearMinimalSidebarTargetUnread(
        { kind: 'item', bot, uid: doneItem.uid, item: doneItem },
        { status: blockedStatus, unread: true, liveCache }
      )
      clearMinimalSidebarTargetUnread(
        { kind: 'chat', bot, chat: unreadHomeChat },
        { status: blockedStatus, unread: true, liveCache }
      )
      clearMinimalSidebarTargetUnread(
        { kind: 'bot_home', bot },
        { status: blockedStatus, unread: true, liveCache }
      )
      clearMinimalSidebarTargetUnread(
        { kind: 'worktree', worktreeId: 'repo::wt-1', hostId: 'local' },
        { status: blockedStatus, unread: true, liveCache }
      )
    }
    expect(applyBotItemActivityMarksSpy).not.toHaveBeenCalled()
    expect(markBotItemsSeenSpy).not.toHaveBeenCalled()
    expect(acknowledgeAgentsSpy).not.toHaveBeenCalled()
    expect(callBotRpcSpy).not.toHaveBeenCalled()
    expect(setWorkspaceUnreadByUserSpy).not.toHaveBeenCalled()
  })
})
