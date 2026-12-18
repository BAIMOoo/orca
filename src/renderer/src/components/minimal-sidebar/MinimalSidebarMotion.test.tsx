// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu'
import { MinimalSidebarCopyMenuItem } from './MinimalSidebarCopyMenuItem'
import { MinimalSidebarHoverPeekPresence } from './MinimalSidebarHoverPeekPresence'
import { MinimalSidebarViewStage } from './MinimalSidebarViewStage'
import { MinimalSidebarWalnutDeck } from './MinimalSidebarWalnutDeck'
import type { MinimalSidebarRow, MinimalSidebarView } from './minimal-sidebar-types'

let reducedMotion = false

function extractKeyframesBlocks(css: string): string[] {
  const blocks: string[] = []
  const startRe = /@keyframes\s+[^{]+\{/g
  let match: RegExpExecArray | null
  while ((match = startRe.exec(css)) !== null) {
    let depth = 1
    let idx = match.index + match[0].length
    while (idx < css.length && depth > 0) {
      if (css[idx] === '{') {
        depth++
      } else if (css[idx] === '}') {
        depth--
      }
      idx++
    }
    blocks.push(css.slice(match.index, idx))
  }
  return blocks
}

function makePeekRow(): MinimalSidebarRow {
  return {
    id: 'row-peek-1',
    kind: 'session',
    title: 'Inspect motion pipeline',
    projectKey: 'orca',
    projectName: 'Orca',
    hostId: 'local',
    hostLabel: 'Local',
    botKey: null,
    botName: null,
    summary: 'Verifying smooth hover peek exit',
    status: 'working',
    unread: false,
    lastActivityAt: 1000,
    repoName: 'Orca',
    branch: 'main',
    path: '/work/orca',
    selected: false,
    target: {
      kind: 'session',
      worktreeId: 'folder:orca',
      hostId: 'local',
      tabId: 'tab-1',
      paneKey: 'pane-1',
      sessionId: 'sess-1',
      isStructuredChat: true
    }
  }
}

function WalnutDeckHarness({ initial = 'status' }: { initial?: MinimalSidebarView }) {
  const [view, setView] = useState<MinimalSidebarView>(initial)
  return (
    <MinimalSidebarWalnutDeck
      view={view}
      sessionDoneUnreadCount={2}
      sessionUrgentCount={2}
      botDoneUnreadCount={1}
      botUrgentCount={1}
      workingCount={3}
      workingBadgeStatus="needs_you"
      onSelectView={setView}
    />
  )
}

beforeEach(() => {
  reducedMotion = false
  const nativeMatchMedia = window.matchMedia.bind(window)
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
    const result = nativeMatchMedia(query)
    if (query === '(prefers-reduced-motion: reduce)') {
      Object.defineProperty(result, 'matches', { get: () => reducedMotion })
    }
    return result
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('MinimalSidebar Wave 2A walnut deck and motion contracts', () => {
  it('W2A-WALNUT-GPU: drives directed 6-state arcs across Sessions -> Working -> Bots with fixed slots, keyboard tablist semantics, and zero GPU redline violations', () => {
    const { container } = render(<WalnutDeckHarness initial="status" />)
    const deck = container.querySelector<HTMLElement>('.orca-ms-walnut-deck')!
    expect(deck.getAttribute('role')).toBe('tablist')
    expect(deck.getAttribute('data-walnut-state')).toBe('init-0')
    expect(deck.getAttribute('data-walnut-motion')).toBe('full')
    expect(deck.style.getPropertyValue('--ms-walnut-grain')).toContain('url(')
    expect(deck.querySelector('.orca-ms-walnut-well')).toBeTruthy()
    expect(deck.querySelector('.orca-ms-walnut-lip')).toBeTruthy()

    const tabs = screen.getAllByRole('tab')
    expect(tabs).toHaveLength(3)
    expect(tabs.map((tab) => tab.getAttribute('data-walnut-slot'))).toEqual(['0', '1', '2'])
    expect(tabs[0]!.getAttribute('aria-selected')).toBe('true')
    expect(tabs[0]!.tabIndex).toBe(0)
    expect(tabs[1]!.tabIndex).toBe(-1)
    expect(tabs[2]!.tabIndex).toBe(-1)

    // Sessions (0) -> Working (2) -> Bots (1)
    fireEvent.click(tabs[2]!)
    expect(deck.getAttribute('data-walnut-state')).toBe('02')
    expect(deck.getAttribute('data-walnut-active')).toBe('working')
    expect(deck.getAttribute('data-walnut-prev')).toBe('status')
    expect(tabs[2]!.getAttribute('aria-selected')).toBe('true')
    expect(tabs[0]!.getAttribute('aria-selected')).toBe('false')

    fireEvent.click(tabs[1]!)
    expect(deck.getAttribute('data-walnut-state')).toBe('21')
    expect(deck.getAttribute('data-walnut-active')).toBe('bots')
    expect(deck.getAttribute('data-walnut-prev')).toBe('working')
    expect(tabs[1]!.getAttribute('aria-selected')).toBe('true')

    // Keyboard roving focus: ArrowRight -> Working (12), ArrowLeft -> Bots (21), Home -> Sessions (10), End -> Working (02)
    fireEvent.keyDown(tabs[1]!, { key: 'ArrowRight' })
    expect(deck.getAttribute('data-walnut-state')).toBe('12')
    expect(document.activeElement).toBe(tabs[2])

    fireEvent.keyDown(tabs[2]!, { key: 'ArrowLeft' })
    expect(deck.getAttribute('data-walnut-state')).toBe('21')
    expect(document.activeElement).toBe(tabs[1])

    fireEvent.keyDown(tabs[1]!, { key: 'Home' })
    expect(deck.getAttribute('data-walnut-state')).toBe('10')
    expect(document.activeElement).toBe(tabs[0])

    fireEvent.keyDown(tabs[0]!, { key: 'End' })
    expect(deck.getAttribute('data-walnut-state')).toBe('02')
    expect(document.activeElement).toBe(tabs[2])

    // Static CSS GPU 120 FPS & half-pocket invariants
    const walnutCss = readFileSync(path.resolve(__dirname, 'minimal-sidebar-walnut.css'), 'utf8')
    const keyframes = extractKeyframesBlocks(walnutCss)
    expect(keyframes.length).toBeGreaterThanOrEqual(13)
    for (const block of keyframes) {
      expect(block).not.toContain('box-shadow')
      expect(block).not.toContain('filter:')
      expect(block).not.toContain(':has(')
      expect(block).not.toContain('var(')
    }
    expect(walnutCss).not.toContain('filter:')
    expect(walnutCss).not.toContain(':has(')
    expect(walnutCss).not.toMatch(/transition[^;]*\bcolor\b/)
    expect(walnutCss).toMatch(/\.orca-ms-walnut-deck\s*\{[^}]*width:\s*214px;/)
    expect(walnutCss).toMatch(/\.orca-ms-walnut-deck\s*\{[^}]*height:\s*100px;/)
    expect(walnutCss).toMatch(/\.orca-ms-walnut-deck\s*\{[^}]*contain:\s*layout style;/)
    expect(walnutCss).toMatch(/\.orca-ms-walnut-lip\s*\{[^}]*top:\s*70px;[^}]*z-index:\s*8;/)
    expect(walnutCss).toMatch(/\.orca-ms-walnut-lip\s*\{[^}]*background:\s*var\(--ms-sidebar\);/)
    expect(walnutCss).toContain('background-size: 110px 62px;')
    expect(walnutCss).toContain('rgba(12, 7, 4, 0.18)')
    expect(walnutCss).toContain('translate3d(0, -4.5px, 0)')
    expect(walnutCss).toContain('@media (prefers-reduced-motion: reduce)')

    // Ensure main minimal-sidebar CSS preserves drag-safety and reduced-motion closure
    const mainCss = readFileSync(path.resolve(__dirname, 'minimal-sidebar.css'), 'utf8')
    const splitLowerRule = /\.orca-ms-split-lower\s*\{([^}]*)\}/.exec(mainCss)?.[1] ?? ''
    expect(splitLowerRule).not.toContain('flex-basis')
    expect(splitLowerRule).not.toContain('transition')
    const reducedBlock = mainCss.slice(
      mainCss.lastIndexOf('@media (prefers-reduced-motion: reduce)')
    )
    for (const selector of [
      '.orca-ms-chev',
      '.orca-ms-row',
      '.orca-ms-split-handle::before',
      '.orca-ms-split-handle::after',
      '.orca-ms-dev-pill',
      '.orca-ms-drawer'
    ]) {
      expect(reducedBlock).toContain(selector)
    }
  })

  it('W2A-WALNUT-REDUCED: switches views and list stage synchronously in 0ms under prefers-reduced-motion', () => {
    reducedMotion = true
    vi.useFakeTimers()

    const { container } = render(<WalnutDeckHarness initial="status" />)
    const deck = container.querySelector<HTMLElement>('.orca-ms-walnut-deck')!
    const tabs = screen.getAllByRole('tab')

    expect(deck.getAttribute('data-walnut-motion')).toBe('reduced')
    fireEvent.click(tabs[2]!)
    expect(deck.getAttribute('data-walnut-state')).toBe('steady-02')
    fireEvent.click(tabs[1]!)
    expect(deck.getAttribute('data-walnut-state')).toBe('steady-21')

    const stageView = render(
      <MinimalSidebarViewStage
        activeView="status"
        isScrolled={false}
        query=""
        onQueryChange={() => {}}
        onScrollToTop={() => {}}
      >
        <div>List body</div>
      </MinimalSidebarViewStage>
    )
    stageView.rerender(
      <MinimalSidebarViewStage
        activeView="working"
        isScrolled={false}
        query=""
        onQueryChange={() => {}}
        onScrollToTop={() => {}}
      >
        <div>Working body</div>
      </MinimalSidebarViewStage>
    )
    const stageEl = stageView.container.querySelector<HTMLElement>('.orca-ms-view-stage')!
    expect(stageEl.classList.contains('is-view-entering')).toBe(false)
    expect(stageEl.getAttribute('data-view-motion')).toBe('steady')

    const peek = { row: makePeekRow(), top: 24, left: 260 }
    const peekView = render(<MinimalSidebarHoverPeekPresence peek={peek} />)
    expect(document.querySelector('.orca-ms-peek')).toBeTruthy()
    peekView.rerender(<MinimalSidebarHoverPeekPresence peek={null} />)
    expect(document.querySelector('.orca-ms-peek')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps HoverPeek inert during soft exit, unmounts immediately on immediateDismiss, and wires floating capsule and copy micro-feedback', async () => {
    vi.useFakeTimers()
    const peek = { row: makePeekRow(), top: 24, left: 260 }

    // 1. Soft hover-leave keeps exiting card inert for 280ms before unmounting.
    const peekView = render(<MinimalSidebarHoverPeekPresence peek={peek} />)
    expect(document.querySelector('.orca-ms-peek')?.getAttribute('data-fm-state')).toBe('entering')
    peekView.rerender(<MinimalSidebarHoverPeekPresence peek={null} immediateDismiss={false} />)
    const exitingPeek = document.querySelector<HTMLElement>('.orca-ms-peek')!
    expect(exitingPeek).toBeTruthy()
    expect(exitingPeek.getAttribute('data-fm-state')).toBe('exiting')
    expect(exitingPeek.inert).toBe(true)
    expect(exitingPeek.getAttribute('aria-hidden')).toBe('true')
    act(() => {
      vi.advanceTimersByTime(280)
    })
    expect(document.querySelector('.orca-ms-peek')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)

    // 2. Immediate dismiss (scroll/drag/collapse-all) removes peek synchronously with zero timers.
    peekView.rerender(<MinimalSidebarHoverPeekPresence peek={peek} immediateDismiss={false} />)
    expect(document.querySelector('.orca-ms-peek')).toBeTruthy()
    peekView.rerender(<MinimalSidebarHoverPeekPresence peek={null} immediateDismiss />)
    expect(document.querySelector('.orca-ms-peek')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
    peekView.unmount()

    // 3. FloatingActionCapsule appears when scrolled, syncs query, and triggers scroll-to-top.
    const onQueryChange = vi.fn()
    const onScrollToTop = vi.fn()
    const stage = render(
      <MinimalSidebarViewStage
        activeView="status"
        isScrolled={false}
        query=""
        onQueryChange={onQueryChange}
        onScrollToTop={onScrollToTop}
      >
        <div>Sessions list</div>
      </MinimalSidebarViewStage>
    )
    expect(stage.container.querySelector('[data-minimal-floating-capsule]')).toBeNull()
    expect(
      stage.container.querySelector('.orca-ms-view-stage')?.getAttribute('data-view-motion')
    ).toBe('steady')

    stage.rerender(
      <MinimalSidebarViewStage
        activeView="bots"
        isScrolled
        query=""
        onQueryChange={onQueryChange}
        onScrollToTop={onScrollToTop}
      >
        <div>Bots list</div>
      </MinimalSidebarViewStage>
    )
    expect(
      stage.container.querySelector('.orca-ms-view-stage')?.classList.contains('is-view-entering')
    ).toBe(true)
    expect(stage.container.querySelector('[data-minimal-floating-capsule]')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Quick search' }))
    const floatingInput = screen.getByRole('textbox', { name: 'Quick search' })
    fireEvent.change(floatingInput, { target: { value: 'walnut' } })
    expect(onQueryChange).toHaveBeenCalledWith('walnut')
    fireEvent.click(screen.getByRole('button', { name: 'Back to top' }))
    expect(onScrollToTop).toHaveBeenCalledTimes(1)
    stage.unmount()

    // 4. Copy menu item invokes onCopy and toggles CopyFeedbackIcon without timer leaks.
    vi.useRealTimers()
    const onCopy = vi.fn()
    const copyView = render(
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <button type="button">Row Trigger</button>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <MinimalSidebarCopyMenuItem label="Copy session ID" onCopy={onCopy} />
        </ContextMenuContent>
      </ContextMenu>
    )
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Row Trigger' }))
    const copyItem = await screen.findByRole('menuitem', { name: 'Copy session ID' })
    expect(copyItem.querySelector('[data-fm-copied="false"]')).toBeTruthy()
    fireEvent.click(copyItem)
    expect(onCopy).toHaveBeenCalledTimes(1)
    copyView.unmount()
  })
})
