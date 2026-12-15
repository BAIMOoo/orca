// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { setLocalRuntimeCapabilitiesForTests } from '@/runtime/hosts/capabilities/local-runtime-capabilities'
import { stampBotHostEntries } from '@/lib/bot-catalog-host-entry'
import {
  clearRuntimeCompatibilityCache,
  markRuntimeEnvironmentCompatible
} from '@/runtime/rpc/compatibility/runtime-compatibility-cache'
import { useAppStore } from '@/store/index'
import { makeStructuredChatTab } from '@/store/slices/tabs/tab-group.test-fixture'
import { STRUCTURED_AGENT_SESSION_REGENERATE_NAME_RUNTIME_CAPABILITY } from '../../../../../shared/agent-session/capabilities/structured-agent-session-surface-capabilities'
import { chatPaneKey } from '../../../../../shared/agent-session/view/structured-agent-session-projection'
import type { AgentSessionConversationName } from '../../../../../shared/agent-session/agent-session-wire'
import { BOTS_SHARE_WORKSPACES_CAPABILITY } from '../../../../../shared/bot-runtime-capabilities'
import { makeTestBot } from '../../../../../shared/bots/bot.test-fixture'
import type { Bot } from '../../../../../shared/bot-types'
import { toRuntimeExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { ORCHESTRATION_WORKER_KEEP_OPEN_RUNTIME_CAPABILITY } from '../../../../../shared/orchestration/orchestration-runtime-capabilities'
import type { RuntimeCapability } from '../../../../../shared/remote-runtime/protocol/protocol-version'
import type { RuntimeStatus } from '../../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import type { NativeChatNamingFailureControls } from '../session-actions/use-native-chat-naming-failure'

type FakeFeed = {
  ready: boolean
  names: Map<string, AgentSessionConversationName>
  activeIds: Set<string>
  listeners: Set<() => void>
  getNamingSnapshot: () => Map<string, AgentSessionConversationName>
  getNamingActive: (sessionId: string) => boolean | null
  activate: () => () => void
  subscribeSession: (sessionId: string, listener: () => void) => () => void
  emit: () => void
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
        const created: FakeFeed = {
          ready: true,
          names,
          activeIds,
          listeners,
          getNamingSnapshot: () => names,
          getNamingActive: (sessionId: string) => (created.ready ? activeIds.has(sessionId) : null),
          activate: () => () => {},
          subscribeSession: (_sessionId: string, listener: () => void) => {
            listeners.add(listener)
            return () => listeners.delete(listener)
          },
          emit: () => {
            for (const listener of listeners) {
              listener()
            }
          }
        }
        feed = created
        mocks.feeds.set(key, feed)
      }
      return feed
    }
  }
})

import { NativeChatNamingErrorBlock } from '../session-actions/NativeChatNamingFailure'
import { useNativeChatNamingFailure } from '../session-actions/use-native-chat-naming-failure'
import { SortableTabContextMenu } from './SortableTabContextMenu'

const NOOP = (): void => {}

