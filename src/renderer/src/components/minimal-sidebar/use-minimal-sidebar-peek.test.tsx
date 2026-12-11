// @vitest-environment happy-dom
import React, { useMemo, useRef } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { MinimalSidebarRow } from './minimal-sidebar-types'
import { MinimalSidebarHoverPeek } from './MinimalSidebarHoverPeek'
import { canHandleMinimalSidebarSlashShortcut } from './MinimalSidebar'
import { clampPeekTop, useMinimalSidebarPeek } from './use-minimal-sidebar-peek'

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string, params?: Record<string, unknown>) =>
    params
      ? Object.entries(params).reduce(
          (text, [name, value]) => text.replaceAll(`{{${name}}}`, String(value)),
          fallback
        )
      : fallback
}))

function makeRow(
  id: string,
  title: string,
  overrides: Partial<MinimalSidebarRow> = {}
): MinimalSidebarRow {
  return {
    id,
    kind: 'session',
    botKey: null,
    botId: null,
    botName: null,
    hostId: 'local',
    hostLabel: 'Local',
    title,
    summary: `Summary for ${title}`,
    status: 'idle',
    unread: false,
    lastActivityAt: 10_000,
    repoName: '',
    branch: '',
    path: '/repo',
    selected: false,
    target: {
      kind: 'session',
      worktreeId: 'repo::main',
      hostId: 'local',
      tabId: `tab-${id}`,
      paneKey: `chat:${id}`,
      sessionId: id,
      isStructuredChat: true
    },
    ...overrides
  }
}

function PeekHarness({
  rows,
  contextKey,
  onOpenAttributedItem
}: {
  rows: readonly MinimalSidebarRow[]
  contextKey: string
  onOpenAttributedItem?: (bot: Bot, uid: string) => void
}): React.JSX.Element {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const visibleRowIds = useMemo(() => new Set(rows.map((row) => row.id)), [rows])
  const {
    peek,
    hidePeekImmediate,
    handleHoverStart,
    handleHoverEnd,
    handlePeekMouseEnter,
    handlePeekMouseLeave
  } = useMinimalSidebarPeek(rootRef, { contextKey, visibleRowIds })

  return (
    <div ref={rootRef}>
      <div data-testid="scroll-list" onScroll={hidePeekImmediate}>
        {rows.map((row) => (
          <button
            key={row.id}
            type="button"
            data-testid={`row-${row.id}`}
            onMouseEnter={(event) => handleHoverStart(row, event.currentTarget)}
            onMouseLeave={handleHoverEnd}
          >
            {row.title}
          </button>
        ))}
      </div>
      <MinimalSidebarHoverPeek
        peek={peek}
        onOpenAttributedItem={onOpenAttributedItem}
        onMouseEnter={handlePeekMouseEnter}
        onMouseLeave={handlePeekMouseLeave}
      />
    </div>
  )
}

