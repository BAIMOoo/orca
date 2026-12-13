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
import type { BotChatTreeChat, BotChatTreeRead } from '../../../../../../shared/bots/bot-chat-tree'
import { makeTestBot } from '../../../../../../shared/bots/bot.test-fixture'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import { createGlobalSettingsFixture } from '../../../../../../shared/settings/global-settings-test-fixture'
import { folderWorkspaceKey } from '../../../../../../shared/workspace/identity/workspace-scope'
import type { Tab } from '../../../../../../shared/workspace-layout/tab-groups/tab-types'
import { BOT_MASCOT_URLS } from '../../../bots/bot-mascots'
import { getBotPixelAvatarDataUri } from '../../../bots/bot-pixel-avatars'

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
vi.mock('./use-structured-chat-pane-actions', () => ({
  useStructuredChatPaneActions: () => ({ onSplitRight: vi.fn() })
}))
vi.mock('../../appearance/NativeChatSettingsButton', () => ({
  NativeChatSettingsButton: () => <button type="button" aria-label="Chat settings" />
}))

import { NativeChatPaneHeader } from './NativeChatPaneHeader'

const BOT_HOME = folderWorkspaceKey('atlas-home')
const USER_WORKTREE = 'repo:orca::main'

const flush = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)))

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
  hostMocks.paginatedChatTree = null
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
          makeTab('evicted-nested-worker-tab', BOT_HOME, 'atlas-nested-evicted')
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

  it('keeps Home Chat and old-host /clear Home continuations on BotHomeBanner without a Topic badge', async () => {
    setMinimalSidebarEnabled(true)
    const home = renderHeader('home-tab', BOT_HOME, 'atlas-home-session')
    expect(
      home.container
        .querySelector<HTMLImageElement>('[data-bot-home-banner] img')
        ?.getAttribute('src')
    ).toBe(getBotPixelAvatarDataUri('atlas-bot'))
    expect(home.container.querySelector('[data-bot-topic-badge]')).toBeNull()
    home.unmount()

    hostMocks.ownChatsByBotKey.set(`${LOCAL_EXECUTION_HOST_ID}\u0000atlas-bot`, [
      { paneKey: chatPaneKey('atlas-topic-session'), title: 'Release topic' }
    ])
    hostMocks.paginatedChatTree = {
      workspaceChats: {},
      chats: [
        makeTreeChat({
          chatId: 'atlas-home-session',
          liveSessionId: 'atlas-home-cleared',
          origin: 'home'
        }),
        makeTreeChat({ chatId: 'atlas-topic-session', origin: 'side' })
      ]
    }
    const clearedHome = renderHeader('home-cleared-tab', BOT_HOME, 'atlas-home-cleared')
    await flush()

    expect(
      clearedHome.container
        .querySelector<HTMLImageElement>('[data-bot-home-banner] img')
        ?.getAttribute('src')
    ).toBe(getBotPixelAvatarDataUri('atlas-bot'))
    expect(clearedHome.container.querySelector('[data-bot-topic-badge]')).toBeNull()
  })

  it('never renders a Bot banner or Topic badge on leaf or page-evicted nested structured workers in Bot Home (B4)', async () => {
    hostMocks.ownChatsByBotKey.set(`${LOCAL_EXECUTION_HOST_ID}\u0000atlas-bot`, [
      { paneKey: chatPaneKey('atlas-topic-session'), title: 'Release topic' }
    ])
    hostMocks.paginatedChatTree = {
      workspaceChats: {},
      chats: [
        makeTreeChat({
          chatId: 'atlas-home-session',
          origin: 'home',
          finished: [
            {
              key: 'worker:newer-4',
              title: 'Newer 4',
              state: 'done',
              startedAt: 40,
              settledAt: 41,
              paneKey: chatPaneKey('atlas-worker-4')
            },
            {
              key: 'worker:newer-3',
              title: 'Newer 3',
              state: 'done',
              startedAt: 30,
              settledAt: 31,
              paneKey: chatPaneKey('atlas-worker-3')
            }
          ],
          finishedTotal: 4
        }),
        makeTreeChat({
          chatId: 'atlas-nested-evicted',
          origin: 'side',
          finished: [
            {
              key: 'worker:sub-1',
              title: 'Sub worker',
              state: 'done',
              startedAt: 11,
              settledAt: 12,
              paneKey: chatPaneKey('atlas-sub-1')
            }
          ],
          finishedTotal: 1
        }),
        makeTreeChat({ chatId: 'atlas-topic-session', origin: 'side' })
      ]
    }

    for (const minimal of [false, true]) {
      setMinimalSidebarEnabled(minimal)

      const leaf = renderHeader('leaf-worker-tab', BOT_HOME, 'atlas-leaf-worker')
      const evictedNested = renderHeader(
        'evicted-nested-worker-tab',
        BOT_HOME,
        'atlas-nested-evicted'
      )
      await flush()

      expect(leaf.container.querySelector('[data-bot-home-banner]')).toBeNull()
      expect(leaf.container.querySelector('[data-bot-topic-badge]')).toBeNull()
      expect(evictedNested.container.querySelector('[data-bot-home-banner]')).toBeNull()
      expect(evictedNested.container.querySelector('[data-bot-topic-badge]')).toBeNull()

      leaf.unmount()
      evictedNested.unmount()
    }
  })

  it('never renders a Bot banner or Topic badge on regular non-Bot project chats', () => {
    setMinimalSidebarEnabled(true)
    const { container } = renderHeader('project-tab', USER_WORKTREE, 'project-session')

    expect(container.querySelector('[data-bot-home-banner]')).toBeNull()
    expect(container.querySelector('[data-bot-topic-badge]')).toBeNull()
  })
})
