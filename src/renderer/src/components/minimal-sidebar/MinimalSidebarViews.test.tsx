// @vitest-environment happy-dom
import React from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type {
  MinimalSidebarBotGroup,
  MinimalSidebarFolds,
  MinimalSidebarRow,
  MinimalSidebarStatusBuckets
} from './minimal-sidebar-types'

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string, params?: Record<string, unknown>) =>
    params
      ? Object.entries(params).reduce(
          (text, [name, value]) => text.replaceAll(`{{${name}}}`, String(value)),
          fallback
        )
      : fallback
}))
vi.mock('@/lib/keyboard/useShortcutLabel', () => ({
  useShortcutLabel: () => 'Ctrl+K'
}))

import { MinimalSidebarBottomDrawer } from './MinimalSidebarBottomDrawer'
import { MinimalSidebarBotGroupList, MinimalSidebarBotsView } from './MinimalSidebarBotsView'
import { MinimalSidebarHeader } from './MinimalSidebarHeader'
import { ANIME_PIXEL_SPRITES } from './minimal-sidebar-pixel-sprites'
import { MinimalSidebarPixelAvatar, resolvePixelAvatarSpec } from './MinimalSidebarPixelAvatar'
import { MinimalSidebarRowItem } from './MinimalSidebarRow'
import { MinimalSidebarStatusView } from './MinimalSidebarStatusView'

const BASE_FOLDS: MinimalSidebarFolds = {
  needs: true,
  done: true,
  working: true,
  archive: false,
  inactiveBots: false,
  openBotKeys: {},
  hasExplicitBotFolds: false
}

function makeRow(overrides: Partial<MinimalSidebarRow> & { id: string }): MinimalSidebarRow {
  return {
    kind: 'chat',
    isTemporaryWorktree: false,
    botKey: null,
    botName: null,
    hostId: 'local',
    hostLabel: 'Local',
    title: overrides.id,
    summary: '',
    status: 'idle',
    unread: false,
    lastActivityAt: 10_000,
    repoName: '',
    branch: '',
    path: '/repo',
    selected: false,
    target: { kind: 'worktree', worktreeId: overrides.id, hostId: 'local' },
    ...overrides
  }
}

function makeBotGroup(
  id: string,
  name: string,
  overrides: {
    readonly active?: boolean
    readonly paused?: boolean
    readonly dotStatus?: MinimalSidebarBotGroup['dotStatus']
    readonly rows?: readonly MinimalSidebarRow[]
  } = {}
): MinimalSidebarBotGroup {
  const paused = overrides.paused ?? false
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal bot fixture for UI interaction tests.
  const bot = { id, name, hostId: 'local', folderWorkspaceId: `fw-${id}`, paused } as unknown as Bot
  const botKey = botRefKey(bot)
  return {
    bot: {
      botKey,
      bot,
      name,
      hostId: 'local',
      hostLabel: 'Local',
      offline: false,
      paused,
      lastActivityAt: 10_000,
      sidebarIndex: 0,
      listedNeedsOwner: 0,
      fallbackStatus: overrides.dotStatus ?? 'idle',
      homeStatus: 'idle',
      fallbackUnread: false,
      active: overrides.active ?? false
    },
    rows: overrides.rows ?? [],
    counts: { failed: 0, needsYou: 0, doneUnread: 0, working: 0, urgent: 0 },
    dotStatus: overrides.dotStatus ?? 'idle',
    countTone: null,
    priority: 0,
    lastActivityAt: 10_000
  }
}

