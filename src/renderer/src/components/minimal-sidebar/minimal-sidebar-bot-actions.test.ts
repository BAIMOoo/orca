// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as BotHostsModule from '@/lib/bot-hosts'
import { botRefKey } from '@/lib/bot-hosts'
import { useAppStore } from '@/store/index'
import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat, BotChatTreeRead } from '../../../../shared/bots/bot-chat-tree'
import { createMinimalSidebarLiveBotCache } from './MinimalSidebarBotSubscriptions'
import { readMinimalSidebarPrefs, resetMinimalSidebarPrefsForTest } from './minimal-sidebar-prefs'
import { recordMinimalSidebarReadEvidence } from './minimal-sidebar-prefs-read'
import {
  observeMinimalSidebarRows,
  projectMinimalSidebarReadState
} from './minimal-sidebar-read-ledger'
import type { MinimalSidebarBotGroup, MinimalSidebarRow } from './minimal-sidebar-types'
import {
  openBotSettingsForEntity,
  useMinimalSidebarBotActions
} from './use-minimal-sidebar-bot-actions'

const openBotHomeSpy = vi.fn(() => false)
const openBotSettingsPageSpy = vi.fn()
const callBotRpcSpy = vi.fn<(_bot: Bot, method: string, params: unknown) => Promise<unknown>>()
const acknowledgeAgentsSpy = vi.fn()
const setWorkspaceUnreadByUserSpy = vi.fn()
let mockReadBots: Bot[] = []

vi.mock('@/lib/bot-catalog', () => ({
  openBotHome: () => openBotHomeSpy(),
  readBots: () => mockReadBots
}))
vi.mock('@/components/bots/bot-settings-open', () => ({
  openBotSettingsPage: (...args: unknown[]) => openBotSettingsPageSpy(...args)
}))
vi.mock('@/lib/bot-hosts', async (importOriginal) => ({
  ...(await importOriginal<typeof BotHostsModule>()),
  callBotRpc: (bot: Bot, method: string, params: unknown) => callBotRpcSpy(bot, method, params)
}))

function makeTopicChat(overrides: Partial<BotChatTreeChat> & { chatId: string }): BotChatTreeChat {
  return {
    title: overrides.chatId,
    origin: 'side',
    live: 'idle',
    lastActiveAt: 500,
    unread: true,
    closed: false,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0,
    ...overrides
  }
}

function makeTopicRow(
  bot: Bot,
  chat: BotChatTreeChat,
  at: number,
  unread = true
): MinimalSidebarRow {
  const botKey = botRefKey(bot)
  return {
    id: `chat:${botKey}:${chat.chatId}`,
    kind: 'chat',
    origin: chat.origin,
    isHomeChat: false,
    isTopicChat: true,
    botKey,
    botId: bot.id,
    botName: bot.name,
    hostId: bot.hostId,
    hostLabel: 'Mac',
    title: chat.title,
    summary: '',
    status: unread ? 'done_unread' : 'idle',
    unread,
    lastActivityAt: at,
    completionPaneKey: chatPaneKey(chat.chatId),
    completionEvidence: [{ source: 'turn', at, unread }],
    repoName: '',
    branch: '',
    path: '',
    selected: false,
    target: { kind: 'chat', bot, chat }
  }
}

