// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { useAppStore } from '@/store/index'
import {
  makeStructuredChatTab,
  makeTabGroup,
  makeUnifiedTab
} from '@/store/slices/tabs/tab-group.test-fixture'
import { useRunningTerminalCloseConfirmStore } from '@/store/slices/tabs/closing/running-terminal-close-confirm'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu'
import { publishBots, setBotHostListing } from '@/lib/bot-catalog-snapshot'
import { beginPendingTab } from '@/runtime/workspace-layout/intents/layout-owner-pending-tabs'
import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import { CloseSettledTabsMenuItem } from './CloseSettledTabsMenuItem'
import { createMinimalSidebarLiveBotCache } from './MinimalSidebarBotSubscriptions'
import { minimalSidebarHeldCloses } from './minimal-sidebar-close-recovery'
import {
  planMinimalSidebarNativeSettle,
  settleMinimalSidebarConversation
} from './minimal-sidebar-native-settle'
import { forgetMinimalSidebarSession } from './minimal-sidebar-prefs-governance'
import { readMinimalSidebarPrefs } from './minimal-sidebar-prefs-store'
import { minimalSidebarRowSettlementKey } from './minimal-sidebar-row-classification'
import {
  selectClosableSettledTabsInGroup,
  closeSettledTabsInGroup
} from './minimal-sidebar-tabbar-settled-close'
import {
  makeBot,
  makeChat,
  makeSessionRow,
  indexRows
} from './minimal-sidebar-tab-status.test-fixture'
import { createLiveTabStatusSource } from './minimal-sidebar-tab-status-dom.test-fixture'
import { MinimalTabStatusContext } from './use-minimal-sidebar-tab-status'
import type { MinimalSidebarRow } from './minimal-sidebar-types'

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn<(...args: unknown[]) => Promise<unknown>>() }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: rpc }))

const workspaceId = 'repo::settled-cleanup'
const groupId = 'left'
const bot = makeBot('settled-cleanup')
const botWorkspace = `folder:${bot.folderWorkspaceId}`
const cache = createMinimalSidebarLiveBotCache()
const keys = new Set<string>()

const chat = (id: string, entityId = id, overrides: Partial<Tab> = {}) =>
  makeStructuredChatTab({
    worktreeId: workspaceId,
    groupId,
    id,
    entityId,
    executionHostId: 'local',
    ...overrides
  })

function rowFor(tab: Tab, settled = false): MinimalSidebarRow {
  const row = makeSessionRow({
    id: `session:local\0${tab.entityId}`,
    worktreeId: tab.worktreeId,
    hostId: 'local',
    tabId: tab.id,
    paneKey: `chat:${tab.entityId}`,
    sessionId: tab.entityId,
    isStructuredChat: tab.contentType === 'agent-session',
    status: 'idle',
    ...(settled ? { settledState: 'settled' } : {})
  })
  keys.add(minimalSidebarRowSettlementKey(row))
  return row
}

function topicRow(tab: Tab): MinimalSidebarRow {
  const row: MinimalSidebarRow = {
    ...rowFor(tab),
    id: 'chat:settled-cleanup:old-topic',
    settlementKey: 'chat:settled-cleanup:old-topic',
    kind: 'chat',
    botKey: `local\0${bot.id}`,
    botId: bot.id,
    botName: bot.name,
    isTopicChat: true,
    target: {
      kind: 'chat',
      bot,
      chat: makeChat({ chatId: 'old-topic', liveSessionId: 'new-topic' })
    }
  }
  keys.add(minimalSidebarRowSettlementKey(row))
  return row
}

function seed(tabs: Tab[], workspace = workspaceId, skipConfirm = true): void {
  const groups = [...new Set(tabs.map((tab) => tab.groupId))].map((id) => {
    const tabOrder = tabs.filter((tab) => tab.groupId === id).map((tab) => tab.id)
    return makeTabGroup({ id, worktreeId: workspace, tabOrder, activeTabId: tabOrder[0] })
  })
  useAppStore.setState({
    settings: {
      ...getDefaultSettings('/synthetic'),
      skipCloseTerminalWithRunningProcessConfirm: skipConfirm
    },
    unifiedTabsByWorktree: { [workspace]: tabs },
    groupsByWorktree: { [workspace]: groups },
    activeGroupIdByWorktree: { [workspace]: groups[0]?.id },
    activeWorktreeId: workspace,
    layoutByWorktree: {
      [workspace]:
        groups.length === 2
          ? {
              type: 'split',
              direction: 'horizontal',
              first: { type: 'leaf', groupId: groups[0]!.id },
              second: { type: 'leaf', groupId: groups[1]!.id }
            }
          : { type: 'leaf', groupId }
    }
  })
}

