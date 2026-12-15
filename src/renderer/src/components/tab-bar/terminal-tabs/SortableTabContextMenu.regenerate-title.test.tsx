// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { setLocalRuntimeCapabilitiesForTests } from '@/runtime/hosts/capabilities/local-runtime-capabilities'
import { useAppStore } from '@/store/index'
import { makeStructuredChatTab } from '@/store/slices/tabs/tab-group.test-fixture'
import { STRUCTURED_AGENT_SESSION_REGENERATE_NAME_RUNTIME_CAPABILITY } from '../../../../../shared/agent-session/capabilities/structured-agent-session-surface-capabilities'
import { chatPaneKey } from '../../../../../shared/agent-session/view/structured-agent-session-projection'
import type { AgentSessionConversationName } from '../../../../../shared/agent-session/agent-session-wire'
import { makeTestBot } from '../../../../../shared/bots/bot.test-fixture'
import type { Bot } from '../../../../../shared/bot-types'
import type { NativeChatNamingFailureControls } from '../session-actions/use-native-chat-naming-failure'

type FakeFeed = {
  names: Map<string, AgentSessionConversationName>
  activeIds: Set<string>
  listeners: Set<() => void>
  getNamingSnapshot: () => Map<string, AgentSessionConversationName>
  getNamingActive: (sessionId: string) => boolean
  activate: () => () => void
  subscribeSession: (sessionId: string, listener: () => void) => () => void
}

const mocks = vi.hoisted(() => {
  const bots: Bot[] = []
  const allowAutoClose: { current: (() => void) | undefined } = { current: undefined }
  return {
    toastInfo: vi.fn(),
    toastError: vi.fn(),
    toastSuccess: vi.fn(),
    callRuntimeRpc: vi.fn(),
    allowAutoClose,
    bots,
    feeds: new Map<string, FakeFeed>()
  }
})

vi.mock('sonner', () => ({
  toast: { info: mocks.toastInfo, error: mocks.toastError, success: mocks.toastSuccess }
}))

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (...args: unknown[]) => mocks.callRuntimeRpc(...args)
}))

vi.mock('@/components/bots/bot-workspace', () => ({
  useWorkspaceAgents: () => mocks.bots
}))

vi.mock('./use-allow-auto-close', () => ({
  useAllowAutoClose: () => mocks.allowAutoClose.current
}))

vi.mock('../pane-actions/TerminalTabSplitMenuSection', () => ({
  TerminalTabSplitMenuSection: () => null
}))

vi.mock('../session-actions/TabSessionSurfaceSwitchMenuItems', () => ({
  TabSessionSurfaceSwitchMenuItems: () => null
}))

vi.mock('@/runtime/native-chat/status/structured-agent-session-status-feed', async (orig) => {
  const actual = await orig<Record<string, unknown>>()
  return {
    ...actual,
    getStructuredAgentSessionStatusFeed: (target: { kind: string; environmentId?: string }) => {
      const key = target.kind === 'local' ? 'local' : `environment:${target.environmentId}`
      let feed = mocks.feeds.get(key)
      if (!feed) {
        const names = new Map<string, AgentSessionConversationName>()
        const activeIds = new Set<string>()
        const listeners = new Set<() => void>()
        feed = {
          names,
          activeIds,
          listeners,
          getNamingSnapshot: () => names,
          getNamingActive: (sessionId: string) => activeIds.has(sessionId),
          activate: () => () => {},
          subscribeSession: (_sessionId: string, listener: () => void) => {
            listeners.add(listener)
            return () => listeners.delete(listener)
          }
        }
        mocks.feeds.set(key, feed)
      }
      return feed
    }
  }
})

import { SortableTabContextMenu } from './SortableTabContextMenu'

const NOOP = (): void => {}

function localFeed(): FakeFeed {
  let feed = mocks.feeds.get('local')
  if (!feed) {
    const names = new Map<string, AgentSessionConversationName>()
    const activeIds = new Set<string>()
    const listeners = new Set<() => void>()
    feed = {
      names,
      activeIds,
      listeners,
      getNamingSnapshot: () => names,
      getNamingActive: (id: string) => activeIds.has(id),
      activate: () => () => {},
      subscribeSession: (_id: string, listener: () => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      }
    }
    mocks.feeds.set('local', feed)
  }
  return feed
}