describe('minimal-sidebar Bot action host scope', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetMinimalSidebarPrefsForTest()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
    window.localStorage.clear()
    resetMinimalSidebarPrefsForTest()
    useAppStore.setState(useAppStore.getInitialState())
  })

  it('refuses a bare-ID settings fallback when another host owns the same Bot ID', async () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Bot fixtures.
    const localBot = {
      id: 'shared-bot',
      name: 'Local Bot',
      hostId: 'local',
      folderWorkspaceId: 'home-l'
    } as unknown as Bot
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Bot fixtures.
    const remoteBot = {
      id: 'shared-bot',
      name: 'Remote Bot',
      hostId: 'runtime:mac',
      folderWorkspaceId: 'home-r'
    } as unknown as Bot
    useAppStore.setState({
      fetchFolderWorkspaces: async () => {}
    })
    mockReadBots = [localBot, remoteBot]
    openBotHomeSpy.mockReturnValue(false)

    const opened = await openBotSettingsForEntity(remoteBot)
    expect(opened).toBe(false)
    expect(openBotSettingsPageSpy).not.toHaveBeenCalled()
  })

  it('fetches chatTree for cold Bot mark-read, records confirmed turn versions in readLedger, skips post-click turns, and never clears workspace unread blindly', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Bot fixture.
    const remoteBot = {
      id: 'shared-bot',
      name: 'Remote Bot',
      hostId: 'runtime:mac',
      folderWorkspaceId: 'home-r'
    } as unknown as Bot
    const botKey = botRefKey(remoteBot)
    useAppStore.setState({
      acknowledgeAgents: acknowledgeAgentsSpy,
      setWorkspaceUnreadByUser: setWorkspaceUnreadByUserSpy
    })

    const preClickTopic = makeTopicChat({
      chatId: 'topic-unread-1',
      title: 'Unread Topic',
      turnDone: { paneKey: chatPaneKey('topic-unread-1'), at: 500 }
    })
    const wireOnlyTopic = makeTopicChat({
      chatId: 'topic-wire-1',
      title: 'Wire Unacked Topic',
      unread: false,
      turnDone: { paneKey: chatPaneKey('topic-wire-1'), at: 800 }
    })
    const postClickTopic = makeTopicChat({
      chatId: 'topic-after-click',
      title: 'Post-click Topic',
      lastActiveAt: 1_500,
      turnDone: { paneKey: chatPaneKey('topic-after-click'), at: 1_500 }
    })
    const failedTopic = makeTopicChat({
      chatId: 'topic-failed',
      title: 'Failed Topic',
      turnVerdict: 'failure',
      turnVerdictAt: 400
    })

    const liveCache = createMinimalSidebarLiveBotCache()
    callBotRpcSpy.mockImplementation(async (_bot, method) =>
      method === 'bots.chatTree'
        ? ({
            chats: [preClickTopic, wireOnlyTopic, postClickTopic, failedTopic],
            workspaceChats: {}
          } satisfies BotChatTreeRead)
        : {}
    )
    const { result } = renderHook(() =>
      useMinimalSidebarBotActions({
        liveCache,
        onShareBot: vi.fn(),
        promptRename: vi.fn(() => Promise.resolve(null))
      })
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal cold BotGroup fixture.
    const coldGroup = {
      bot: { botKey, bot: remoteBot, offline: false },
      homeRow: null,
      topicRows: [],
      rows: []
    } as unknown as MinimalSidebarBotGroup

    await act(async () => {
      result.current.handleMarkBotRead(coldGroup)
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(callBotRpcSpy).toHaveBeenCalledWith(remoteBot, 'bots.chatTree', {
      botId: remoteBot.id
    })
    expect(callBotRpcSpy).toHaveBeenCalledWith(remoteBot, 'bots.chats.seen', {
      sessionIds: ['topic-unread-1', 'topic-wire-1']
    })
    expect(acknowledgeAgentsSpy).toHaveBeenCalledWith(
      [chatPaneKey('topic-unread-1'), chatPaneKey('topic-wire-1')],
      undefined,
      'explicit'
    )
    expect(setWorkspaceUnreadByUserSpy).not.toHaveBeenCalled()

    const ledger = readMinimalSidebarPrefs().readLedger ?? {}
    expect(ledger[`chat:${botKey}:topic-unread-1`]?.versions.turn).toMatchObject({
      at: 500,
      paneKey: chatPaneKey('topic-unread-1'),
      unread: false,
      manuallyRead: true
    })
    expect(ledger[`chat:${botKey}:topic-wire-1`]?.versions.turn).toMatchObject({
      at: 800,
      paneKey: chatPaneKey('topic-wire-1'),
      unread: false,
      manuallyRead: true
    })
    expect(ledger[`chat:${botKey}:topic-after-click`]).toBeUndefined()
    expect(ledger[`chat:${botKey}:topic-failed`]).toBeUndefined()

    // When the live subscription lands later, the pre-click turn stays read, post-click stays unread,
    // and a newer turn on the previously read topic resurfaces as done_unread even without native unread.
    const landedPre = makeTopicRow(remoteBot, preClickTopic, 500, true)
    const landedPost = makeTopicRow(remoteBot, postClickTopic, 1_500, true)
    const afterLand = observeMinimalSidebarRows(ledger, [landedPre, landedPost])
    expect(projectMinimalSidebarReadState(landedPre, afterLand)).toMatchObject({
      status: 'idle',
      canMarkUnread: true
    })
    expect(projectMinimalSidebarReadState(landedPost, afterLand)).toMatchObject({
      status: 'done_unread',
      unread: true
    })
    const nextTurn = makeTopicRow(remoteBot, preClickTopic, 2_000, false)
    expect(
      projectMinimalSidebarReadState(nextTurn, observeMinimalSidebarRows(afterLand, [nextTurn]))
        .status
    ).toBe('done_unread')
  })

  it('does not overwrite or ack a newer turn observed in readLedger while cold chatTree RPC is in flight', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Bot fixture.
    const remoteBot = {
      id: 'shared-bot',
      name: 'Remote Bot',
      hostId: 'runtime:mac',
      folderWorkspaceId: 'home-r'
    } as unknown as Bot
    const botKey = botRefKey(remoteBot)
    useAppStore.setState({
      acknowledgeAgents: acknowledgeAgentsSpy,
      setWorkspaceUnreadByUser: setWorkspaceUnreadByUserSpy
    })

    let resolveTree!: (value: BotChatTreeRead) => void
    callBotRpcSpy.mockImplementation((_bot, method) =>
      method === 'bots.chatTree'
        ? new Promise<BotChatTreeRead>((resolve) => {
            resolveTree = resolve
          })
        : Promise.resolve({})
    )

    const liveCache = createMinimalSidebarLiveBotCache()
    const { result } = renderHook(() =>
      useMinimalSidebarBotActions({
        liveCache,
        onShareBot: vi.fn(),
        promptRename: vi.fn(() => Promise.resolve(null))
      })
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal cold BotGroup fixture.
    const coldGroup = {
      bot: { botKey, bot: remoteBot, offline: false },
      homeRow: null,
      topicRows: [],
      rows: []
    } as unknown as MinimalSidebarBotGroup

    act(() => {
      result.current.handleMarkBotRead(coldGroup)
    })

    // While bots.chatTree is in flight, a newer completion (at=600) is observed for the topic.
    const staleTopic = makeTopicChat({
      chatId: 'topic-race',
      turnDone: { paneKey: chatPaneKey('topic-race'), at: 500 }
    })
    const newerRow = makeTopicRow(remoteBot, staleTopic, 600, true)
    recordMinimalSidebarReadEvidence([newerRow])

    await act(async () => {
      resolveTree({ chats: [staleTopic], workspaceChats: {} })
      await Promise.resolve()
      await Promise.resolve()
    })

    const ledger = readMinimalSidebarPrefs().readLedger ?? {}
    expect(ledger[`chat:${botKey}:topic-race`]?.versions.turn).toMatchObject({
      at: 600,
      unread: true
    })
    expect(projectMinimalSidebarReadState(newerRow, ledger).status).toBe('done_unread')
    expect(acknowledgeAgentsSpy).not.toHaveBeenCalled()
    expect(callBotRpcSpy).not.toHaveBeenCalledWith(remoteBot, 'bots.chats.seen', expect.anything())
    expect(setWorkspaceUnreadByUserSpy).not.toHaveBeenCalled()
  })
})