const tabIds = (workspace = workspaceId) =>
  (useAppStore.getState().unifiedTabsByWorktree[workspace] ?? []).map((tab) => tab.id)
const hostCloses = () => rpc.mock.calls.filter(([, method]) => method === 'session.tabs.close')

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState())
  rpc.mockReset().mockResolvedValue({ closed: true })
  vi.spyOn(toast, 'info').mockReturnValue('notice')
  setBotHostListing({ hosts: [{ hostId: 'local', state: 'live' }], updateNeeded: [] })
  publishBots([bot])
})

afterEach(() => {
  cleanup()
  for (const key of keys) {
    forgetMinimalSidebarSession(key)
    minimalSidebarHeldCloses.forget(key)
  }
  keys.clear()
  useRunningTerminalCloseConfirmStore.getState().dismissRunningTerminalClose()
  useAppStore.setState(useAppStore.getInitialState())
  setBotHostListing({ hosts: [], updateNeeded: [] })
  vi.restoreAllMocks()
})

it('closes-all-safe-duplicate-tabs before retiring one shared host session', async () => {
  const first = chat('first', 'duplicate')
  const second = chat('second', 'duplicate', { groupId: 'right' })
  const row = rowFor(first)
  seed([first, second])
  const hostReply = Promise.withResolvers<unknown>()
  rpc.mockImplementation(async (_target, method) =>
    method === 'session.tabs.close' ? hostReply.promise : {}
  )
  expect(planMinimalSidebarNativeSettle(row)).toMatchObject({
    kind: 'close',
    targets: [{ tabId: 'first' }, { tabId: 'second' }]
  })
  const settled = settleMinimalSidebarConversation(row, cache)
  await vi.waitFor(() => expect(tabIds()).toEqual([]))
  expect(hostCloses()).toHaveLength(1)
  expect(readMinimalSidebarPrefs().closedSessions[row.id]).toBeUndefined()
  hostReply.resolve({ closed: true })
  expect(await settled).toBe(true)
  expect(readMinimalSidebarPrefs().closedSessions[row.id]).toMatchObject({ sessionId: 'duplicate' })
  expect(useAppStore.getState().activeWorktreeId).toBeNull()
  expect(toast.info).not.toHaveBeenCalled()
})

it('retires both old and live Topic sessions after /clear', async () => {
  const first = chat('first', 'old-topic', { worktreeId: botWorkspace })
  const second = chat('second', 'new-topic', { worktreeId: botWorkspace })
  const row = topicRow(first)
  seed([first, second], botWorkspace)
  expect(await settleMinimalSidebarConversation(row, cache)).toBe(true)
  expect(tabIds(botWorkspace)).toEqual([])
  expect(hostCloses().map(([, , params]) => params)).toEqual([
    expect.objectContaining({ tabId: 'agent-session:old-topic' }),
    expect.objectContaining({ tabId: 'agent-session:new-topic' })
  ])
  expect(readMinimalSidebarPrefs().settledRows[row.id]).toEqual(expect.any(Number))
  expect(toast.info).not.toHaveBeenCalled()
})

it.each([
  ['pinned', { isPinned: true }, 'Settled. Pinned tabs remain open.'],
  [
    'protected_workspace',
    { worktreeId: 'person:home:owner:teammate' },
    'Settled. Tabs remain open to protect other workspace views.'
  ],
  [
    'unverified_host',
    { executionHostId: undefined, worktreeId: workspaceId },
    'Settled. Tabs remain open because their host could not be verified for closing.'
  ],
  ['non_chat_tab', { contentType: 'terminal' }, 'Settled. Terminal or non-chat tabs remain open.']
] as const)(
  'degrades-with-reason-toast-when-any-copy-protected: %s',
  async (reason, overrides, message) => {
    const first = chat('first', 'duplicate')
    const second = chat('second', 'duplicate', overrides)
    const row = rowFor(first)
    seed([first])
    useAppStore.setState({
      unifiedTabsByWorktree:
        second.worktreeId === workspaceId
          ? { [workspaceId]: [first, second] }
          : { [workspaceId]: [first], [second.worktreeId]: [second] }
    })
    expect(planMinimalSidebarNativeSettle(row)).toEqual({ kind: 'settle_only', reason })
    expect(await settleMinimalSidebarConversation(row, cache)).toBe(true)
    expect(
      Object.values(useAppStore.getState().unifiedTabsByWorktree)
        .flat()
        .map((tab) => tab.id)
    ).toEqual(['first', 'second'])
    expect(readMinimalSidebarPrefs().settledRows[row.id]).toEqual(expect.any(Number))
    expect(hostCloses()).toEqual([])
    expect(toast.info).toHaveBeenCalledExactlyOnceWith(message)
  }
)

