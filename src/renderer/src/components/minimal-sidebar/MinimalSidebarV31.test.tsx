// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { MinimalSidebarBotsView } from './MinimalSidebarBotsView'
import type { MinimalSidebarConversationProps } from './MinimalSidebarConversations'
import { MinimalSidebarDrag } from './MinimalSidebarDrag'
import { createMinimalSidebarLiveBotCache } from './MinimalSidebarBotSubscriptions'
import { MinimalSidebarProjectsView } from './MinimalSidebarProjectsView'
import { MinimalSidebarSettledDrawer } from './MinimalSidebarSettledDrawer'
import { buildBotViewGroups } from './minimal-sidebar-bot-groups'
import {
  collectMinimalSidebarOrderInventory,
  withMinimalSidebarPersonalSessions
} from './minimal-sidebar-dual-views'
import { settleMinimalSidebarConversation } from './minimal-sidebar-native-settle'
import {
  markMinimalSidebarRowUnsettled,
  readMinimalSidebarPrefs,
  registerMinimalSidebarManualOrder,
  reorderMinimalSidebarManualOrder,
  resetMinimalSidebarPrefsForTest,
  settleMinimalSidebarRow,
  useMinimalSidebarPrefs
} from './minimal-sidebar-prefs'
import type { MinimalSidebarProjectDescriptor } from './minimal-sidebar-project-catalog'
import { buildProjectTreeView } from './minimal-sidebar-project-tree'
import type { MinimalSidebarBotSummary, MinimalSidebarRow } from './minimal-sidebar-types'

const noop = (): void => {}
const rowHandlers = {
  onSelect: noop,
  onMarkRead: noop,
  onSettle: noop,
  onHoverStart: noop,
  onHoverEnd: noop,
  botChatMenuHandlers: {
    onRenameSession: noop,
    onMarkRowRead: noop,
    onMarkRowUnread: noop,
    onSettleRow: noop,
    onRestoreRow: noop,
    onCopyText: noop,
    onDeleteSession: noop
  },
  sessionMenuHandlers: {
    onRenameSession: noop,
    onMarkRowRead: noop,
    onMarkRowUnread: noop,
    onSettleRow: noop,
    onRestoreRow: noop,
    onTogglePinSession: noop,
    onCopyText: noop,
    onCloseSessionTab: noop,
    onDeleteSession: noop,
    onDeleteSessionBranch: noop
  }
} satisfies Omit<MinimalSidebarConversationProps, 'now' | 'query'>
const bot = makeTestBot()
const botKey = 'local\u0000bot-1'
const bots: MinimalSidebarBotSummary[] = [
  {
    bot,
    botKey,
    name: bot.name,
    hostId: 'local',
    hostLabel: 'Local',
    offline: false,
    sidebarIndex: 0,
    listedNeedsOwner: 0,
    fallbackStatus: 'idle',
    homeStatus: 'idle',
    fallbackUnread: false,
    active: true
  }
]
bots.push({
  ...bots[0]!,
  bot: makeTestBot({ id: 'helper', name: 'Helper' }),
  botKey: 'local\u0000helper',
  name: 'Helper',
  sidebarIndex: 1
})
const now = 30_000
const catalog: MinimalSidebarProjectDescriptor[] = ['Alpha', 'Beta'].map((name) => ({
  projectKey: name,
  sourceKind: 'folder',
  name,
  path: `/${name}`,
  hostId: 'local',
  hostLabel: 'Local',
  primaryWorktreeId: `folder:${name}`,
  emptyChildWorktrees: [],
  lastActivityAt: 10
}))

function session(
  title: string,
  projectName: string,
  status: MinimalSidebarRow['status']
): MinimalSidebarRow {
  return {
    id: title,
    kind: 'session',
    title,
    projectKey: projectName,
    projectName,
    hostId: 'local',
    hostLabel: 'Local',
    botKey: null,
    botName: null,
    summary: '',
    status,
    unread: false,
    lastActivityAt: 10,
    repoName: projectName,
    branch: '',
    path: `/${projectName}`,
    selected: false,
    target: {
      kind: 'session',
      worktreeId: `folder:${projectName}`,
      hostId: 'local',
      tabId: title,
      paneKey: title,
      sessionId: null,
      isStructuredChat: false
    }
  }
}

