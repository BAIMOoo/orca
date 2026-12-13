// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  resetMinimalSidebarPrefsForTest,
  setMinimalSidebarEnabled
} from '@/components/minimal-sidebar/minimal-sidebar-prefs-store'
import { publishBots, setBotHostListing, stampBotHost } from '@/lib/bot-catalog-snapshot'
import { useAppStore } from '@/store'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { createGlobalSettingsFixture } from '../../../../shared/settings/global-settings-test-fixture'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'

const hostMocks = vi.hoisted(() => ({
  ownChatsByBotKey: new Map<string, readonly { paneKey: string; title: string }[]>(),
  treeChatsByBotKey: new Map<string, readonly BotChatTreeChat[]>()
}))

vi.mock('@/lib/bot-own-work', () => ({
  useBotOwnChats: (bot: { hostId: string; id: string } | null) =>
    bot ? hostMocks.ownChatsByBotKey.get(`${bot.hostId}\u0000${bot.id}`) : undefined
}))
vi.mock('./use-bot-chat-tree', () => ({
  useBotOwnChatTree: (bot: { hostId: string; id: string } | null) => ({
    chats: bot ? (hostMocks.treeChatsByBotKey.get(`${bot.hostId}\u0000${bot.id}`) ?? []) : []
  })
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: () => new Promise(() => {})
}))

import { getBotPixelAvatarDataUri } from './bot-pixel-avatars'
import { useBotChatIdentity, useBotChatOwner, useBotChatSessionRole } from './use-bot-chat-identity'

const PAIRED_HOST: ExecutionHostId = 'runtime:env-1'
const BOT_HOME = folderWorkspaceKey('home-1')
const REGULAR_FOLDER = folderWorkspaceKey('user-proj')
const GIT_WORKTREE = 'repo:proj::wt-1'

function makeChatTab(
  id: string,
  worktreeId: string,
  sessionId: string,
  executionHostId?: ExecutionHostId
): Tab {
  return {
    id,
    entityId: sessionId,
    groupId: 'group-1',
    worktreeId,
    contentType: 'agent-session',
    label: id,
    customLabel: null,
    color: null,
    sortOrder: 0,
    createdAt: 1,
    ...(executionHostId ? { executionHostId } : {})
  }
}