it('settles without a notice when there is no open tab, and blocks Home', async () => {
  const row = rowFor(chat('missing'))
  expect(await settleMinimalSidebarConversation(row, cache)).toBe(true)
  const home = chat('home', bot.chatSessionId!, { worktreeId: botWorkspace })
  seed([home], botWorkspace)
  expect(await settleMinimalSidebarConversation(rowFor(home), cache)).toBe(false)
  expect(tabIds(botWorkspace)).toEqual(['home'])
  expect(toast.info).not.toHaveBeenCalled()
})

it('retains all duplicates while any target is still opening', async () => {
  const first = chat('first', 'duplicate')
  const second = chat('second', 'duplicate')
  const row = rowFor(first)
  seed([first, second])
  const finishOpen = beginPendingTab(second.id, workspaceId, second.entityId, { kind: 'open' })
  try {
    expect(planMinimalSidebarNativeSettle(row)).toEqual({
      kind: 'settle_only',
      reason: 'provisional'
    })
    expect(await settleMinimalSidebarConversation(row, cache)).toBe(true)
    expect(tabIds()).toEqual(['first', 'second'])
    expect(hostCloses()).toEqual([])
    expect(toast.info).toHaveBeenCalledExactlyOnceWith(
      'Settled. Tabs remain open while the session starts.'
    )
  } finally {
    finishOpen(second.id)
  }
})

it('holds-recovery-on-partial-unconfirmed-close', async () => {
  const first = chat('first', 'duplicate')
  const second = chat('second', 'duplicate')
  const row = rowFor(first)
  seed([first, second])
  rpc.mockResolvedValue({ refused: true })
  expect(await settleMinimalSidebarConversation(row, cache)).toBe(false)
  expect(tabIds()).toEqual([])
  expect(hostCloses()).toHaveLength(1)
  expect(minimalSidebarHeldCloses.read().get(row.id)?.phase).toBe('recovery')
  expect(readMinimalSidebarPrefs().settledRows[row.id]).toBeUndefined()
  expect(readMinimalSidebarPrefs().closedSessions[row.id]).toBeUndefined()
  expect(toast.info).not.toHaveBeenCalled()
})

it('cancels the entire batch before any close when admission is declined', async () => {
  const first = chat('first', 'old-topic', { worktreeId: botWorkspace })
  const second = chat('second', 'new-topic', { worktreeId: botWorkspace })
  const row = topicRow(first)
  seed([first, second], botWorkspace, false)
  const settling = settleMinimalSidebarConversation(row, cache)
  const confirm = useRunningTerminalCloseConfirmStore.getState()
  await vi.waitFor(() =>
    expect(
      useRunningTerminalCloseConfirmStore.getState().runningTerminalCloseConfirm
    ).not.toBeNull()
  )
  confirm.confirmRunningTerminalClose()
  await vi.waitFor(() =>
    expect(
      useRunningTerminalCloseConfirmStore.getState().runningTerminalCloseConfirm
    ).not.toBeNull()
  )
  expect(tabIds(botWorkspace)).toEqual(['first', 'second'])
  confirm.dismissRunningTerminalClose()
  expect(await settling).toBe(false)
  expect(tabIds(botWorkspace)).toEqual(['first', 'second'])
  expect(hostCloses()).toEqual([])
  expect(readMinimalSidebarPrefs().settledRows[row.id]).toBeUndefined()
  expect(toast.info).not.toHaveBeenCalled()
})

it('rechecks every target after confirmation and before removing the first duplicate', async () => {
  const first = chat('first', 'duplicate')
  const second = chat('second', 'duplicate')
  const row = rowFor(first)
  seed([first, second], workspaceId, false)
  const settling = settleMinimalSidebarConversation(row, cache)
  await vi.waitFor(() =>
    expect(
      useRunningTerminalCloseConfirmStore.getState().runningTerminalCloseConfirm
    ).not.toBeNull()
  )
  useAppStore.setState({
    unifiedTabsByWorktree: { [workspaceId]: [first, { ...second, isPinned: true }] }
  })
  useRunningTerminalCloseConfirmStore.getState().confirmRunningTerminalClose()
  expect(await settling).toBe(false)
  expect(tabIds()).toEqual(['first', 'second'])
  expect(hostCloses()).toEqual([])
  expect(minimalSidebarHeldCloses.read().has(row.id)).toBe(false)
  expect(readMinimalSidebarPrefs().settledRows[row.id]).toBeUndefined()
  expect(toast.info).not.toHaveBeenCalled()
})