function chat(title: string, unread: boolean, home = false): MinimalSidebarRow {
  const chat: BotChatTreeChat = {
    chatId: title,
    title,
    origin: home ? 'home' : 'side',
    live: 'idle',
    lastActiveAt: 10,
    unread,
    closed: false,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0
  }
  return {
    ...session(title, '', 'done_unread'),
    id: `chat:${title}`,
    kind: 'chat',
    botKey,
    botId: bot.id,
    botName: bot.name,
    isHomeChat: home,
    unread,
    target: { kind: 'chat', bot, chat }
  }
}

const sessions = [
  session('First', 'Alpha', 'idle'),
  session('Running', 'Alpha', 'working'),
  session('Waiting', 'Beta', 'needs_you')
]
const botRows = [
  chat('Home Chat', true, true),
  chat('Unread topic', true),
  chat('Viewed topic', false),
  chat('Old topic', false)
]

function projectViews(prefs: ReturnType<typeof readMinimalSidebarPrefs>, query: string) {
  const { manualOrder } = prefs
  const projectedBots = buildBotViewGroups(bots, botRows, {
    activeDevice: 'all',
    query: '',
    now,
    settlement: prefs,
    manualOrder
  })
  const tree = buildProjectTreeView({
    activeDevice: 'all',
    query,
    catalog,
    bots,
    sessionRows: sessions,
    botRows,
    projectedBots,
    boundProjectKeysByBotKey: new Map(),
    closedSessions: [],
    hostLabels: new Map(),
    localDeviceLabel: 'Local',
    now,
    settlement: prefs,
    manualOrder
  })
  return {
    tree,
    projectedBots,
    botView: withMinimalSidebarPersonalSessions(projectedBots, tree, query, manualOrder)
  }
}

const cache = createMinimalSidebarLiveBotCache()

function Views({ view = 'status', query = '' }: { view?: 'status' | 'bots'; query?: string }) {
  const prefs = useMinimalSidebarPrefs()
  const { tree, botView } = projectViews(prefs, query)
  const rowProps = { ...rowHandlers, query, now }
  const restore = (row: MinimalSidebarRow): void => {
    markMinimalSidebarRowUnsettled(row.id, Date.now())
  }
  return (
    <MinimalSidebarDrag
      disabled={query.trim().length > 0}
      onReorder={(request) => reorderMinimalSidebarManualOrder({ ...request, query })}
      onSettle={(row) => void settleMinimalSidebarConversation(row, cache)}
      onRestore={restore}
    >
      {view === 'status' ? (
        <MinimalSidebarProjectsView
          projects={tree.projects}
          unboundBotSessions={tree.unboundBotSessions}
          unboundBotsOpen={!query.trim()}
          collapsedProjectKeys={{}}
          showMachineBadge={false}
          onToggleProject={noop}
          onToggleUnboundBots={noop}
          onNewProjectSession={noop}
          onScroll={noop}
          onMouseLeave={noop}
          projectMenuHandlers={{
            onNewProjectSession: noop,
            onNewProjectWorktree: noop,
            onOpenProjectDir: noop,
            onCopyText: noop,
            onCleanupEmptyBranch: noop,
            onRemoveProject: noop
          }}
          rowProps={rowProps}
        />
      ) : (
        <MinimalSidebarBotsView
          groups={botView.activeGroups}
          personalProjectSessions={botView.personalProjectSessions}
          personalSessionsOpen
          onTogglePersonalSessions={noop}
          onScroll={noop}
          onMouseLeave={noop}
          expandedBotKeys={new Set([botKey])}
          query={query}
          now={now}
          onToggleBot={noop}
          onSelectBot={noop}
          onSelectRow={noop}
          onSettleRow={noop}
          onHoverStart={noop}
          onHoverEnd={noop}
          botMenuHandlers={{
            onRenameBot: noop,
            onToggleBotPaused: noop,
            onMarkBotRead: noop,
            onCopyText: noop,
            onShareBot: noop,
            onOpenBotSettings: noop
          }}
          sessionMenuHandlers={rowProps.sessionMenuHandlers}
          botChatMenuHandlers={rowProps.botChatMenuHandlers}
        />
      )}
      <MinimalSidebarSettledDrawer
        {...rowProps}
        rows={tree.settledRows}
        open
        onRestore={restore}
        onToggle={noop}
        onScroll={noop}
      />
    </MinimalSidebarDrag>
  )
}