function makeTreeChat(overrides: Partial<BotChatTreeChat> & { chatId: string }): BotChatTreeChat {
  return {
    title: overrides.chatId,
    origin: 'side',
    live: 'idle',
    lastActiveAt: 1,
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

const localBot = makeTestBot({
  id: 'local-bot',
  name: 'Atlas',
  folderWorkspaceId: 'home-1',
  chatSessionId: 'home-session',
  avatar: 'mascot:A1'
})

const pairedBot = stampBotHost(
  PAIRED_HOST,
  makeTestBot({
    id: 'paired-bot',
    name: 'Atlas Remote',
    folderWorkspaceId: 'home-1',
    chatSessionId: 'paired-home-session',
    avatar: 'mascot:B1'
  })
)

beforeEach(() => {
  hostMocks.ownChatsByBotKey.clear()
  hostMocks.treeChatsByBotKey.clear()
  window.localStorage.clear()
  resetMinimalSidebarPrefsForTest()
  useAppStore.setState(
    {
      ...useAppStore.getInitialState(),
      settings: createGlobalSettingsFixture({ botsEnabled: true }),
      folderWorkspaces: [
        makeFolderWorkspace({
          id: 'home-1',
          externalConversations: [
            {
              source: 'slack',
              externalId: 'C1:1700000000.000100',
              sessionId: 'slack-thread-1',
              agent: 'claude',
              paneKey: chatPaneKey('slack-thread-1'),
              bot: { kind: 'bot', botId: 'local-bot' },
              createdAt: 1
            }
          ]
        }),
        makeFolderWorkspace({ id: 'user-proj' })
      ]
    },
    true
  )
  setBotHostListing({
    hosts: [
      { hostId: LOCAL_EXECUTION_HOST_ID, state: 'live' },
      { hostId: PAIRED_HOST, state: 'live' }
    ],
    updateNeeded: []
  })
  publishBots([localBot], { threadReplies: false, webhooks: false }, LOCAL_EXECUTION_HOST_ID)
  publishBots([pairedBot], { threadReplies: false, webhooks: false }, PAIRED_HOST)
})

afterEach(() => {
  cleanup()
  hostMocks.ownChatsByBotKey.clear()
  hostMocks.treeChatsByBotKey.clear()
  window.localStorage.clear()
  resetMinimalSidebarPrefsForTest()
  setBotHostListing({
    hosts: [{ hostId: LOCAL_EXECUTION_HOST_ID, state: 'live' }],
    updateNeeded: []
  })
  publishBots([])
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('useBotChatIdentity and useBotChatOwner', () => {
  it('resolves Home Chat, external threads, and host-confirmed Topic Chats with unified pixel avatar', () => {
    setMinimalSidebarEnabled(true)
    const topicTab = makeChatTab(
      'tab-topic-1',
      BOT_HOME,
      'topic-session-1',
      LOCAL_EXECUTION_HOST_ID
    )
    useAppStore.setState({
      unifiedTabsByWorktree: { [BOT_HOME]: [topicTab] }
    })
    hostMocks.ownChatsByBotKey.set(`${LOCAL_EXECUTION_HOST_ID}\u0000local-bot`, [
      { paneKey: chatPaneKey('topic-session-1'), title: 'Release topic' }
    ])
    hostMocks.treeChatsByBotKey.set(`${LOCAL_EXECUTION_HOST_ID}\u0000local-bot`, [
      makeTreeChat({ chatId: 'home-session', origin: 'home' }),
      makeTreeChat({ chatId: 'topic-session-1', origin: 'side' }),
      makeTreeChat({ chatId: 'closed-topic-1', origin: 'side', closed: true })
    ])

    const home = renderHook(() => useBotChatIdentity(BOT_HOME, 'home-session', { kind: 'local' }))
    expect(home.result.current?.id).toBe('local-bot')

    const slack = renderHook(() =>
      useBotChatIdentity(BOT_HOME, 'slack-thread-1', { kind: 'local' })
    )
    expect(slack.result.current?.id).toBe('local-bot')

    const closedTopic = renderHook(() =>
      useBotChatIdentity(BOT_HOME, 'closed-topic-1', { kind: 'local' })
    )
    expect(closedTopic.result.current?.id).toBe('local-bot')

    const topicOwner = renderHook(() =>
      useBotChatOwner({
        tabId: 'tab-topic-1',
        sessionId: 'topic-session-1',
        target: { kind: 'local' }
      })
    )
    expect(topicOwner.result.current.bot?.id).toBe('local-bot')
    expect(topicOwner.result.current.turnBot).toEqual({
      name: 'Atlas',
      src: getBotPixelAvatarDataUri('local-bot'),
      outfit: null,
      fallback: 'A'
    })
  })

  it('never attributes leaf or non-leaf structured workers in the Bot Home workspace as the Bot speaker (B4)', () => {
    const leafWorkerTab = makeChatTab(
      'tab-leaf-worker',
      BOT_HOME,
      'worker-leaf-1',
      LOCAL_EXECUTION_HOST_ID
    )
    const nestedWorkerTab = makeChatTab(
      'tab-nested-worker',
      BOT_HOME,
      'worker-nested-1',
      LOCAL_EXECUTION_HOST_ID
    )
    useAppStore.setState({
      unifiedTabsByWorktree: { [BOT_HOME]: [leafWorkerTab, nestedWorkerTab] }
    })
    hostMocks.ownChatsByBotKey.set(`${LOCAL_EXECUTION_HOST_ID}\u0000local-bot`, [
      { paneKey: chatPaneKey('real-topic-1'), title: 'Real topic' }
    ])
    // Host omits leaf worker from top-level chats (partitionWorkerChats) and lists both workers under Home.
    hostMocks.treeChatsByBotKey.set(`${LOCAL_EXECUTION_HOST_ID}\u0000local-bot`, [
      makeTreeChat({
        chatId: 'home-session',
        origin: 'home',
        running: [
          {
            key: 'worker:d-leaf',
            title: 'Leaf worker',
            state: 'running',
            startedAt: 1,
            paneKey: chatPaneKey('worker-leaf-1')
          },
          {
            key: 'worker:d-nested',
            title: 'Nested worker',
            state: 'running',
            startedAt: 2,
            paneKey: chatPaneKey('worker-nested-1')
          }
        ],
        runningTotal: 2
      }),
      makeTreeChat({ chatId: 'worker-nested-1', origin: 'side' }),
      makeTreeChat({ chatId: 'real-topic-1', origin: 'side' })
    ])

    for (const minimal of [false, true]) {
      setMinimalSidebarEnabled(minimal)

      const leafOwner = renderHook(() =>
        useBotChatOwner({
          tabId: 'tab-leaf-worker',
          sessionId: 'worker-leaf-1',
          target: { kind: 'local' }
        })
      )
      expect(leafOwner.result.current.bot).toBeNull()
      expect(leafOwner.result.current.turnBot).toBeNull()

      const nestedOwner = renderHook(() =>
        useBotChatOwner({
          tabId: 'tab-nested-worker',
          sessionId: 'worker-nested-1',
          target: { kind: 'local' }
        })
      )
      expect(nestedOwner.result.current.bot).toBeNull()
      expect(nestedOwner.result.current.turnBot).toBeNull()
    }
  })

  it('keeps old-host /clear Home continuations classified as Home rather than Topic', () => {
    hostMocks.treeChatsByBotKey.set(`${LOCAL_EXECUTION_HOST_ID}\u0000local-bot`, [
      makeTreeChat({
        chatId: 'home-session',
        liveSessionId: 'home-session-cleared',
        origin: 'home'
      })
    ])

    const role = renderHook(() => useBotChatSessionRole(localBot, 'home-session-cleared', BOT_HOME))
    expect(role.result.current).toEqual({ kind: 'home', homeOf: 'owner' })
  })

  it('keeps twin-host bots isolated and never fabricates a bot identity for regular project chats', () => {
    setMinimalSidebarEnabled(true)
    const pairedTopicTab = makeChatTab('tab-paired-topic', BOT_HOME, 'paired-topic-1', PAIRED_HOST)
    const regularFolderTab = makeChatTab(
      'tab-regular-folder',
      REGULAR_FOLDER,
      'proj-session-1',
      LOCAL_EXECUTION_HOST_ID
    )
    const gitTab = makeChatTab('tab-git', GIT_WORKTREE, 'git-session-1', LOCAL_EXECUTION_HOST_ID)
    useAppStore.setState({
      unifiedTabsByWorktree: {
        [BOT_HOME]: [pairedTopicTab],
        [REGULAR_FOLDER]: [regularFolderTab],
        [GIT_WORKTREE]: [gitTab]
      }
    })
    hostMocks.ownChatsByBotKey.set(`${PAIRED_HOST}\u0000paired-bot`, [
      { paneKey: chatPaneKey('paired-topic-1'), title: 'Paired topic' }
    ])

    const onPaired = renderHook(() =>
      useBotChatIdentity(BOT_HOME, 'paired-topic-1', {
        kind: 'environment',
        environmentId: 'env-1'
      })
    )
    expect(onPaired.result.current?.id).toBe('paired-bot')

    // Local target must never claim a topic chat hosted on the paired server.
    const wrongHost = renderHook(() =>
      useBotChatIdentity(BOT_HOME, 'paired-topic-1', { kind: 'local' })
    )
    expect(wrongHost.result.current).toBeNull()

    const regularFolder = renderHook(() =>
      useBotChatOwner({
        tabId: 'tab-regular-folder',
        sessionId: 'proj-session-1',
        target: { kind: 'local' }
      })
    )
    expect(regularFolder.result.current.bot).toBeNull()
    expect(regularFolder.result.current.turnBot).toBeNull()

    const gitWorktree = renderHook(() =>
      useBotChatOwner({
        tabId: 'tab-git',
        sessionId: 'git-session-1',
        target: { kind: 'local' }
      })
    )
    expect(gitWorktree.result.current.bot).toBeNull()
    expect(gitWorktree.result.current.turnBot).toBeNull()
  })

  it('returns null when bots are disabled', () => {
    useAppStore.setState({ settings: createGlobalSettingsFixture({ botsEnabled: false }) })
    hostMocks.ownChatsByBotKey.set(`${LOCAL_EXECUTION_HOST_ID}\u0000local-bot`, [
      { paneKey: chatPaneKey('topic-off'), title: 'Topic' }
    ])

    const res = renderHook(() => useBotChatIdentity(BOT_HOME, 'topic-off', { kind: 'local' }))
    expect(res.result.current).toBeNull()
  })
})