describe('useMinimalSidebarPeek & MinimalSidebarHoverPeek (v3 attributed items + lifecycle)', () => {
  afterEach(() => {
    vi.useRealTimers()
    cleanup()
  })

  it('clears peek immediately without resurrection when context changes or target row unmounts', () => {
    const rowA = makeRow('row-a', 'Alpha Chat')
    const rowB = makeRow('row-b', 'Beta Chat')

    const { rerender } = render(<PeekHarness rows={[rowA, rowB]} contextKey="status|all||1" />)

    fireEvent.mouseEnter(screen.getByTestId('row-row-a'))
    expect(screen.getByRole('tooltip').textContent).toContain('Alpha Chat')

    rerender(<PeekHarness rows={[rowA, rowB]} contextKey="bots|all||1" />)
    expect(screen.queryByRole('tooltip')).toBeNull()

    rerender(<PeekHarness rows={[rowA, rowB]} contextKey="status|all||1" />)
    expect(screen.queryByRole('tooltip')).toBeNull()

    fireEvent.mouseEnter(screen.getByTestId('row-row-a'))
    expect(screen.getByRole('tooltip').textContent).toContain('Alpha Chat')

    rerender(<PeekHarness rows={[rowB]} contextKey="status|all||1" />)
    expect(screen.queryByRole('tooltip')).toBeNull()

    rerender(<PeekHarness rows={[rowA, rowB]} contextKey="status|all||1" />)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('clears peek on Escape, window blur, and sidebar scroll', () => {
    const rowA = makeRow('row-a', 'Alpha Chat')
    render(<PeekHarness rows={[rowA]} contextKey="status|all||1" />)

    fireEvent.mouseEnter(screen.getByTestId('row-row-a'))
    expect(screen.getByRole('tooltip')).not.toBeNull()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('tooltip')).toBeNull()

    fireEvent.mouseEnter(screen.getByTestId('row-row-a'))
    expect(screen.getByRole('tooltip')).not.toBeNull()
    fireEvent.blur(window)
    expect(screen.queryByRole('tooltip')).toBeNull()

    fireEvent.mouseEnter(screen.getByTestId('row-row-a'))
    expect(screen.getByRole('tooltip')).not.toBeNull()
    fireEvent.scroll(screen.getByTestId('scroll-list'))
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('stays open while pointer moves into the peek card, shows attributed BotItems, and dismisses 150ms after leaving', () => {
    vi.useFakeTimers()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal bot fixture for peek card click test.
    const bot = { id: 'cto', name: 'CTO Bot', hostId: 'local' } as unknown as Bot
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal attributed BotItem fixture.
    const item = { uid: 'item-uid-42', number: 42, status: 'needs_you' } as unknown as BotItem
    const onOpenAttributedItem = vi.fn()
    const rowA = makeRow('row-a', 'Release thread', {
      kind: 'chat',
      botName: 'CTO Bot',
      status: 'needs_you',
      contextLabel: 'Release Chat',
      attributedItems: [
        {
          uid: 'item-uid-42',
          number: 42,
          title: 'Approve v3 tag',
          itemStatus: 'needs_you',
          status: 'needs_you',
          summary: 'Ship it?',
          unread: true,
          lastActivityAt: 10_000,
          item
        }
      ],
      target: { kind: 'bot_home', bot }
    })
    render(
      <PeekHarness
        rows={[rowA]}
        contextKey="bots|all||1"
        onOpenAttributedItem={onOpenAttributedItem}
      />
    )

    const rowButton = screen.getByTestId('row-row-a')
    fireEvent.mouseEnter(rowButton)
    const tooltip = screen.getByRole('tooltip')
    expect(tooltip.textContent).toContain('Needs you')
    expect(tooltip.textContent).toContain('1 linked items')
    expect(tooltip.textContent).toContain('#42')
    expect(tooltip.textContent).toContain('Approve v3 tag')

    // Clicking an attributed BotItem inside the peek card dispatches onOpenAttributedItem.
    fireEvent.click(screen.getByRole('button', { name: /Approve v3 tag/ }))
    expect(onOpenAttributedItem).toHaveBeenCalledWith(bot, 'item-uid-42')

    // Pointer leaves row, enters tooltip before 150ms delay expires.
    fireEvent.mouseLeave(rowButton)
    act(() => {
      vi.advanceTimersByTime(80)
    })
    fireEvent.mouseEnter(tooltip)
    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(screen.queryByRole('tooltip')).not.toBeNull()

    // Leaving tooltip starts the 150ms dismiss timer.
    fireEvent.mouseLeave(tooltip)
    act(() => {
      vi.advanceTimersByTime(140)
    })
    expect(screen.queryByRole('tooltip')).not.toBeNull()
    act(() => {
      vi.advanceTimersByTime(20)
    })
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('clamps tall peek cards inside the viewport height', () => {
    expect(clampPeekTop(520, 340, 600)).toBe(248)
    expect(clampPeekTop(4, 160, 600)).toBe(12)
    expect(clampPeekTop(200, 700, 600)).toBe(12)
  })

  it('ignores global / shortcut when sidebar is hidden, on a rail page, or inside an inert ancestor', () => {
    const shell = document.createElement('div')
    const root = document.createElement('div')
    shell.appendChild(root)
    document.body.appendChild(shell)

    const slashEvent = new KeyboardEvent('keydown', { key: '/' })
    expect(canHandleMinimalSidebarSlashShortcut(slashEvent, root, true, false)).toBe(true)
    expect(canHandleMinimalSidebarSlashShortcut(slashEvent, root, false, false)).toBe(false)
    expect(canHandleMinimalSidebarSlashShortcut(slashEvent, root, true, true)).toBe(false)

    shell.setAttribute('inert', '')
    expect(canHandleMinimalSidebarSlashShortcut(slashEvent, root, true, false)).toBe(false)
    shell.removeAttribute('inert')

    shell.setAttribute('aria-hidden', 'true')
    expect(canHandleMinimalSidebarSlashShortcut(slashEvent, root, true, false)).toBe(false)

    shell.remove()
  })
})