beforeEach(() => {
  window.localStorage.clear()
  resetMinimalSidebarPrefsForTest()
  const { tree, projectedBots } = projectViews(readMinimalSidebarPrefs(), '')
  registerMinimalSidebarManualOrder(collectMinimalSidebarOrderInventory(tree, projectedBots))
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  window.localStorage.clear()
  resetMinimalSidebarPrefsForTest()
})

function rowTitleFor(label: string): HTMLElement {
  return screen.getByText(label, { selector: '.orca-ms-row-title, .orca-ms-proj-name' })
}

function itemFor(label: string): Element {
  const item = rowTitleFor(label).closest('.orca-ms-drag-item')
  if (!item) {
    throw new Error(`Missing drag item for ${label}`)
  }
  return item
}

function pointerDrag(label: string, target: Element): { drop: () => void } {
  const row = rowTitleFor(label).closest('button')!
  const source = itemFor(label)
  const sourceRect = vi
    .spyOn(source, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 0, 200, 24))
  const targetRect = vi
    .spyOn(target, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 60, 200, 24))
  const hit = vi.spyOn(document, 'elementFromPoint').mockReturnValue(target)
  fireEvent.mouseDown(row, { button: 0, clientX: 10, clientY: 10 })
  fireEvent.mouseMove(document, { clientX: 10, clientY: 13 })
  expect(source.hasAttribute('data-dragging')).toBe(false)
  fireEvent.mouseMove(document, { clientX: 10, clientY: 20 })
  fireEvent.mouseMove(document, { clientX: 10, clientY: 70 })
  return {
    drop: () => {
      fireEvent.mouseUp(document, { clientX: 10, clientY: 70 })
      sourceRect.mockRestore()
      targetRect.mockRestore()
      hit.mockRestore()
    }
  }
}

it('preserves manual order across allowed, blocked and cross-project pointer drops', async () => {
  const { container, rerender } = render(<Views />)
  const drawer = screen.getByRole('region', { name: 'Settled' })
  const order = () => readMinimalSidebarPrefs().manualOrder?.sessionsByProject.Alpha
  expect(order()).toEqual(['First', 'Running'])

  for (const child of [
    itemFor('First').querySelector('[data-minimal-settle]')!,
    itemFor('Alpha').querySelector('[data-project-new-session]')!
  ]) {
    fireEvent.pointerDown(child, { button: 0, clientX: 10, clientY: 10 })
    fireEvent.mouseDown(child, { button: 0, clientX: 10, clientY: 10 })
    fireEvent.mouseMove(document, { clientX: 10, clientY: 70 })
    expect(container.querySelector('[data-dragging]')).toBeNull()
    fireEvent.mouseUp(document)
  }

  pointerDrag('First', itemFor('Waiting')).drop()
  expect(order()).toEqual(['First', 'Running'])

  const reorder = pointerDrag('Running', itemFor('First'))
  expect(itemFor('First').getAttribute('data-insert')).toBe('before')
  reorder.drop()
  expect(order()).toEqual(['Running', 'First'])

  for (const label of ['Running', 'Waiting']) {
    const blocked = pointerDrag(label, drawer)
    expect(drawer.getAttribute('data-drop-tone')).toBe('blocked')
    blocked.drop()
  }
  expect(readMinimalSidebarPrefs().settledRows).toEqual({})

  const settle = pointerDrag('First', drawer)
  expect(drawer.getAttribute('data-drop-tone')).toBe('allowed')
  await act(async () => settle.drop())
  expect(within(drawer).getByText('First')).toBeTruthy()
  expect(order()).toEqual(['Running', 'First'])

  const active = container.querySelector<HTMLElement>('.orca-ms-scroll')
  if (!active) {
    throw new Error('Missing active list')
  }
  const restore = pointerDrag('First', active)
  expect(active.getAttribute('data-drop-tone')).toBe('allowed')
  restore.drop()
  expect(within(drawer).queryByText('First')).toBeNull()
  expect(within(active).getByText('First')).toBeTruthy()
  expect(order()).toEqual(['Running', 'First'])

  rerender(<Views query="  First  " />)
  expect(container.querySelector('[aria-roledescription="sortable"]')).toBeNull()
})