function statusSource(settled: Tab[], active: Tab[] = []) {
  return createLiveTabStatusSource(
    indexRows(
      active.map((tab) => rowFor(tab)),
      useAppStore.getState().unifiedTabsByWorktree,
      {
        settledRows: settled.map((tab) => rowFor(tab, true))
      }
    )
  )
}

function renderMenu(source: ReturnType<typeof statusSource>['source'], workspace = workspaceId) {
  render(
    <MinimalTabStatusContext.Provider value={source}>
      <ContextMenu>
        <ContextMenuTrigger>Tab</ContextMenuTrigger>
        <ContextMenuContent>
          <CloseSettledTabsMenuItem worktreeId={workspace} groupId={groupId} />
        </ContextMenuContent>
      </ContextMenu>
    </MinimalTabStatusContext.Provider>
  )
  fireEvent.contextMenu(screen.getByText('Tab'))
}

it('tabbar-context-menu-closes-only-closable-settled-tabs', async () => {
  const inBot = { worktreeId: botWorkspace }
  const home = chat('home', bot.chatSessionId!, inBot)
  const a = chat('a', 'a', inBot)
  const b = chat('b', 'b', inBot)
  const active = chat('active', 'active', inBot)
  const pinned = chat('pinned', 'pinned', { ...inBot, isPinned: true })
  const otherGroup = chat('other', 'other', { ...inBot, groupId: 'right' })
  seed([home, a, b, active, pinned, otherGroup], botWorkspace)
  const status = statusSource([home, a, b, pinned, otherGroup], [active])
  expect(
    selectClosableSettledTabsInGroup(
      useAppStore.getState(),
      status.source.getSnapshot(),
      botWorkspace,
      groupId
    ).map((tab) => tab.id)
  ).toEqual(['a', 'b'])
  renderMenu(status.source, botWorkspace)
  await act(async () =>
    fireEvent.click(screen.getByRole('menuitem', { name: 'Close All Settled Tabs' }))
  )
  await vi.waitFor(() =>
    expect(tabIds(botWorkspace)).toEqual(['home', 'active', 'pinned', 'other'])
  )
})

it('tabbar-hides-when-none-and-runs-whenEmptied', async () => {
  const first = chat('first', 'first', { isPinned: true })
  seed([first])
  const status = statusSource([first])
  renderMenu(status.source)
  expect(screen.queryByText('Close All Settled Tabs')).toBeNull()
  cleanup()
  const terminal = makeUnifiedTab({
    id: 'terminal',
    entityId: 'terminal',
    worktreeId: workspaceId,
    groupId,
    executionHostId: 'local'
  })
  seed([chat('first'), terminal])
  const openTabs = useAppStore.getState().unifiedTabsByWorktree[workspaceId]!
  const all = statusSource(openTabs)
  expect(
    selectClosableSettledTabsInGroup(useAppStore.getState(), null, workspaceId, groupId)
  ).toEqual([])
  await closeSettledTabsInGroup(all.source, workspaceId, groupId)
  expect(tabIds()).toEqual([])
  expect(useAppStore.getState().activeWorktreeId).toBeNull()
})

it('tabbar rechecks pin and settled status when a running-close confirmation returns', async () => {
  const first = chat('first')
  const second = chat('second')
  seed([first, second], workspaceId, false)
  const status = statusSource([first, second])
  const closing = closeSettledTabsInGroup(status.source, workspaceId, groupId)
  await vi.waitFor(() =>
    expect(
      useRunningTerminalCloseConfirmStore.getState().runningTerminalCloseConfirm
    ).not.toBeNull()
  )
  useAppStore.setState({
    unifiedTabsByWorktree: { [workspaceId]: [{ ...first, isPinned: true }, second] }
  })
  act(() =>
    status.publish(
      indexRows([rowFor(second)], useAppStore.getState().unifiedTabsByWorktree, {
        settledRows: [rowFor(first, true)]
      })
    )
  )
  useRunningTerminalCloseConfirmStore.getState().confirmRunningTerminalClose()
  await closing
  expect(tabIds()).toEqual(['first', 'second'])
  expect(hostCloses()).toEqual([])
})
