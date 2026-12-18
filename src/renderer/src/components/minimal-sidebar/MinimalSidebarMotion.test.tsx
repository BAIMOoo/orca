// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu'
import { MinimalSidebarCollapse } from './MinimalSidebarCollapse'
import {
  COPY_CONFIRM_HOLD_MS,
  MinimalSidebarContextMenuRoot,
  MinimalSidebarCopyMenuItem
} from './MinimalSidebarCopyMenuItem'
import { MinimalSidebarHeader } from './MinimalSidebarHeader'
import { MinimalSidebarHoverPeekPresence } from './MinimalSidebarHoverPeekPresence'
import { MinimalSidebarRowItem } from './MinimalSidebarRow'
import {
  MinimalSidebarRowArrivalProvider,
  useMinimalSidebarRowArrivals
} from './MinimalSidebarRowArrivalContext'
import { MinimalSidebarViewStage } from './MinimalSidebarViewStage'
import { MinimalSidebarWalnutDeck } from './MinimalSidebarWalnutDeck'
import type {
  MinimalSidebarDevice,
  MinimalSidebarRow,
  MinimalSidebarView
} from './minimal-sidebar-types'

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

function makeRow(id = 'row-peek-1'): MinimalSidebarRow {
  return {
    id,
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

function ArrivalHarness({ row }: { row: MinimalSidebarRow }) {
  const { arrivals, markRowArrival, clearArrivals } = useMinimalSidebarRowArrivals()
  return (
    <MinimalSidebarRowArrivalProvider value={arrivals}>
      <button type="button" onClick={() => markRowArrival(row, 'settle')}>
        Trigger Settle
      </button>
      <button type="button" onClick={() => markRowArrival(row, 'restore')}>
        Trigger Restore
      </button>
      <button type="button" onClick={() => markRowArrival(row, 'pin')}>
        Trigger Pin
      </button>
      <button type="button" onClick={clearArrivals}>
        Start Drag
      </button>
      <MinimalSidebarRowItem
        row={row}
        query=""
        now={2000}
        onSelect={() => {}}
        onHoverStart={() => {}}
        onHoverEnd={() => {}}
      />
    </MinimalSidebarRowArrivalProvider>
  )
}

function makeDevice(urgentCount: number): MinimalSidebarDevice {
  return {
    id: 'local',
    kind: 'local',
    label: 'Local',
    defaultLabel: 'Local',
    fullName: 'Local Machine',
    hasAlias: false,
    online: true,
    counts: {
      needsYou: urgentCount,
      failed: 0,
      working: 0,
      doneUnread: 0,
      urgent: urgentCount
    },
    dotTone: urgentCount > 0 ? 'yellow' : 'online',
    urgentCount,
    countTone: urgentCount > 0 ? 'yellow' : null
  }
}

const NOOP_DEVICE_MENU = {
  hiddenDeviceCount: 0,
  onRenameDevice: () => {},
  onResetDeviceAlias: () => {},
  onToggleDeviceConnection: () => {},
  onHideDevice: () => {},
  onRemoveDevice: () => {},
  onOpenHiddenDevices: () => {},
  onOpenRemoteSettings: () => {}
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

describe('MinimalSidebar Wave 2A motion state machines and invariants', () => {
  it('walnut_fixed_hit_layer_and_interrupt_and_copy_confirm', async () => {
    vi.useFakeTimers()
    let nowMs = 1000
    vi.spyOn(performance, 'now').mockImplementation(() => nowMs)

    // 1. B1: Painted tiles are inert aria-hidden layers separated from the fixed z=20 hit tabs.
    const { container, unmount } = render(<WalnutDeckHarness initial="status" />)
    const deck = container.querySelector<HTMLElement>('.orca-ms-walnut-deck')!
    const paintedTiles = Array.from(deck.querySelectorAll<HTMLElement>('.orca-ms-walnut-tile'))
    const hitTabs = screen.getAllByRole('tab')
    expect(paintedTiles).toHaveLength(3)
    expect(hitTabs).toHaveLength(3)
    for (const tile of paintedTiles) {
      expect(tile.tagName).toBe('DIV')
      expect(tile.getAttribute('aria-hidden')).toBe('true')
    }
    for (const tab of hitTabs) {
      expect(tab.closest('.orca-ms-walnut-hits')).toBeTruthy()
    }
    expect(paintedTiles.map((tile) => tile.getAttribute('data-walnut-expose'))).toEqual([
      'full',
      'right',
      'right'
    ])

    // 2. B2: Rapid click at 200ms (0 -> 2 -> 1) does NOT teleport straight to 21; reverses to 0 then launches 01.
    fireEvent.click(hitTabs[2]!)
    expect(deck.getAttribute('data-walnut-state')).toBe('02')
    expect(deck.getAttribute('data-walnut-phase')).toBe('animating')
    expect(paintedTiles.map((tile) => tile.getAttribute('data-walnut-expose'))).toEqual([
      'full',
      'mid',
      'full'
    ])

    nowMs += 200
    fireEvent.click(hitTabs[1]!)
    // Mid-flight state remains 02 while draining backward (no instant 02 -> 21 teleport).
    expect(deck.getAttribute('data-walnut-state')).toBe('02')
    expect(hitTabs[1]!.getAttribute('aria-selected')).toBe('true')

    act(() => {
      vi.advanceTimersByTime(100)
    })
    // Drain completes into 1-frame cooldown at slot 0, then rAF launches 01 cleanly.
    expect(deck.getAttribute('data-walnut-state')).toBe('init-0')
    expect(deck.getAttribute('data-walnut-phase')).toBe('cooldown')
    act(() => {
      vi.advanceTimersByTime(32)
    })
    expect(deck.getAttribute('data-walnut-state')).toBe('01')
    expect(deck.getAttribute('data-walnut-phase')).toBe('animating')
    expect(paintedTiles.map((tile) => tile.getAttribute('data-walnut-expose'))).toEqual([
      'left',
      'full',
      'right'
    ])

    // Real animationend on drawn slot settles 01 -> steady-01.
    const drawEnd = new Event('animationend', { bubbles: true })
    Object.defineProperty(drawEnd, 'animationName', { value: 'orca-ms-walnut-draw-mid' })
    act(() => {
      paintedTiles[1]!.dispatchEvent(drawEnd)
    })
    expect(deck.getAttribute('data-walnut-state')).toBe('steady-01')
    expect(deck.getAttribute('data-walnut-phase')).toBe('steady')

    // Rapid click at 700ms (after 500ms z-flip cutoff: 1 -> 2 -> 0) accelerates forward to 2, then starts 20.
    nowMs = 5000
    fireEvent.keyDown(hitTabs[1]!, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(hitTabs[2])
    expect(deck.getAttribute('data-walnut-state')).toBe('12')

    nowMs += 700
    fireEvent.keyDown(hitTabs[2]!, { key: 'Home' })
    expect(document.activeElement).toBe(hitTabs[0])
    expect(deck.getAttribute('data-walnut-state')).toBe('12')

    act(() => {
      vi.advanceTimersByTime(150)
    })
    expect(deck.getAttribute('data-walnut-state')).toBe('steady-12')
    act(() => {
      vi.advanceTimersByTime(32)
    })
    expect(deck.getAttribute('data-walnut-state')).toBe('20')
    unmount()

    // 3. B5: Stage delays visibility/interactivity for 690ms, staggers first 6 rows, and cancels immediately on pointerdown/drag.
    const rows = Array.from({ length: 8 }, (_, idx) => (
      <div key={idx} className="orca-ms-row">
        Row {idx}
      </div>
    ))
    const stageView = render(
      <MinimalSidebarViewStage
        activeView="status"
        isScrolled={false}
        isDragging={false}
        query=""
        onQueryChange={() => {}}
        onScrollToTop={() => {}}
      >
        <div>{rows}</div>
      </MinimalSidebarViewStage>
    )
    expect(
      stageView.container.querySelector('.orca-ms-view-stage')?.getAttribute('data-view-motion')
    ).toBe('steady')

    stageView.rerender(
      <MinimalSidebarViewStage
        activeView="bots"
        isScrolled={false}
        isDragging={false}
        query=""
        onQueryChange={() => {}}
        onScrollToTop={() => {}}
      >
        <div>{rows}</div>
      </MinimalSidebarViewStage>
    )
    const stageEl = stageView.container.querySelector<HTMLElement>('.orca-ms-view-stage')!
    expect(stageEl.getAttribute('data-view-motion')).toBe('delay')

    act(() => {
      vi.advanceTimersByTime(690)
    })
    expect(stageEl.getAttribute('data-view-motion')).toBe('cascade')
    const staggerValues = Array.from(stageEl.querySelectorAll('.orca-ms-row')).map((el) =>
      el.getAttribute('data-ms-stagger')
    )
    expect(staggerValues).toEqual(['0', '1', '2', '3', '4', '5', 'rest', 'rest'])

    // PointerDown during cascade cancels immediately and strips all stagger attributes.
    fireEvent.pointerDown(stageView.container.querySelector('.orca-ms-list-host')!)
    expect(stageEl.getAttribute('data-view-motion')).toBe('steady')
    expect(stageEl.querySelector('[data-ms-stagger]')).toBeNull()

    // Switching view while dragging stays steady immediately (Item 103 §3.2 #2).
    stageView.rerender(
      <MinimalSidebarViewStage
        activeView="working"
        isScrolled={false}
        isDragging
        query=""
        onQueryChange={() => {}}
        onScrollToTop={() => {}}
      >
        <div>{rows}</div>
      </MinimalSidebarViewStage>
    )
    expect(
      stageView.container.querySelector('.orca-ms-view-stage')?.getAttribute('data-view-motion')
    ).toBe('steady')
    expect(
      stageView.container.querySelector('.orca-ms-view-stage')?.getAttribute('data-view-dragging')
    ).toBe('true')
    stageView.unmount()

    // 4. B6 #1: Device capsule keeps count slot mounted for 0fr -> 1fr transition without conditional mount jump.
    const inputRef = { current: null }
    const headerView = render(
      <MinimalSidebarHeader
        view="status"
        sessionDoneUnreadCount={0}
        sessionUrgentCount={0}
        botDoneUnreadCount={0}
        botUrgentCount={0}
        devices={[makeDevice(0)]}
        activeDevice="all"
        query=""
        searchInputRef={inputRef}
        onSelectView={() => {}}
        onSelectDevice={() => {}}
        onQueryChange={() => {}}
        onOpenPalette={() => {}}
        onOpenAddProject={() => {}}
        onOpenNewWorkspace={() => {}}
        onOpenNewBot={() => {}}
        deviceMenuHandlers={NOOP_DEVICE_MENU}
      />
    )
    const countSlot = headerView.container.querySelector<HTMLElement>('.orca-ms-dev-cnt-slot')!
    expect(countSlot).toBeTruthy()
    expect(countSlot.getAttribute('data-dev-count-open')).toBe('false')
    expect(
      headerView.container.querySelector('[data-minimal-create-btn]')?.closest('.orca-ms-view-bar')
    ).toBeNull()
    expect(
      headerView.container
        .querySelector('[data-minimal-create-btn]')
        ?.closest('.orca-ms-device-row')
    ).toBeTruthy()

    headerView.rerender(
      <MinimalSidebarHeader
        view="status"
        sessionDoneUnreadCount={0}
        sessionUrgentCount={0}
        botDoneUnreadCount={0}
        botUrgentCount={0}
        devices={[makeDevice(4)]}
        activeDevice="all"
        query=""
        searchInputRef={inputRef}
        onSelectView={() => {}}
        onSelectDevice={() => {}}
        onQueryChange={() => {}}
        onOpenPalette={() => {}}
        onOpenAddProject={() => {}}
        onOpenNewWorkspace={() => {}}
        onOpenNewBot={() => {}}
        deviceMenuHandlers={NOOP_DEVICE_MENU}
      />
    )
    expect(countSlot.getAttribute('data-dev-count-open')).toBe('true')
    expect(countSlot.querySelector('.orca-ms-dev-cnt')?.textContent).toBe('4')
    headerView.unmount()

    // 5. B7: Copy menu item prevents immediate close, displays check icon during 360ms hold, then auto-closes.
    const onCopy = vi.fn()
    const copyView = render(
      <MinimalSidebarContextMenuRoot>
        <ContextMenuTrigger asChild>
          <button type="button">Row Trigger</button>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <MinimalSidebarCopyMenuItem label="Copy session ID" onCopy={onCopy} />
        </ContextMenuContent>
      </MinimalSidebarContextMenuRoot>
    )
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Row Trigger' }))
    const copyItem = screen.getByRole('menuitem', { name: 'Copy session ID' })
    expect(copyItem.querySelector('[data-fm-copied="false"]')).toBeTruthy()
    const clearTimeoutSpy = vi.spyOn(window, 'clearTimeout')

    fireEvent.click(copyItem)
    expect(onCopy).toHaveBeenCalledTimes(1)
    // Menu stays open with confirmed checkmark visible during the 360ms hold.
    const confirmedItem = screen.getByRole('menuitem', { name: 'Copy session ID' })
    expect(confirmedItem.querySelector('[data-fm-copied="true"]')).toBeTruthy()

    act(() => {
      vi.advanceTimersByTime(COPY_CONFIRM_HOLD_MS - 1)
    })
    expect(screen.getByRole('menuitem', { name: 'Copy session ID' })).toBeTruthy()
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(screen.queryByRole('menuitem', { name: 'Copy session ID' })).toBeNull()

    // Escape closes immediately during the 360ms hold and clears the hold timer on unmount.
    clearTimeoutSpy.mockClear()
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Row Trigger' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy session ID' }))
    expect(
      screen
        .getByRole('menuitem', { name: 'Copy session ID' })
        .querySelector('[data-fm-copied="true"]')
    ).toBeTruthy()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByRole('menuitem', { name: 'Copy session ID' })).toBeNull()
    expect(clearTimeoutSpy).toHaveBeenCalled()
    copyView.unmount()
  })

  it('walnut_reduced_motion_and_default_open_no_replay', () => {
    reducedMotion = true
    vi.useFakeTimers()

    // 1. Reduced motion switches walnut deck and view stage synchronously in 0ms with 0 timers.
    const { container, rerender, unmount } = render(<WalnutDeckHarness initial="status" />)
    const deck = container.querySelector<HTMLElement>('.orca-ms-walnut-deck')!
    const tabs = screen.getAllByRole('tab')
    expect(deck.getAttribute('data-walnut-motion')).toBe('reduced')
    fireEvent.click(tabs[2]!)
    expect(deck.getAttribute('data-walnut-state')).toBe('steady-02')
    expect(deck.getAttribute('data-walnut-phase')).toBe('steady')
    fireEvent.click(tabs[1]!)
    expect(deck.getAttribute('data-walnut-state')).toBe('steady-21')
    expect(vi.getTimerCount()).toBe(0)

    // Toggling reduced-motion OFF later does NOT replay the historical 2->1 animation (F4).
    reducedMotion = false
    rerender(<WalnutDeckHarness initial="status" />)
    expect(deck.getAttribute('data-walnut-state')).toBe('steady-21')
    expect(deck.getAttribute('data-walnut-phase')).toBe('steady')
    unmount()

    reducedMotion = true
    const stageView = render(
      <MinimalSidebarViewStage
        activeView="status"
        isScrolled={false}
        query=""
        onQueryChange={() => {}}
        onScrollToTop={() => {}}
      >
        <div className="orca-ms-row">Row A</div>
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
        <div className="orca-ms-row">Row B</div>
      </MinimalSidebarViewStage>
    )
    expect(
      stageView.container.querySelector('.orca-ms-view-stage')?.getAttribute('data-view-motion')
    ).toBe('steady')
    expect(stageView.container.querySelector('[data-ms-stagger]')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
    stageView.unmount()

    // 2. Reduced motion copy menu closes immediately with 0ms hold and schedules no hold timer.
    const onCopy = vi.fn()
    const copyView = render(
      <MinimalSidebarContextMenuRoot>
        <ContextMenuTrigger asChild>
          <button type="button">Reduced Copy Trigger</button>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <MinimalSidebarCopyMenuItem label="Copy path" onCopy={onCopy} />
        </ContextMenuContent>
      </MinimalSidebarContextMenuRoot>
    )
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Reduced Copy Trigger' }))
    const setTimeoutSpy = vi.spyOn(window, 'setTimeout')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy path' }))
    expect(onCopy).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menuitem', { name: 'Copy path' })).toBeNull()
    const holdTimers = setTimeoutSpy.mock.calls.filter(
      ([, delay]) => delay === COPY_CONFIRM_HOLD_MS
    )
    expect(holdTimers).toHaveLength(0)
    copyView.unmount()
    vi.clearAllTimers()

    // 3. B3: Default-open MinimalSidebarCollapse renders statically (no ForkCollapse @starting-style replay), then animates on user toggle.
    reducedMotion = false
    const collapseView = render(
      <MinimalSidebarCollapse open>
        <div>Expanded project rows</div>
      </MinimalSidebarCollapse>
    )
    expect(collapseView.container.querySelector('.orca-ms-collapse-static')).toBeTruthy()
    expect(collapseView.container.querySelector('.orca-fm-collapse')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)

    // User collapses default-open section -> smooth inert collapsing, then unmounts after 280ms exit.
    collapseView.rerender(
      <MinimalSidebarCollapse open={false}>
        <div>Expanded project rows</div>
      </MinimalSidebarCollapse>
    )
    const closingEl = collapseView.container.querySelector<HTMLElement>('.orca-ms-collapse-static')!
    expect(closingEl.classList.contains('is-collapsing')).toBe(true)
    expect(closingEl.inert).toBe(true)
    act(() => {
      vi.advanceTimersByTime(280)
    })
    expect(collapseView.container.querySelector('.orca-ms-collapse-static')).toBeNull()
    expect(collapseView.container.textContent).toBe('')

    // Subsequent user re-expand delegates to ForkCollapse.
    collapseView.rerender(
      <MinimalSidebarCollapse open>
        <div>Expanded project rows</div>
      </MinimalSidebarCollapse>
    )
    expect(collapseView.container.querySelector('.orca-fm-collapse')).toBeTruthy()
    collapseView.unmount()
  })

  it('item104_alignment_and_drag_preserved', () => {
    vi.useFakeTimers()
    const row = makeRow('row-arrival-1')

    // 1. B6 #5: Non-drag pin/settle/restore triggers arrival motion; drag start clears immediately (0ms hot path).
    const arrivalView = render(<ArrivalHarness row={row} />)
    const rowEl = arrivalView.container.querySelector<HTMLElement>('.orca-ms-row')!
    expect(rowEl.getAttribute('data-row-arrival')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Settle' }))
    expect(rowEl.getAttribute('data-row-arrival')).toBe('settle')
    fireEvent.click(screen.getByRole('button', { name: 'Start Drag' }))
    expect(rowEl.getAttribute('data-row-arrival')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Restore' }))
    expect(rowEl.getAttribute('data-row-arrival')).toBe('restore')
    act(() => {
      vi.advanceTimersByTime(480)
    })
    expect(rowEl.getAttribute('data-row-arrival')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
    arrivalView.unmount()

    // 2. HoverPeek soft-exit stays inert until 280ms; immediateDismiss unmounts synchronously with 0 timers.
    const peek = { row: makeRow('row-peek-2'), top: 24, left: 260 }
    const peekView = render(<MinimalSidebarHoverPeekPresence peek={peek} />)
    peekView.rerender(<MinimalSidebarHoverPeekPresence peek={null} immediateDismiss={false} />)
    const exitingPeek = document.querySelector<HTMLElement>('.orca-ms-peek')!
    expect(exitingPeek.inert).toBe(true)
    expect(exitingPeek.getAttribute('aria-hidden')).toBe('true')
    act(() => {
      vi.advanceTimersByTime(280)
    })
    expect(document.querySelector('.orca-ms-peek')).toBeNull()

    peekView.rerender(<MinimalSidebarHoverPeekPresence peek={peek} immediateDismiss={false} />)
    peekView.rerender(<MinimalSidebarHoverPeekPresence peek={null} immediateDismiss />)
    expect(document.querySelector('.orca-ms-peek')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
    peekView.unmount()

    // 3. Static GPU 120 FPS & drag-geometry redlines on walnut & sidebar CSS.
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
    expect(walnutCss).toMatch(/\.orca-ms-walnut-lip\s*\{[^}]*pointer-events:\s*none;/)
    expect(walnutCss).toMatch(/\.orca-ms-walnut-tile\s*\{[^}]*pointer-events:\s*none;/)
    expect(walnutCss).toMatch(/\.orca-ms-walnut-hits\s*\{[^}]*z-index:\s*20;/)

    const mainCss = readFileSync(path.resolve(__dirname, 'minimal-sidebar.css'), 'utf8')
    const splitLowerRule = /\.orca-ms-split-lower\s*\{([^}]*)\}/.exec(mainCss)?.[1] ?? ''
    expect(splitLowerRule).not.toContain('flex-basis')
    expect(splitLowerRule).not.toContain('transition')
    const addBtnRule = /\.orca-ms-add-btn\s*\{([^}]*)\}/.exec(mainCss)?.[1] ?? ''
    expect(addBtnRule).not.toContain('position: absolute')
  })
})
