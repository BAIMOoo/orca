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
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { createGlobalSettingsFixture } from '../../../../shared/settings/global-settings-test-fixture'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'

const ownChatsMock = vi.hoisted(() => ({
  byBotKey: new Map<string, readonly { paneKey: string; title: string }[]>()
}))

vi.mock('@/lib/bot-own-work', () => ({
  useBotOwnChats: (bot: { hostId: string; id: string } | null) =>
    bot ? ownChatsMock.byBotKey.get(`${bot.hostId}\u0000${bot.id}`) : undefined
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: () => new Promise(() => {})
}))

import { getBotPixelAvatarDataUri } from './bot-pixel-avatars'
import { useBotChatIdentity, useBotChatOwner } from './use-bot-chat-identity'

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
  ownChatsMock.byBotKey.clear()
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
  ownChatsMock.byBotKey.clear()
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
  it('resolves Home Chat, external threads, and same-host confirmed Topic Chats with unified pixel avatar', () => {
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

  it('resolves tabless Topic Chats from own-chats list without claiming unowned sessions', () => {
    ownChatsMock.byBotKey.set(`${LOCAL_EXECUTION_HOST_ID}\u0000local-bot`, [
      { paneKey: chatPaneKey('history-topic'), title: 'Release topic' }
    ])

    const known = renderHook(() => useBotChatIdentity(BOT_HOME, 'history-topic', { kind: 'local' }))
    expect(known.result.current?.id).toBe('local-bot')

    const unowned = renderHook(() =>
      useBotChatIdentity(BOT_HOME, 'background-look-around', { kind: 'local' })
    )
    expect(unowned.result.current).toBeNull()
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

    const onPaired = renderHook(() =>
      useBotChatIdentity(
        BOT_HOME,
        'paired-topic-1',
        { kind: 'environment', environmentId: 'env-1' },
        'tab-paired-topic'
      )
    )
    expect(onPaired.result.current?.id).toBe('paired-bot')

    // Local target must never claim a topic tab hosted on the paired server.
    const wrongHost = renderHook(() =>
      useBotChatIdentity(BOT_HOME, 'paired-topic-1', { kind: 'local' }, 'tab-paired-topic')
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
    const topicTab = makeChatTab('tab-topic-off', BOT_HOME, 'topic-off', LOCAL_EXECUTION_HOST_ID)
    useAppStore.setState({ unifiedTabsByWorktree: { [BOT_HOME]: [topicTab] } })

    const res = renderHook(() =>
      useBotChatIdentity(BOT_HOME, 'topic-off', { kind: 'local' }, 'tab-topic-off')
    )
    expect(res.result.current).toBeNull()
  })
})
