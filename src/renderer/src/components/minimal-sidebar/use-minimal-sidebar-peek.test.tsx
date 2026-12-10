// @vitest-environment happy-dom
import React, { useMemo, useRef } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MinimalSidebarRow } from './minimal-sidebar-types'
import { MinimalSidebarHoverPeek } from './MinimalSidebarHoverPeek'
import { useMinimalSidebarPeek } from './use-minimal-sidebar-peek'

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
}))

function makeRow(id: string, title: string): MinimalSidebarRow {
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
    repoName: 'orca',
    branch: 'main',
    path: '/repo',
    selected: false,
    target: { kind: 'worktree', worktreeId: id, hostId: 'local' }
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
  const { peek, hidePeekImmediate, handleHoverStart, handleHoverEnd } = useMinimalSidebarPeek(
    rootRef,
    { contextKey, visibleRowIds }
  )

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
      <MinimalSidebarHoverPeek peek={peek} />
    </div>
  )
}

describe('useMinimalSidebarPeek', () => {
  afterEach(() => {
    cleanup()
  })

  it('clears peek immediately without resurrection when context changes or target row unmounts', () => {
    const rowA = makeRow('row-a', 'Alpha Chat')
    const rowB = makeRow('row-b', 'Beta Chat')

    const { rerender } = render(<PeekHarness rows={[rowA, rowB]} contextKey="status|all||0|0" />)

    fireEvent.mouseEnter(screen.getByTestId('row-row-a'))
    expect(screen.getByRole('tooltip').textContent).toContain('Alpha Chat')

    // Filter/search/view switch changes contextKey without firing mouseLeave on the row.
    rerender(<PeekHarness rows={[rowA, rowB]} contextKey="bots|all||0|0" />)
    expect(screen.queryByRole('tooltip')).toBeNull()

    // Returning to the original context must not resurrect the stale hover peek.
    rerender(<PeekHarness rows={[rowA, rowB]} contextKey="status|all||0|0" />)
    expect(screen.queryByRole('tooltip')).toBeNull()

    // Hover again, then drop the hovered row from the visible set (unmount / fold / list update).
    fireEvent.mouseEnter(screen.getByTestId('row-row-a'))
    expect(screen.getByRole('tooltip').textContent).toContain('Alpha Chat')

    rerender(<PeekHarness rows={[rowB]} contextKey="status|all||0|0" />)
    expect(screen.queryByRole('tooltip')).toBeNull()

    // Re-appearing later must also not resurrect the old peek.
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
})
