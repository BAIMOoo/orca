// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  resetMinimalSidebarPrefsForTest,
  setMinimalSidebarEnabled
} from '@/components/minimal-sidebar/minimal-sidebar-prefs-store'
import { publishBots, setBotHostListing } from '@/lib/bot-catalog-snapshot'
import { useAppStore } from '@/store'
import { chatPaneKey } from '../../../../../../shared/agent-session/view/chat-pane-address'
import type { BotChatTreeChat } from '../../../../../../shared/bots/bot-chat-tree'
import { makeTestBot } from '../../../../../../shared/bots/bot.test-fixture'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import { createGlobalSettingsFixture } from '../../../../../../shared/settings/global-settings-test-fixture'
import { folderWorkspaceKey } from '../../../../../../shared/workspace/identity/workspace-scope'
import type { Tab } from '../../../../../../shared/workspace-layout/tab-groups/tab-types'
import { BOT_MASCOT_URLS } from '../../../bots/bot-mascots'
import { getBotPixelAvatarDataUri } from '../../../bots/bot-pixel-avatars'

const hostMocks = vi.hoisted(() => ({
  ownChatsByBotKey: new Map<string, readonly { paneKey: string; title: string }[]>(),
  treeChatsByBotKey: new Map<string, readonly BotChatTreeChat[]>()
}))

vi.mock('@/lib/bot-own-work', () => ({
  useBotOwnChats: (bot: { hostId: string; id: string } | null) =>
    bot ? hostMocks.ownChatsByBotKey.get(`${bot.hostId}\u0000${bot.id}`) : undefined
}))
vi.mock('../../../bots/use-bot-chat-tree', () => ({
  useBotOwnChatTree: (bot: { hostId: string; id: string } | null) => ({
    chats: bot ? (hostMocks.treeChatsByBotKey.get(`${bot.hostId}\u0000${bot.id}`) ?? []) : []
  })
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: () => new Promise(() => {})
}))
vi.mock('./use-structured-chat-pane-actions', () => ({
  useStructuredChatPaneActions: () => ({ onSplitRight: vi.fn() })
}))
vi.mock('../../appearance/NativeChatSettingsButton', () => ({
  NativeChatSettingsButton: () => <button type="button" aria-label="Chat settings" />
}))

import { NativeChatPaneHeader } from './NativeChatPaneHeader'

const BOT_HOME = folderWorkspaceKey('atlas-home')
const USER_WORKTREE = 'repo:orca::main'

const atlasBot = makeTestBot({
  id: 'atlas-bot',
  name: 'Atlas Release Coordinator',
  folderWorkspaceId: 'atlas-home',
  chatSessionId: 'atlas-home-session',
  avatar: 'mascot:A1'
})

