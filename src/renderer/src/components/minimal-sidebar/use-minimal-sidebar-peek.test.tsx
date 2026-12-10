// @vitest-environment happy-dom
import React, { useMemo, useRef } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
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
    kind: 'chat',
    isTemporaryWorktree: false,
    botKey: null,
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
    target: { kind: 'worktree', worktreeId: id, hostId: 'local' },
    ...overrides
  }
}

function PeekHarness({
  rows,
  contextKey
}: {
  rows: readonly MinimalSidebarRow[]
  contextKey: string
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
        onMouseEnter={handlePeekMouseEnter}
        onMouseLeave={handlePeekMouseLeave}
      />
    </div>
  )
}

describe('useMinimalSidebarPeek & MinimalSidebarHoverPeek (B9, B11, B12)', () => {
  afterEach(() => {
    vi.useRealTimers()
    cleanup()
  })

  it('clears peek immediately without resurrection when context changes or target row unmounts', () => {
    const rowA = makeRow('row-a', 'Alpha Chat')
    const rowB = makeRow('row-b', 'Beta Chat')

    const { rerender } = render(<PeekHarness rows={[rowA, rowB]} contextKey="status|all||0|0" />)

    fireEvent.mouseEnter(screen.getByTestId('row-row-a'))
    expect(screen.getByRole('tooltip').textContent).toContain('Alpha Chat')

    rerender(<PeekHarness rows={[rowA, rowB]} contextKey="bots|all||0|0" />)
    expect(screen.queryByRole('tooltip')).toBeNull()

    rerender(<PeekHarness rows={[rowA, rowB]} contextKey="status|all||0|0" />)
    expect(screen.queryByRole('tooltip')).toBeNull()

    fireEvent.mouseEnter(screen.getByTestId('row-row-a'))
    expect(screen.getByRole('tooltip').textContent).toContain('Alpha Chat')

    rerender(<PeekHarness rows={[rowB]} contextKey="status|all||0|0" />)
    expect(screen.queryByRole('tooltip')).toBeNull()

    rerender(<PeekHarness rows={[rowA, rowB]} contextKey="status|all||0|0" />)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('clears peek on Escape, window blur, and sidebar scroll', () => {
    const rowA = makeRow('row-a', 'Alpha Chat')
    render(<PeekHarness rows={[rowA]} contextKey="status|all||0|0" />)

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

  it('stays open while pointer moves into the peek card and dismisses 150ms after leaving (B11)', () => {
    vi.useFakeTimers()
    const rowA = makeRow('row-a', 'Long question item', {
      kind: 'item',
      itemStatus: 'waiting',
      contextLabel: 'Release Chat',
      botName: 'CTO Bot'
    })
    render(<PeekHarness rows={[rowA]} contextKey="status|all||0|0" />)

    const rowButton = screen.getByTestId('row-row-a')
    fireEvent.mouseEnter(rowButton)
    const tooltip = screen.getByRole('tooltip')
    expect(tooltip.textContent).toContain('Waiting')
    expect(tooltip.textContent).toContain('Chat: Release Chat')
    expect(tooltip.textContent).not.toContain('Repo:')
    expect(tooltip.textContent).not.toContain('Branch:')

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

  it('clamps tall peek cards inside the viewport height (B11)', () => {
    expect(clampPeekTop(520, 340, 600)).toBe(248)
    expect(clampPeekTop(4, 160, 600)).toBe(12)
    expect(clampPeekTop(200, 700, 600)).toBe(12)
  })

  it('ignores global / shortcut when sidebar is hidden, on a rail page, or inside an inert ancestor (B9)', () => {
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