function renderTabMenu(props: Partial<React.ComponentProps<typeof SortableTabContextMenu>> = {}) {
  const result = render(
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <button type="button">Tab Trigger</button>
      </ContextMenuTrigger>
      <SortableTabContextMenu
        open
        tab={{ id: 'tab-1', worktreeId: 'repo::feat', color: null }}
        unifiedTabId="tab-1"
        groupId="group-1"
        isActive
        tabCount={2}
        hasTabsToRight={false}
        hasTabsToLeft={false}
        isPinned={false}
        onActivate={NOOP}
        onClose={NOOP}
        onCloseOthers={NOOP}
        onCloseToRight={NOOP}
        onCloseToLeft={NOOP}
        onRenameOpen={NOOP}
        onSetTabColor={NOOP}
        onTogglePin={NOOP}
        {...props}
      />
    </ContextMenu>
  )
  fireEvent.contextMenu(screen.getByText('Tab Trigger'))
  return result
}

describe('SortableTabContextMenu regenerate title entry', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.allowAutoClose.current = undefined
    mocks.bots = []
    mocks.feeds.clear()
    setLocalRuntimeCapabilitiesForTests([
      STRUCTURED_AGENT_SESSION_REGENERATE_NAME_RUNTIME_CAPABILITY
    ])
    useAppStore.setState(useAppStore.getInitialState())
  })

  afterEach(() => {
    cleanup()
    setLocalRuntimeCapabilitiesForTests(null)
    useAppStore.setState(useAppStore.getInitialState())
  })

  it('shows single Regenerate title for unlocked structured chat without failure, merges cleanly when naming failure exists, and sends agentSession.regenerateName only', async () => {
    const tab = makeStructuredChatTab({
      id: 'tab-1',
      worktreeId: 'repo::feat',
      entityId: 'sess-chat-1',
      executionHostId: 'local'
    })
    useAppStore.setState({ unifiedTabsByWorktree: { 'repo::feat': [tab] } })

    mocks.callRuntimeRpc.mockResolvedValueOnce({ accepted: true })
    const normalView = renderTabMenu({
      nativeChat: { sessionId: 'sess-chat-1', agent: 'codex' }
    })
    const items = await screen.findAllByRole('menuitem', { name: 'Regenerate title' })
    expect(items).toHaveLength(1)
    await act(async () => {
      fireEvent.click(items[0]!)
      await Promise.resolve()
    })
    expect(mocks.callRuntimeRpc).toHaveBeenCalledWith(
      { kind: 'local' },
      'agentSession.regenerateName',
      { sessionId: 'sess-chat-1' }
    )
    expect(mocks.toastInfo).toHaveBeenCalledWith('Started regenerating title')
    normalView.unmount()

    // With active naming failure on the same tab: still strictly ONE Regenerate title item (never two).
    const failureControls: NativeChatNamingFailureControls = {
      message: 'Failed',
      executionHostId: 'local',
      canRegenerate: true,
      regenerating: false,
      regenerate: vi.fn(),
      dialogOpen: false,
      setDialogOpen: NOOP,
      readFullOutput: async () => null
    }
    mocks.callRuntimeRpc.mockResolvedValueOnce({ accepted: false })
    const failureView = renderTabMenu({
      nativeChat: { sessionId: 'sess-chat-1', agent: 'codex' },
      naming: failureControls
    })
    const failureItems = await screen.findAllByRole('menuitem', { name: 'Regenerate title' })
    expect(failureItems).toHaveLength(1)
    await act(async () => {
      fireEvent.click(failureItems[0]!)
      await Promise.resolve()
    })
    expect(mocks.toastInfo).toHaveBeenLastCalledWith(
      "Couldn't regenerate title. Current title kept."
    )
    failureView.unmount()

    // Active naming renders disabled Regenerating title… item.
    const busyView = renderTabMenu({
      nativeChat: { sessionId: 'sess-chat-1', agent: 'codex' },
      naming: { ...failureControls, regenerating: true }
    })
    const busyItem = await screen.findByRole('menuitem', { name: 'Regenerating title…' })
    expect(busyItem.getAttribute('aria-disabled')).toBe('true')
    busyView.unmount()
  })

  it('hides Regenerate title for terminal tabs, Bot Home (own & teammate), Worker tabs, user-locked chats, and unsupported hosts', async () => {
    // 1. Plain terminal tab (no nativeChat).
    const termView = renderTabMenu({ nativeChat: undefined })
    expect(await screen.findByRole('menuitem', { name: 'Change Title' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    termView.unmount()

    // 2. Own Bot Home tab (isBotHome=true / closable=false).
    const homeView = renderTabMenu({
      nativeChat: { sessionId: 'home-1', agent: 'codex' },
      isBotHome: true,
      closable: false
    })
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    homeView.unmount()

    // 3. Teammate Home tab viewed in owner's bot folder workspace.
    const bot = makeTestBot({
      id: 'bot-1',
      hostId: 'local',
      folderWorkspaceId: 'fw-bot',
      chatSessionId: 'home-owner',
      shares: [
        {
          kind: 'account',
          shareId: 'share-tm-1',
          accountId: 'tm-1',
          name: 'Alex',
          email: 'alex@example.com',
          addedAt: 1,
          acceptedAt: 2,
          homeSessionId: 'home-teammate'
        }
      ]
    })
    mocks.bots = [bot]
    const tmHomeView = renderTabMenu({
      tab: { id: 'tab-tm', worktreeId: 'folder:fw-bot', color: null },
      unifiedTabId: 'tab-tm',
      nativeChat: { sessionId: 'home-teammate', agent: 'codex' }
    })
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    tmHomeView.unmount()

    // 4. Non-Home Bot Topic tab in the same bot workspace IS eligible.
    const topicView = renderTabMenu({
      tab: { id: 'tab-topic', worktreeId: 'folder:fw-bot', color: null },
      unifiedTabId: 'tab-topic',
      nativeChat: { sessionId: 'bot-topic-1', agent: 'codex' }
    })
    expect(await screen.findAllByRole('menuitem', { name: 'Regenerate title' })).toHaveLength(1)
    topicView.unmount()

    // 5. Worker tab (orchestration context AND kept-open worker).
    useAppStore.setState({
      runtimeAgentOrchestrationByPaneKey: {
        [chatPaneKey('worker-tab-1')]: { taskId: 't1', dispatchId: 'd1' }
      }
    })
    const workerView = renderTabMenu({
      nativeChat: { sessionId: 'worker-tab-1', agent: 'codex' }
    })
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    workerView.unmount()

    mocks.allowAutoClose.current = NOOP
    const keptWorkerView = renderTabMenu({
      nativeChat: { sessionId: 'kept-worker-1', agent: 'codex' }
    })
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    keptWorkerView.unmount()
    mocks.allowAutoClose.current = undefined

    // 6. User-locked chat (conversationNameSource === 'user') and legacy customTitle.
    localFeed().names.set('locked-tab-1', {
      sessionId: 'locked-tab-1',
      conversationName: 'Locked by user',
      conversationNameSource: 'user'
    })
    const lockedView = renderTabMenu({
      nativeChat: { sessionId: 'locked-tab-1', agent: 'codex' }
    })
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    lockedView.unmount()

    const customTitleView = renderTabMenu({
      tab: { id: 'tab-ct', worktreeId: 'repo::feat', color: null, customTitle: 'Hand renamed' },
      nativeChat: { sessionId: 'custom-tab-1', agent: 'codex' }
    })
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    customTitleView.unmount()

    // 7. Unsupported host capability hides menu item.
    setLocalRuntimeCapabilitiesForTests([])
    const noCapView = renderTabMenu({
      nativeChat: { sessionId: 'normal-tab-2', agent: 'codex' }
    })
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    noCapView.unmount()
  })
})
