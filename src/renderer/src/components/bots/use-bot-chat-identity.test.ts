// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  resetMinimalSidebarPrefsForTest,
  setMinimalSidebarEnabled
} from '@/components/minimal-sidebar/minimal-sidebar-prefs-store'
import { publishBots, setBotHostListing, stampBotHost } from '@/lib/bot-catalog-snapshot'
import { useAppStore } from '@/store'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import type { BotChatTreeChat, BotChatTreeRead } from '../../../../shared/bots/bot-chat-tree'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { createGlobalSettingsFixture } from '../../../../shared/settings/global-settings-test-fixture'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'

const hostMocks = vi.hoisted(
  (): {
    ownChatsByBotKey: Map<string, readonly { paneKey: string; title: string }[]>
    paginatedChatTree: BotChatTreeRead | null
  } => ({
    ownChatsByBotKey: new Map(),
    paginatedChatTree: null
  })
)

vi.mock('@/lib/bot-own-work', () => ({
  useBotOwnChats: (bot: { hostId: string; id: string } | null) =>
    bot ? hostMocks.ownChatsByBotKey.get(`${bot.hostId}\u0000${bot.id}`) : undefined
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (_target: unknown, method: string) =>
    method === 'bots.chatTree' && hostMocks.paginatedChatTree
      ? Promise.resolve(hostMocks.paginatedChatTree)
      : new Promise(() => {})
}))

import { getBotPixelAvatarDataUri } from './bot-pixel-avatars'
import { useBotChatIdentity, useBotChatOwner, useBotChatSessionRole } from './use-bot-chat-identity'

const PAIRED_HOST: ExecutionHostId = 'runtime:env-1'
const BOT_HOME = folderWorkspaceKey('home-1')
const REGULAR_FOLDER = folderWorkspaceKey('user-proj')
const GIT_WORKTREE = 'repo:proj::wt-1'