it('keeps the two view orders independent and Home fixed while sharing settled rows', async () => {
  settleMinimalSidebarRow('chat:Old topic', 20)
  const { container, rerender } = render(<Views />)
  expect(screen.getAllByText('📁', { selector: '[data-project-key] [aria-hidden]' })).toHaveLength(
    2
  )
  const generic = container.querySelector<HTMLElement>('[data-fallback-group="unboundBotSessions"]')
  if (!generic) {
    throw new Error('Missing General Bots')
  }
  expect(
    within(generic).getByText('Reviewer · Home Chat').closest('button')?.textContent
  ).toContain('Done · unread')
  expect(
    within(generic)
      .getByText('Reviewer · Home Chat')
      .closest('button')
      ?.hasAttribute('aria-roledescription')
  ).toBe(false)
  expect(
    within(generic)
      .getByText('Reviewer · Viewed topic')
      .closest('.orca-ms-row')
      ?.querySelector('.is-idle')
  ).toBeTruthy()
  expect(
    within(generic)
      .getByText('Reviewer · Unread topic')
      .closest('.orca-ms-row')
      ?.querySelector('.is-done-unread')
  ).toBeTruthy()
  const settled = () => within(screen.getByRole('region', { name: 'Settled' }))
  expect(settled().getByText('Reviewer · Old topic')).toBeTruthy()
  expect(
    settled()
      .getByText('Reviewer · Old topic')
      .closest('.orca-ms-row')
      ?.querySelector('.orca-ms-dot.is-settled')
  ).toBeTruthy()
  expect(
    settled()
      .getByText('Reviewer · Old topic')
      .closest('.orca-ms-row')
      ?.querySelector('button[data-minimal-restore]')
  ).toBeTruthy()
  expect(settled().queryByText('Reviewer', { exact: true })).toBeNull()
  pointerDrag('Alpha', itemFor('Beta')).drop()
  pointerDrag('Reviewer · Viewed topic', itemFor('Reviewer · Unread topic')).drop()
  const manualOrder = () => readMinimalSidebarPrefs().manualOrder
  expect(manualOrder()?.projects).toEqual(['Beta', 'Alpha'])
  expect(manualOrder()?.unboundBotSessions).toEqual([
    'bot-home:local\u0000bot-1',
    'chat:Old topic',
    'chat:Viewed topic',
    'chat:Unread topic'
  ])

  rerender(<Views view="bots" />)
  expect(screen.getByRole('button', { name: /^Personal project sessions/ })).toBeTruthy()
  expect(
    screen.getByText('First').closest('.orca-ms-row')?.querySelector('.orca-ms-trail-tag')
      ?.textContent
  ).toBe('Alpha')
  expect(
    container
      .querySelector('[data-bot-conversations]')
      ?.firstElementChild?.hasAttribute('data-bot-home-row')
  ).toBe(true)
  expect(
    screen.getByText('Home Chat').closest('button')?.hasAttribute('aria-roledescription')
  ).toBe(false)
  expect(settled().getByText('Reviewer · Old topic')).toBeTruthy()
  expect(settled().queryByText('Reviewer', { exact: true })).toBeNull()
  pointerDrag('Reviewer', itemFor('Helper')).drop()
  pointerDrag('First', itemFor('Waiting')).drop()
  expect(manualOrder()?.bots).toEqual(['local\u0000helper', 'local\u0000bot-1'])
  expect(manualOrder()?.personalSessionsInBots).toEqual(['Running', 'Waiting', 'First'])

  const keyboardHandle = screen.getByText('Viewed topic').closest('button')!
  vi.spyOn(itemFor('Viewed topic'), 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 60, 200, 24)
  )
  vi.spyOn(itemFor('Unread topic'), 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 30, 200, 24)
  )
  keyboardHandle.focus()
  vi.useFakeTimers()
  try {
    fireEvent.keyDown(keyboardHandle, { code: 'Space', key: ' ' })
    await act(async () => vi.advanceTimersByTime(0))
    fireEvent.keyDown(keyboardHandle, { code: 'ArrowUp' })
    fireEvent.keyDown(keyboardHandle, { code: 'Space', key: ' ' })
  } finally {
    vi.useRealTimers()
  }
  expect(manualOrder()?.topicsByBot[botKey]).toEqual([
    'chat:Old topic',
    'chat:Viewed topic',
    'chat:Unread topic'
  ])
  expect(
    container
      .querySelector('[data-bot-conversations]')
      ?.firstElementChild?.hasAttribute('data-bot-home-row')
  ).toBe(true)
})