function makeTab(id: string, worktreeId: string, sessionId: string): Tab {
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
    executionHostId: LOCAL_EXECUTION_HOST_ID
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

beforeEach(() => {
  hostMocks.ownChatsByBotKey.clear()
  hostMocks.treeChatsByBotKey.clear()
  window.localStorage.clear()
  resetMinimalSidebarPrefsForTest()
  useAppStore.setState(
    {
      ...useAppStore.getInitialState(),
      workspaceSessionReady: true,
      settings: createGlobalSettingsFixture({ botsEnabled: true }),
      unifiedTabsByWorktree: {
        [BOT_HOME]: [
          makeTab('home-tab', BOT_HOME, 'atlas-home-session'),
          makeTab('home-cleared-tab', BOT_HOME, 'atlas-home-cleared'),
          makeTab('topic-tab', BOT_HOME, 'atlas-topic-session'),
          makeTab('leaf-worker-tab', BOT_HOME, 'atlas-leaf-worker'),
          makeTab('nested-worker-tab', BOT_HOME, 'atlas-nested-worker')
        ],
        [USER_WORKTREE]: [makeTab('project-tab', USER_WORKTREE, 'project-session')]
      }
    },
    true
  )
  setBotHostListing({
    hosts: [{ hostId: LOCAL_EXECUTION_HOST_ID, state: 'live' }],
    updateNeeded: []
  })
  publishBots([atlasBot], { threadReplies: false, webhooks: false }, LOCAL_EXECUTION_HOST_ID)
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

function renderHeader(tabId: string, worktreeId: string, sessionId: string) {
  return render(
    <TooltipProvider>
      <NativeChatPaneHeader
        tabId={tabId}
        worktreeId={worktreeId}
        groupId="group-1"
        nativeChat={{ sessionId, agent: 'claude' }}
        focused
        colorScheme="light"
      />
    </TooltipProvider>
  )
}

describe('NativeChatPaneHeader Bot Home, Topic Chat, and Worker identity', () => {
  it('renders the Bot Topic badge for host-confirmed Topic Chats and follows minimal-mode avatar toggle', () => {
    setMinimalSidebarEnabled(true)
    hostMocks.ownChatsByBotKey.set(`${LOCAL_EXECUTION_HOST_ID}\u0000atlas-bot`, [
      { paneKey: chatPaneKey('atlas-topic-session'), title: 'Release topic' }
    ])
    const { container } = renderHeader('topic-tab', BOT_HOME, 'atlas-topic-session')

    expect(container.querySelector('[data-bot-home-banner]')).toBeNull()
    const badge = container.querySelector<HTMLElement>('[data-bot-topic-badge]')
    expect(badge?.querySelector('[data-bot-topic-badge-name]')?.textContent).toBe(
      'Atlas Release Coordinator'
    )
    expect(badge?.querySelector<HTMLImageElement>('img')?.getAttribute('src')).toBe(
      getBotPixelAvatarDataUri('atlas-bot')
    )

    act(() => setMinimalSidebarEnabled(false))
    expect(badge?.querySelector<HTMLImageElement>('img')?.getAttribute('src')).toBe(
      BOT_MASCOT_URLS.A1
    )
  })

  it('keeps Home Chat and old-host /clear Home continuations on BotHomeBanner without a Topic badge', () => {
    setMinimalSidebarEnabled(true)
    const home = renderHeader('home-tab', BOT_HOME, 'atlas-home-session')
    expect(
      home.container
        .querySelector<HTMLImageElement>('[data-bot-home-banner] img')
        ?.getAttribute('src')
    ).toBe(getBotPixelAvatarDataUri('atlas-bot'))
    expect(home.container.querySelector('[data-bot-topic-badge]')).toBeNull()
    home.unmount()

    hostMocks.treeChatsByBotKey.set(`${LOCAL_EXECUTION_HOST_ID}\u0000atlas-bot`, [
      makeTreeChat({
        chatId: 'atlas-home-session',
        liveSessionId: 'atlas-home-cleared',
        origin: 'home'
      })
    ])
    const clearedHome = renderHeader('home-cleared-tab', BOT_HOME, 'atlas-home-cleared')
    expect(clearedHome.container.querySelector('[data-bot-home-banner]')).not.toBeNull()
    expect(clearedHome.container.querySelector('[data-bot-topic-badge]')).toBeNull()
  })

  it('never renders a Bot banner or Topic badge on leaf or nested structured workers in Bot Home (B4)', () => {
    hostMocks.ownChatsByBotKey.set(`${LOCAL_EXECUTION_HOST_ID}\u0000atlas-bot`, [
      { paneKey: chatPaneKey('atlas-topic-session'), title: 'Release topic' }
    ])
    hostMocks.treeChatsByBotKey.set(`${LOCAL_EXECUTION_HOST_ID}\u0000atlas-bot`, [
      makeTreeChat({
        chatId: 'atlas-home-session',
        origin: 'home',
        running: [
          {
            key: 'worker:leaf',
            title: 'Leaf worker',
            state: 'running',
            startedAt: 1,
            paneKey: chatPaneKey('atlas-leaf-worker')
          },
          {
            key: 'worker:nested',
            title: 'Nested worker',
            state: 'running',
            startedAt: 2,
            paneKey: chatPaneKey('atlas-nested-worker')
          }
        ],
        runningTotal: 2
      }),
      makeTreeChat({ chatId: 'atlas-nested-worker', origin: 'side' }),
      makeTreeChat({ chatId: 'atlas-topic-session', origin: 'side' })
    ])

    for (const minimal of [false, true]) {
      setMinimalSidebarEnabled(minimal)

      const leaf = renderHeader('leaf-worker-tab', BOT_HOME, 'atlas-leaf-worker')
      expect(leaf.container.querySelector('[data-bot-home-banner]')).toBeNull()
      expect(leaf.container.querySelector('[data-bot-topic-badge]')).toBeNull()
      leaf.unmount()

      const nested = renderHeader('nested-worker-tab', BOT_HOME, 'atlas-nested-worker')
      expect(nested.container.querySelector('[data-bot-home-banner]')).toBeNull()
      expect(nested.container.querySelector('[data-bot-topic-badge]')).toBeNull()
      nested.unmount()
    }
  })

  it('never renders a Bot banner or Topic badge on regular non-Bot project chats', () => {
    setMinimalSidebarEnabled(true)
    const { container } = renderHeader('project-tab', USER_WORKTREE, 'project-session')

    expect(container.querySelector('[data-bot-home-banner]')).toBeNull()
    expect(container.querySelector('[data-bot-topic-badge]')).toBeNull()
  })
})