describe('MinimalSidebar v2 views (Reqs 1, 2, 3, 5, 6, 7)', () => {
  afterEach(() => {
    cleanup()
  })

  it('renames the primary view tab to Sessions while keeping Needs you filter intact (Req 1)', () => {
    const searchRef = React.createRef<HTMLInputElement>()
    render(
      <MinimalSidebarHeader
        view="status"
        onlyAttention={false}
        urgentCount={2}
        botCount={3}
        devices={[]}
        activeDevice="all"
        query=""
        searchInputRef={searchRef}
        onSelectView={vi.fn()}
        onToggleOnlyAttention={vi.fn()}
        onSelectDevice={vi.fn()}
        onQueryChange={vi.fn()}
        onOpenPalette={vi.fn()}
      />
    )

    expect(screen.getByRole('tab', { name: /Sessions/ })).toBeTruthy()
    expect(screen.queryByRole('tab', { name: /To-do/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Needs you' })).toBeTruthy()
  })

  it('shows Settle action only on Done · to settle rows, stops propagation, and supports Restore in docked Settled drawer (Revised Req 2 + Req 3)', () => {
    const failedRow = makeRow({ id: 'r-fail', title: 'Failed task', status: 'failed' })
    const needsRow = makeRow({ id: 'r-needs', title: 'Needs input', status: 'needs_you' })
    const workingRow = makeRow({ id: 'r-work', title: 'Running job', status: 'working' })
    const doneRow = makeRow({
      id: 'r-done',
      title: 'Finished report',
      status: 'done_unread',
      settledState: 'viewed',
      unread: true
    })
    const settledRow = makeRow({
      id: 'r-settled',
      title: 'Settled thread',
      status: 'idle',
      settledState: 'settled'
    })

    const buckets: MinimalSidebarStatusBuckets = {
      attention: [failedRow, needsRow],
      failedCount: 1,
      needsYouCount: 1,
      doneUnread: [doneRow],
      working: [workingRow],
      archive: [settledRow]
    }
    const onSelectRow = vi.fn()
    const onSettleRow = vi.fn()
    const onRestoreRow = vi.fn()
    const onDrawerScroll = vi.fn()

    render(
      <div>
        <MinimalSidebarStatusView
          buckets={buckets}
          folds={BASE_FOLDS}
          onlyAttention={false}
          query=""
          now={20_000}
          onToggleSection={vi.fn()}
          onSelectRow={onSelectRow}
          onSettleRow={onSettleRow}
          onHoverStart={vi.fn()}
          onHoverEnd={vi.fn()}
        />
        <MinimalSidebarBottomDrawer
          title="Settled"
          count={1}
          open={true}
          icon={<span>icon</span>}
          emptyText="No settled sessions"
          onToggle={vi.fn()}
          onScroll={onDrawerScroll}
          onMouseLeave={vi.fn()}
        >
          <MinimalSidebarRowItem
            row={settledRow}
            query=""
            now={20_000}
            action="restore"
            onSelect={onSelectRow}
            onRestore={onRestoreRow}
            onHoverStart={vi.fn()}
            onHoverEnd={vi.fn()}
          />
        </MinimalSidebarBottomDrawer>
      </div>
    )

    // Only the Done · to settle row has a Settle button; failed/needs_you/working NEVER get one.
    const settleButtons = screen.getAllByRole('button', { name: 'Settle' })
    expect(settleButtons).toHaveLength(1)

    // Clicking Settle stops propagation and does not open/select the row.
    fireEvent.click(settleButtons[0]!)
    expect(onSettleRow).toHaveBeenCalledWith(doneRow)
    expect(onSelectRow).not.toHaveBeenCalled()

    // Clicking the row body opens/selects the row without settling it.
    fireEvent.click(screen.getByRole('button', { name: /Finished report/ }))
    expect(onSelectRow).toHaveBeenCalledWith(doneRow)
    expect(onSettleRow).toHaveBeenCalledTimes(1)

    // Clicking Restore inside the Settled bottom drawer stops propagation and calls onRestoreRow.
    onSelectRow.mockClear()
    const drawer = screen.getByRole('region', { name: 'Settled' })
    fireEvent.click(within(drawer).getByRole('button', { name: 'Move back' }))
    expect(onRestoreRow).toHaveBeenCalledWith(settledRow)
    expect(onSelectRow).not.toHaveBeenCalled()

    // Scrolling the drawer body fires onScroll (which clears hover peek).
    const drawerBody = drawer.querySelector('.orca-ms-drawer-body')
    expect(drawerBody).not.toBeNull()
    fireEvent.scroll(drawerBody!)
    expect(onDrawerScroll).toHaveBeenCalledTimes(1)
  })

  it('expands & opens bot on name click, keeps expanded on repeat click, toggles fold only on chevron click, and renders Plan B pixel avatars, corner dots, status tags, and hover peek (Req 5 + Req 6 + Req 7 + Req 8)', () => {
    const collapsedBot = makeBotGroup('bot-a', 'Alpha Bot', {
      active: false,
      dotStatus: 'working',
      rows: [
        makeRow({ id: 'c1', kind: 'chat', title: 'Main thread' }),
        makeRow({ id: 'i1', kind: 'item', title: 'Review PR' }),
        makeRow({ id: 'w1', kind: 'worktree', title: 'Temp worker' })
      ]
    })
    const expandedActiveBot = makeBotGroup('bot-b', 'Beta Bot', { active: true })
    const pausedBot = makeBotGroup('bot-c', 'Gamma Bot', { paused: true })
    const onToggleBot = vi.fn()
    const onSelectBot = vi.fn()
    const onHoverStart = vi.fn()
    const onHoverEnd = vi.fn()

    const { container } = render(
      <div>
        <MinimalSidebarBotsView
          groups={[collapsedBot, expandedActiveBot]}
          standaloneRows={[]}
          expandedBotKeys={new Set([expandedActiveBot.bot.botKey])}
          query=""
          now={70_000}
          onToggleBot={onToggleBot}
          onSelectBot={onSelectBot}
          onSelectRow={vi.fn()}
          onHoverStart={onHoverStart}
          onHoverEnd={onHoverEnd}
        />
        <MinimalSidebarBottomDrawer
          title="Inactive bots"
          count={1}
          open={true}
          icon={<span>icon</span>}
          emptyText="No inactive bots"
          onToggle={vi.fn()}
          onScroll={vi.fn()}
          onMouseLeave={vi.fn()}
        >
          <MinimalSidebarBotGroupList
            groups={[pausedBot]}
            variant="inactive"
            expandedBotKeys={new Set()}
            query=""
            now={70_000}
            onToggleBot={onToggleBot}
            onSelectBot={onSelectBot}
            onSelectRow={vi.fn()}
            onHoverStart={onHoverStart}
            onHoverEnd={onHoverEnd}
          />
        </MinimalSidebarBottomDrawer>
      </div>
    )

    // 1. Clicking collapsed Bot name triggers onSelectBot(group, false) — NOT onToggleBot.
    const alphaBtn = screen.getByRole('button', { name: /^Alpha Bot/ })
    fireEvent.click(alphaBtn)
    expect(onSelectBot).toHaveBeenCalledWith(collapsedBot, false)
    expect(onToggleBot).not.toHaveBeenCalled()

    // Active bot renders 24px 12x12 crispEdges flat chibi anime pixel avatar, corner working dot, and Working tag.
    const alphaAvatar = container.querySelector('svg[data-pixel-avatar="bot-a"]')
    expect(alphaAvatar?.getAttribute('width')).toBe('24')
    expect(alphaAvatar?.getAttribute('height')).toBe('24')
    expect(alphaAvatar?.getAttribute('viewBox')).toBe('0 0 12 12')
    expect(alphaAvatar?.getAttribute('shape-rendering')).toBe('crispEdges')
    expect(alphaBtn.querySelector('.orca-ms-avatar-dot.is-working')).not.toBeNull()
    expect(screen.getByText('Working')).toBeTruthy()

    // Hovering a Bot row triggers hover peek distinguishing real chat vs item counts (excluding worktrees).
    fireEvent.mouseEnter(alphaBtn.closest('.orca-ms-row')!)
    expect(onHoverStart).toHaveBeenCalledWith(
      expect.objectContaining({
        id: `bot-group:${collapsedBot.bot.botKey}`,
        title: 'Alpha Bot',
        status: 'working',
        contextLabel: '1 chats · 1 items'
      }),
      expect.any(HTMLElement)
    )

    // 2. Clicking already-expanded Bot name triggers onSelectBot(group, true) so it stays open and focuses session.
    onSelectBot.mockClear()
    const activeBotBtn = screen.getByRole('button', { name: /^Beta Bot/ })
    expect(activeBotBtn.getAttribute('aria-current')).toBe('page')
    expect(activeBotBtn.closest('.orca-ms-row')?.classList.contains('is-selected')).toBe(true)
    fireEvent.click(activeBotBtn)
    expect(onSelectBot).toHaveBeenCalledWith(expandedActiveBot, true)
    expect(onToggleBot).not.toHaveBeenCalled()

    // 3. Clicking the left Chevron button ONLY toggles fold and NEVER triggers onSelectBot.
    onSelectBot.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Expand Alpha Bot' }))
    expect(onToggleBot).toHaveBeenCalledWith(collapsedBot.bot.botKey, false)
    expect(onSelectBot).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Collapse Beta Bot' }))
    expect(onToggleBot).toHaveBeenCalledWith(expandedActiveBot.bot.botKey, true)
    expect(onSelectBot).not.toHaveBeenCalled()

    // 4. Inactive drawer bot renders 20px muted pixel avatar and quiet Paused trailing meta.
    const pausedAvatar = container.querySelector('svg[data-pixel-avatar="bot-c"]')
    expect(pausedAvatar?.getAttribute('width')).toBe('20')
    expect(pausedAvatar?.getAttribute('height')).toBe('20')
    expect(pausedAvatar?.classList.contains('is-muted')).toBe(true)
    expect(screen.getByText('Paused')).toBeTruthy()
  })

  it('generates deterministic handcrafted 12x12 crispEdges flat chibi anime pixel avatars across bot IDs (Req 8-C)', () => {
    expect(ANIME_PIXEL_SPRITES).toHaveLength(10)
    for (const sprite of ANIME_PIXEL_SPRITES) {
      const rows = sprite.grid.split('|')
      expect(rows, sprite.id).toHaveLength(12)
      for (const row of rows) {
        expect(row, sprite.id).toHaveLength(12)
        for (const ch of row) {
          expect(sprite.palette[ch], `${sprite.id} missing palette color for '${ch}'`).toBeDefined()
        }
      }
    }

    const specA1 = resolvePixelAvatarSpec('orca-cto-bot')
    const specA2 = resolvePixelAvatarSpec('orca-cto-bot')
    expect(specA1).toEqual(specA2)
    expect(specA1.rects.length).toBeGreaterThan(10)
    for (const rect of specA1.rects) {
      expect(rect.x).toBeGreaterThanOrEqual(0)
      expect(rect.x + rect.width).toBeLessThanOrEqual(12)
      expect(rect.y).toBeGreaterThanOrEqual(0)
      expect(rect.y).toBeLessThan(12)
    }

    const distinctSprites = new Set(
      ['cto', 'douta2', 'y3-mcp', 'release-bot', 'qa-bot', 'docs-bot', 'ops-bot', 'ember'].map(
        (id) => resolvePixelAvatarSpec(id).spriteId
      )
    )
    expect(distinctSprites.size).toBeGreaterThanOrEqual(4)

    const { container } = render(<MinimalSidebarPixelAvatar botId="orca-cto-bot" size={24} />)
    const svg = container.querySelector('svg')
    expect(svg?.getAttribute('viewBox')).toBe('0 0 12 12')
    expect(svg?.getAttribute('shape-rendering')).toBe('crispEdges')
    expect(svg?.getAttribute('data-pixel-sprite')).toBe(specA1.spriteId)
    expect(svg?.querySelectorAll('rect').length).toBe(specA1.rects.length + 1)
  })

  it('shows No active bots right now when only inactive bots exist in device scope (Req 5)', () => {
    render(
      <MinimalSidebarBotsView
        groups={[]}
        hasInactiveBots={true}
        standaloneRows={[]}
        expandedBotKeys={new Set()}
        query=""
        now={20_000}
        onToggleBot={vi.fn()}
        onSelectBot={vi.fn()}
        onSelectRow={vi.fn()}
        onHoverStart={vi.fn()}
        onHoverEnd={vi.fn()}
      />
    )

    expect(screen.getByText('No active bots right now')).toBeTruthy()
  })
})
