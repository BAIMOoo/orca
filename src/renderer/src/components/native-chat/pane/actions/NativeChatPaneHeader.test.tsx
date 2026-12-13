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
import { makeTestBot } from '../../../../../../shared/bots/bot.test-fixture'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import { createGlobalSettingsFixture } from '../../../../../../shared/settings/global-settings-test-fixture'
import { folderWorkspaceKey } from '../../../../../../shared/workspace/identity/workspace-scope'
import type { Tab } from '../../../../../../shared/workspace-layout/tab-groups/tab-types'
import { BOT_MASCOT_URLS } from '../../../bots/bot-mascots'
import { getBotPixelAvatarDataUri } from '../../../bots/bot-pixel-avatars'
import { NativeChatPaneHeader } from './NativeChatPaneHeader'

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: () => new Promise(() => {})
}))
vi.mock('./use-structured-chat-pane-actions', () => ({
  useStructuredChatPaneActions: () => ({ onSplitRight: vi.fn() })
}))
vi.mock('../../appearance/NativeChatSettingsButton', () => ({
  NativeChatSettingsButton: () => <button type="button" aria-label="Chat settings" />
}))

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

beforeEach(() => {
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
          makeTab('topic-tab', BOT_HOME, 'atlas-topic-session')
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

describe('NativeChatPaneHeader Bot Home and Topic Chat identity', () => {
  it('renders the compact pixel avatar identity badge on Bot Topic Chat while preserving right-side actions', () => {
    setMinimalSidebarEnabled(true)
    const { container } = renderHeader('topic-tab', BOT_HOME, 'atlas-topic-session')

    expect(container.querySelector('[data-bot-home-banner]')).toBeNull()
    const badge = container.querySelector<HTMLElement>('[data-bot-topic-badge]')
    expect(badge).not.toBeNull()
    expect(badge?.className).toContain('min-w-0')
    expect(badge?.className).toContain('overflow-hidden')
    const name = badge?.querySelector<HTMLElement>('[data-bot-topic-badge-name]')
    expect(name?.textContent).toBe('Atlas Release Coordinator')
    expect(name?.className).toContain('truncate')

    const img = badge?.querySelector<HTMLImageElement>('img')
    expect(img?.getAttribute('src')).toBe(getBotPixelAvatarDataUri('atlas-bot'))
    expect(img?.style.imageRendering).toBe('pixelated')

    // Right-side pane actions remain shrink-0 and intact.
    const actions = container.querySelector<HTMLElement>('.pane-title-actions')
    expect(actions?.className).toContain('shrink-0')
    expect(actions?.querySelector('button[aria-label="Split Right"]')).not.toBeNull()
    expect(actions?.querySelector('button[aria-label="Chat settings"]')).not.toBeNull()

    // Turning minimal mode off restores the original mascot cleanly.
    act(() => setMinimalSidebarEnabled(false))
    expect(badge?.querySelector<HTMLImageElement>('img')?.getAttribute('src')).toBe(
      BOT_MASCOT_URLS.A1
    )
  })

  it('keeps Home Chat on BotHomeBanner without duplicating a Topic badge', () => {
    setMinimalSidebarEnabled(true)
    const { container } = renderHeader('home-tab', BOT_HOME, 'atlas-home-session')

    const banner = container.querySelector<HTMLElement>('[data-bot-home-banner]')
    expect(banner).not.toBeNull()
    expect(banner?.querySelector<HTMLImageElement>('img')?.getAttribute('src')).toBe(
      getBotPixelAvatarDataUri('atlas-bot')
    )
    expect(container.querySelector('[data-bot-topic-badge]')).toBeNull()
  })

  it('never renders a Bot banner or Topic badge on regular non-Bot project chats', () => {
    setMinimalSidebarEnabled(true)
    const { container } = renderHeader('project-tab', USER_WORKTREE, 'project-session')

    expect(container.querySelector('[data-bot-home-banner]')).toBeNull()
    expect(container.querySelector('[data-bot-topic-badge]')).toBeNull()
  })
})