const flush = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)))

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
  hostMocks.paginatedChatTree = null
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
  hostMocks.paginatedChatTree = null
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
  it('resolves Home Chat, external threads, and bots.chats.own Topic Chats with unified pixel avatar', () => {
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

    const home = renderHook(() => useBotChatIdentity(BOT_HOME, 'home-session', { kind: 'local' }))
    expect(home.result.current?.id).toBe('local-bot')

    const slack = renderHook(() =>
      useBotChatIdentity(BOT_HOME, 'slack-thread-1', { kind: 'local' })
    )
    expect(slack.result.current?.id).toBe('local-bot')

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

  it('keeps leaf and evicted nested structured workers off Bot speaker identity regardless of chatTree pagination (B4)', async () => {
    const leafWorkerTab = makeChatTab(
      'tab-leaf-worker',
      BOT_HOME,
      'worker-leaf-1',
      LOCAL_EXECUTION_HOST_ID
    )
    const evictedNestedWorkerTab = makeChatTab(
      'tab-nested-evicted',
      BOT_HOME,
      'worker-nested-evicted',
      LOCAL_EXECUTION_HOST_ID
    )
    useAppStore.setState({
      unifiedTabsByWorktree: { [BOT_HOME]: [leafWorkerTab, evictedNestedWorkerTab] }
    })
    // Host `bots.chats.own` (`isBotOwnChat`) excludes both leaf and nested structured workers.
    hostMocks.ownChatsByBotKey.set(`${LOCAL_EXECUTION_HOST_ID}\u0000local-bot`, [
      { paneKey: chatPaneKey('real-topic-1'), title: 'Real topic' }
    ])
    // Paginated `bots.chatTree` retains `worker-nested-evicted` as an `origin: 'side'` parent row
    // while evicting it from Home's page-1 `finished` slice (4 settled workers, only 2 newest shown).
    hostMocks.paginatedChatTree = {
      workspaceChats: {},
      chats: [
        makeTreeChat({
          chatId: 'home-session',
          origin: 'home',
          finished: [
            {
              key: 'worker:newer-4',
              title: 'Newer worker 4',
              state: 'done',
              startedAt: 40,
              settledAt: 41,
              paneKey: chatPaneKey('worker-newer-4')
            },
            {
              key: 'worker:newer-3',
              title: 'Newer worker 3',
              state: 'done',
              startedAt: 30,
              settledAt: 31,
              paneKey: chatPaneKey('worker-newer-3')
            }
          ],
          finishedTotal: 4
        }),
        makeTreeChat({
          chatId: 'worker-nested-evicted',
          origin: 'side',
          finished: [
            {
              key: 'worker:sub-1',
              title: 'Sub worker',
              state: 'done',
              startedAt: 11,
              settledAt: 12,
              paneKey: chatPaneKey('worker-sub-1')
            }
          ],
          finishedTotal: 1
        }),
        makeTreeChat({ chatId: 'real-topic-1', origin: 'side' })
      ]
    }

    for (const minimal of [false, true]) {
      setMinimalSidebarEnabled(minimal)

      const leafOwner = renderHook(() =>
        useBotChatOwner({
          tabId: 'tab-leaf-worker',
          sessionId: 'worker-leaf-1',
          target: { kind: 'local' }
        })
      )
      const evictedNestedOwner = renderHook(() =>
        useBotChatOwner({
          tabId: 'tab-nested-evicted',
          sessionId: 'worker-nested-evicted',
          target: { kind: 'local' }
        })
      )
      await flush()

      expect(leafOwner.result.current.bot).toBeNull()
      expect(leafOwner.result.current.turnBot).toBeNull()
      expect(evictedNestedOwner.result.current.bot).toBeNull()
      expect(evictedNestedOwner.result.current.turnBot).toBeNull()

      leafOwner.unmount()
      evictedNestedOwner.unmount()
    }
  })

  it('keeps old-host /clear Home continuations classified as Home and preserves Bot speaker identity', async () => {
    setMinimalSidebarEnabled(true)
    const clearedHomeTab = makeChatTab(
      'tab-home-cleared',
      BOT_HOME,
      'home-session-cleared',
      LOCAL_EXECUTION_HOST_ID
    )
    useAppStore.setState({
      unifiedTabsByWorktree: { [BOT_HOME]: [clearedHomeTab] }
    })
    hostMocks.ownChatsByBotKey.set(`${LOCAL_EXECUTION_HOST_ID}\u0000local-bot`, [
      { paneKey: chatPaneKey('real-topic-1'), title: 'Real topic' }
    ])
    hostMocks.paginatedChatTree = {
      workspaceChats: {},
      chats: [
        makeTreeChat({
          chatId: 'home-session',
          liveSessionId: 'home-session-cleared',
          origin: 'home'
        }),
        makeTreeChat({
          chatId: 'worker-nested-evicted',
          liveSessionId: 'worker-nested-cleared',
          origin: 'side'
        }),
        makeTreeChat({ chatId: 'real-topic-1', origin: 'side' })
      ]
    }

    const role = renderHook(() => useBotChatSessionRole(localBot, 'home-session-cleared', BOT_HOME))
    const owner = renderHook(() =>
      useBotChatOwner({
        tabId: 'tab-home-cleared',
        sessionId: 'home-session-cleared',
        target: { kind: 'local' }
      })
    )
    const nonHomeCleared = renderHook(() =>
      useBotChatSessionRole(localBot, 'worker-nested-cleared', BOT_HOME)
    )
    await flush()

    expect(role.result.current).toEqual({ kind: 'home', homeOf: 'owner' })
    expect(owner.result.current.bot?.id).toBe('local-bot')
    expect(owner.result.current.turnBot).toEqual({
      name: 'Atlas',
      src: getBotPixelAvatarDataUri('local-bot'),
      outfit: null,
      fallback: 'A'
    })
    expect(nonHomeCleared.result.current).toBeNull()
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