function feedFor(key: string): FakeFeed {
  let feed = mocks.feeds.get(key)
  if (!feed) {
    const names = new Map<string, AgentSessionConversationName>()
    const activeIds = new Set<string>()
    const listeners = new Set<() => void>()
    const created: FakeFeed = {
      ready: true,
      names,
      activeIds,
      listeners,
      getNamingSnapshot: () => names,
      getNamingActive: (id: string) => (created.ready ? activeIds.has(id) : null),
      activate: () => () => {},
      subscribeSession: (_id: string, listener: () => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      emit: () => {
        for (const listener of listeners) {
          listener()
        }
      }
    }
    feed = created
    mocks.feeds.set(key, feed)
  }
  return feed
}

function localFeed(): FakeFeed {
  return feedFor('local')
}

function makeRuntimeStatus(
  runtimeId: string,
  capabilities: readonly RuntimeCapability[]
): RuntimeStatus {
  return {
    runtimeId,
    rendererGraphEpoch: 1,
    graphStatus: 'ready',
    authoritativeWindowId: 1,
    liveTabCount: 0,
    liveLeafCount: 0,
    capabilities: [...capabilities]
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

async function unmountMenu(view: { unmount: () => void }): Promise<void> {
  view.unmount()
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0))
  })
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
    mocks.callRuntimeRpc.mockReset()
    mocks.allowAutoClose.current = undefined
    mocks.bots = []
    mocks.feeds.clear()
    clearRuntimeCompatibilityCache()
    setLocalRuntimeCapabilitiesForTests([
      STRUCTURED_AGENT_SESSION_REGENERATE_NAME_RUNTIME_CAPABILITY
    ])
    useAppStore.setState(useAppStore.getInitialState())
  })

  afterEach(async () => {
    cleanup()
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })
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
    expect(mocks.toastInfo).toHaveBeenCalledWith('Title regeneration requested')
    await unmountMenu(normalView)
    // Settle in-flight request via host feed transition before reusing the same session.
    localFeed().activeIds.add('sess-chat-1')
    localFeed().emit()
    localFeed().activeIds.delete('sess-chat-1')
    localFeed().emit()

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
      await Promise.resolve()
    })
    expect(mocks.toastInfo).toHaveBeenLastCalledWith("Couldn't request title regeneration")
    await unmountMenu(failureView)

    // Active naming renders disabled Regenerating title… item.
    const busyView = renderTabMenu({
      nativeChat: { sessionId: 'sess-chat-1', agent: 'codex' },
      naming: { ...failureControls, regenerating: true }
    })
    const busyItem = await screen.findByRole('menuitem', { name: 'Regenerating title…' })
    expect(busyItem.getAttribute('aria-disabled')).toBe('true')
    await unmountMenu(busyView)
  })

  it('hides Regenerate title for terminal tabs, Bot Home (own & teammate), Worker tabs, user-locked chats, and unsupported hosts', async () => {
    // 1. Plain terminal tab (no nativeChat).
    const termView = renderTabMenu({ nativeChat: undefined })
    expect(await screen.findByRole('menuitem', { name: 'Change Title' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    await unmountMenu(termView)

    // 2. Own Bot Home tab (isBotHome=true / closable=false).
    const homeView = renderTabMenu({
      nativeChat: { sessionId: 'home-1', agent: 'codex' },
      isBotHome: true,
      closable: false
    })
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    await unmountMenu(homeView)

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
    await unmountMenu(tmHomeView)

    // 4. Non-Home Bot Topic tab in the same bot workspace IS eligible.
    const topicView = renderTabMenu({
      tab: { id: 'tab-topic', worktreeId: 'folder:fw-bot', color: null },
      unifiedTabId: 'tab-topic',
      nativeChat: { sessionId: 'bot-topic-1', agent: 'codex' }
    })
    expect(await screen.findAllByRole('menuitem', { name: 'Regenerate title' })).toHaveLength(1)
    await unmountMenu(topicView)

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
    await unmountMenu(workerView)

    mocks.allowAutoClose.current = NOOP
    const keptWorkerView = renderTabMenu({
      nativeChat: { sessionId: 'kept-worker-1', agent: 'codex' }
    })
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    await unmountMenu(keptWorkerView)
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
    await unmountMenu(lockedView)

    const customTitleView = renderTabMenu({
      tab: { id: 'tab-ct', worktreeId: 'repo::feat', color: null, customTitle: 'Hand renamed' },
      nativeChat: { sessionId: 'custom-tab-1', agent: 'codex' }
    })
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    await unmountMenu(customTitleView)

    // 7. Unsupported host capability hides menu item.
    setLocalRuntimeCapabilitiesForTests([])
    const noCapView = renderTabMenu({
      nativeChat: { sessionId: 'normal-tab-2', agent: 'codex' }
    })
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    await unmountMenu(noCapView)
  })

  it('guards tab menu against pending/kept worker check, unready feed, in-flight repeat clicks, and agent-only shared bot topics', async () => {
    // B1: While readWorkerAutoClose is pending (even though useAllowAutoClose is still undefined), hide entry;
    // keep hidden if kept=true, and reveal once resolved null.
    setLocalRuntimeCapabilitiesForTests([
      STRUCTURED_AGENT_SESSION_REGENERATE_NAME_RUNTIME_CAPABILITY,
      ORCHESTRATION_WORKER_KEEP_OPEN_RUNTIME_CAPABILITY
    ])
    const keptDeferred = deferred<{ autoClose: { kept: true } | null }>()
    const clearDeferred = deferred<{ autoClose: null }>()
    mocks.callRuntimeRpc.mockImplementation(
      (_target, method: string, params: { sessionId?: string }) => {
        if (method === 'orchestration.workerAutoClose') {
          return params.sessionId === 'tab-kept-worker'
            ? keptDeferred.promise
            : clearDeferred.promise
        }
        return Promise.resolve({ accepted: true })
      }
    )

    const keptView = renderTabMenu({
      nativeChat: { sessionId: 'tab-kept-worker', agent: 'codex' }
    })
    expect(await screen.findByRole('menuitem', { name: 'Change Title' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    await act(async () => {
      keptDeferred.resolve({ autoClose: { kept: true } })
      await Promise.resolve()
    })
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    await unmountMenu(keptView)

    const clearView = renderTabMenu({
      nativeChat: { sessionId: 'tab-clear-1', agent: 'codex' }
    })
    expect(await screen.findByRole('menuitem', { name: 'Change Title' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    await act(async () => {
      clearDeferred.resolve({ autoClose: null })
      await Promise.resolve()
    })
    const clearItem = await screen.findByRole('menuitem', { name: 'Regenerate title' })

    // B2: Clicking immediately disables across menu close/reopen and prevents a second RPC before feed updates.
    await act(async () => {
      fireEvent.click(clearItem)
      await Promise.resolve()
    })
    await unmountMenu(clearView)

    const reopenedView = renderTabMenu({
      nativeChat: { sessionId: 'tab-clear-1', agent: 'codex' }
    })
    const reopenedItem = await screen.findByRole('menuitem', { name: 'Regenerate title' })
    expect(reopenedItem.getAttribute('aria-disabled')).toBe('true')
    await act(async () => {
      fireEvent.click(reopenedItem)
      await Promise.resolve()
    })
    expect(
      mocks.callRuntimeRpc.mock.calls.filter(([, m]) => m === 'agentSession.regenerateName')
    ).toHaveLength(1)
    await unmountMenu(reopenedView)
    localFeed().activeIds.add('tab-clear-1')
    localFeed().emit()
    localFeed().activeIds.delete('tab-clear-1')
    localFeed().emit()

    // B2-a: Unready naming feed (getNamingActive === null) keeps tab menu entry hidden.
    setLocalRuntimeCapabilitiesForTests([
      STRUCTURED_AGENT_SESSION_REGENERATE_NAME_RUNTIME_CAPABILITY
    ])
    localFeed().ready = false
    const unreadyView = renderTabMenu({
      nativeChat: { sessionId: 'tab-unready-1', agent: 'codex' }
    })
    expect(await screen.findByRole('menuitem', { name: 'Change Title' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    await unmountMenu(unreadyView)
    localFeed().ready = true

    // B3: Agent-only shared bot Topic tab hides entry when host lacks Workspace Access capability.
    const shareOnlyStatus = makeRuntimeStatus('rt-tab-share-only', [
      STRUCTURED_AGENT_SESSION_REGENERATE_NAME_RUNTIME_CAPABILITY
    ])
    markRuntimeEnvironmentCompatible('tab-share-only', shareOnlyStatus)
    useAppStore
      .getState()
      .setRuntimeEnvironmentStatus('tab-share-only', { status: shareOnlyStatus, checkedAt: 1_000 })
    feedFor('environment:tab-share-only').ready = true
    const shareOnlyHostId = toRuntimeExecutionHostId('tab-share-only')
    const sharedBot = stampBotHostEntries(shareOnlyHostId, [
      makeTestBot({
        id: 'bot-tab-share-only',
        folderWorkspaceId: 'fw-share-only',
        chatSessionId: 'share-home-1',
        shareViewer: { accountId: 'acct-tm', ownerName: 'Sam', teammates: [] }
      })
    ])[0]!
    mocks.bots = [sharedBot]
    const sharedTab = makeStructuredChatTab({
      id: 'tab-share-topic',
      worktreeId: 'folder:fw-share-only',
      entityId: 'share-topic-1',
      executionHostId: shareOnlyHostId
    })
    useAppStore.setState({ unifiedTabsByWorktree: { 'folder:fw-share-only': [sharedTab] } })
    const agentOnlyTabView = renderTabMenu({
      tab: { id: 'tab-share-topic', worktreeId: 'folder:fw-share-only', color: null },
      unifiedTabId: 'tab-share-topic',
      nativeChat: { sessionId: 'share-topic-1', agent: 'codex' }
    })
    expect(await screen.findByRole('menuitem', { name: 'Change Title' })).toBeTruthy()
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.queryByRole('menuitem', { name: 'Regenerate title' })).toBeNull()
    await unmountMenu(agentOnlyTabView)

    // Workspace-tier shared bot Topic tab reveals entry when host advertises Workspace Access capability.
    const shareWsStatus = makeRuntimeStatus('rt-tab-share-ws', [
      STRUCTURED_AGENT_SESSION_REGENERATE_NAME_RUNTIME_CAPABILITY,
      BOTS_SHARE_WORKSPACES_CAPABILITY
    ])
    markRuntimeEnvironmentCompatible('tab-share-ws', shareWsStatus)
    useAppStore
      .getState()
      .setRuntimeEnvironmentStatus('tab-share-ws', { status: shareWsStatus, checkedAt: 1_000 })
    feedFor('environment:tab-share-ws').ready = true
    const shareWsHostId = toRuntimeExecutionHostId('tab-share-ws')
    const wsSharedBot = stampBotHostEntries(shareWsHostId, [
      makeTestBot({
        id: 'bot-tab-share-ws',
        folderWorkspaceId: 'fw-share-ws',
        chatSessionId: 'share-ws-home-1',
        shareViewer: { accountId: 'acct-tm', ownerName: 'Sam', teammates: [] }
      })
    ])[0]!
    mocks.bots = [wsSharedBot]
    const wsSharedTab = makeStructuredChatTab({
      id: 'tab-share-ws-topic',
      worktreeId: 'folder:fw-share-ws',
      entityId: 'share-ws-topic-1',
      executionHostId: shareWsHostId
    })
    useAppStore.setState({ unifiedTabsByWorktree: { 'folder:fw-share-ws': [wsSharedTab] } })
    const wsSharedTabView = renderTabMenu({
      tab: { id: 'tab-share-ws-topic', worktreeId: 'folder:fw-share-ws', color: null },
      unifiedTabId: 'tab-share-ws-topic',
      nativeChat: { sessionId: 'share-ws-topic-1', agent: 'codex' }
    })
    expect(await screen.findAllByRole('menuitem', { name: 'Regenerate title' })).toHaveLength(1)
    await unmountMenu(wsSharedTabView)
  })

  it('synchronizes pending lock bidirectionally between SortableTabContextMenu and real useNativeChatNamingFailure card', async () => {
    const tab = makeStructuredChatTab({
      id: 'tab-shared-lock',
      worktreeId: 'repo::feat',
      entityId: 'sess-shared-lock',
      executionHostId: 'local'
    })
    useAppStore.setState({ unifiedTabsByWorktree: { 'repo::feat': [tab] } })
    const failure = {
      sessionId: 'sess-shared-lock',
      executionHostId: 'local' as const,
      error: { message: 'Naming failed', failedAt: 500 }
    }
    function TabWithFailureCard(): React.JSX.Element {
      const naming = useNativeChatNamingFailure(failure)
      return (
        <>
          {naming ? <NativeChatNamingErrorBlock naming={naming} /> : null}
          <ContextMenu>
            <ContextMenuTrigger asChild>
              <button type="button">Tab With Failure</button>
            </ContextMenuTrigger>
            <SortableTabContextMenu
              open
              tab={{ id: 'tab-shared-lock', worktreeId: 'repo::feat', color: null }}
              unifiedTabId="tab-shared-lock"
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
              nativeChat={{ sessionId: 'sess-shared-lock', agent: 'codex' }}
              naming={naming}
            />
          </ContextMenu>
        </>
      )
    }

    // 1. Right-click menu triggers pending -> failure card button disables immediately and blocks duplicate RPC.
    const menuRpc = deferred<{ accepted: boolean }>()
    mocks.callRuntimeRpc.mockImplementationOnce(() => menuRpc.promise)
    const view = render(<TabWithFailureCard />)
    fireEvent.contextMenu(screen.getByText('Tab With Failure'))
    const regenMenuItem = await screen.findByRole('menuitem', { name: 'Regenerate title' })
    const cardBtn = screen.getByRole('button', { name: 'Regenerate name' })
    expect(cardBtn.hasAttribute('disabled')).toBe(false)
    act(() => {
      fireEvent.click(regenMenuItem)
    })
    expect(mocks.callRuntimeRpc).toHaveBeenCalledTimes(1)
    const busyCardBtn = screen.getByRole('button', { name: 'Regenerating…' })
    expect(busyCardBtn.hasAttribute('disabled')).toBe(true)
    fireEvent.click(busyCardBtn)
    expect(mocks.callRuntimeRpc).toHaveBeenCalledTimes(1)
    await act(async () => {
      menuRpc.resolve({ accepted: false })
      await Promise.resolve()
    })

    // 2. Failure card button triggers pending -> context menu item disables immediately without extra toast.
    mocks.toastInfo.mockClear()
    const cardRpc = deferred<{ accepted: boolean }>()
    mocks.callRuntimeRpc.mockImplementationOnce(() => cardRpc.promise)
    const readyCardBtn = screen.getByRole('button', { name: 'Regenerate name' })
    expect(readyCardBtn.hasAttribute('disabled')).toBe(false)
    act(() => {
      fireEvent.click(readyCardBtn)
    })
    expect(screen.getByRole('button', { name: 'Regenerating…' }).hasAttribute('disabled')).toBe(
      true
    )
    fireEvent.contextMenu(screen.getByText('Tab With Failure'))
    const disabledMenuItem = await screen.findByRole('menuitem', { name: 'Regenerating title…' })
    expect(disabledMenuItem.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(disabledMenuItem)
    expect(mocks.callRuntimeRpc).toHaveBeenCalledTimes(2)
    expect(mocks.toastInfo).not.toHaveBeenCalled()
    await act(async () => {
      cardRpc.resolve({ accepted: false })
      await Promise.resolve()
    })
    await unmountMenu(view)
  })
})
