// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { GlobalCanvasBoard } from '../GlobalCanvasBoard'
import { GlobalCanvasTitlebarToggle } from '../GlobalCanvasTitlebarToggle'
import { computeWheelViewportUpdate, type WheelGestureEvent } from '../canvas-wheel-gesture'
import {
  makeBoardProps,
  makeNoteRecord,
  makeQuickPeekState,
  makeSessionCard
} from './canvas-test-data'

const THEME_CSS = readFileSync(resolve(import.meta.dirname, '../global-canvas-theme.css'), 'utf8')

function cssBlock(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(css)
  return match?.[1] ?? ''
}

function makeRect(left: number, top: number, width: number, height: number): DOMRect {
  return new DOMRect(left, top, width, height)
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('GlobalCanvasBoard', () => {
  it('enters Overview LOD when viewport zoom drops below 0.58 (gc-1b-overview-lod)', () => {
    const props = makeBoardProps({ viewport: { panX: 0, panY: 0, zoom: 1 } })
    const { container, rerender } = render(<GlobalCanvasBoard {...props} />)

    const board = container.querySelector('[data-global-canvas-board]')
    const world = container.querySelector('[data-canvas-world]')
    expect(board?.getAttribute('data-overview-lod')).toBe('false')
    expect(world?.classList.contains('is-overview')).toBe(false)
    expect(container.querySelector('[data-overview-badge]')).toBeNull()

    rerender(<GlobalCanvasBoard {...props} viewport={{ panX: 0, panY: 0, zoom: 0.5 }} />)

    expect(board?.getAttribute('data-overview-lod')).toBe('true')
    expect(world?.classList.contains('is-overview')).toBe(true)
    expect(container.querySelector('[data-overview-badge]')?.textContent).toBe('Overview')
    expect(screen.getByText('Need approval on release plan')).toBeTruthy()
  })

  it('commits card position zero times during pointermove and exactly once on pointerup (gc-1b-drag-no-churn)', () => {
    const props = makeBoardProps()
    const { container } = render(<GlobalCanvasBoard {...props} />)

    const card = container.querySelector<HTMLElement>('[data-session-card="card-need"]')!
    fireEvent.pointerDown(card, { button: 0, clientX: 100, clientY: 100 })

    for (let step = 1; step <= 5; step += 1) {
      fireEvent.pointerMove(window, { clientX: 100 + step * 20, clientY: 100 + step * 10 })
    }

    expect(props.onCommitCardPosition).toHaveBeenCalledTimes(0)
    expect(card.style.transform).toContain('translate3d(140px, 230px, 0)')

    fireEvent.pointerUp(window, { clientX: 200, clientY: 150 })

    expect(props.onCommitCardPosition).toHaveBeenCalledTimes(1)
    expect(props.onCommitCardPosition).toHaveBeenCalledWith('card-need', { x: 140, y: 230 })
  })

  it('rolls back card drag cleanly on pointercancel without committing', () => {
    const props = makeBoardProps()
    const { container } = render(<GlobalCanvasBoard {...props} />)

    const card = container.querySelector<HTMLElement>('[data-session-card="card-need"]')!
    fireEvent.pointerDown(card, { button: 0, clientX: 100, clientY: 100 })
    fireEvent.pointerMove(window, { clientX: 180, clientY: 160 })
    expect(card.style.transform).toContain('translate3d(120px, 240px, 0)')

    fireEvent.pointerCancel(window)

    expect(props.onCommitCardPosition).toHaveBeenCalledTimes(0)
    expect(card.style.transform).toContain('translate3d(40px, 180px, 0)')
  })

  it('moves the entire host column visually in host mode and commits once on pointerup', () => {
    const props = makeBoardProps({ groupingMode: 'host' })
    const { container } = render(<GlobalCanvasBoard {...props} />)

    const hub = container.querySelector<HTMLElement>('[data-host-hub="local"]')!
    const localCard = container.querySelector<HTMLElement>('[data-session-card="card-need"]')!
    const remoteCard = container.querySelector<HTMLElement>('[data-session-card="card-fail"]')!

    fireEvent.pointerDown(hub, { button: 0, clientX: 50, clientY: 50 })
    fireEvent.pointerMove(window, { clientX: 110, clientY: 80 })

    expect(props.onCommitHostColumnMove).toHaveBeenCalledTimes(0)
    expect(hub.style.transform).toContain('translate3d(100px, 54px, 0)')
    expect(localCard.style.transform).toContain('translate3d(100px, 210px, 0)')
    expect(remoteCard.style.transform).toContain('translate3d(344px, 180px, 0)')

    fireEvent.pointerUp(window, { clientX: 110, clientY: 80 })

    expect(props.onCommitHostColumnMove).toHaveBeenCalledTimes(1)
    expect(props.onCommitHostColumnMove).toHaveBeenCalledWith(
      'local',
      { x: 100, y: 54 },
      { x: 60, y: 30 }
    )
  })

  it('consumes Esc in strict layer order: focused input -> detail popover -> Quick Peek -> close canvas (gc-1b-esc-layering)', () => {
    const quickPeek = makeQuickPeekState({ rowKey: 'card-need' })
    const props = makeBoardProps({ quickPeek })
    const { container, rerender } = render(<GlobalCanvasBoard {...props} />)

    // 1. Focused note textarea exits edit first without closing Quick Peek or Canvas.
    const textarea = container.querySelector<HTMLTextAreaElement>('[data-note-textarea="note-1"]')!
    textarea.focus()
    expect(document.activeElement).toBe(textarea)

    fireEvent.keyDown(textarea, { key: 'Escape' })
    expect(document.activeElement).not.toBe(textarea)
    expect(props.onCloseQuickPeek).toHaveBeenCalledTimes(0)
    expect(props.onCloseCanvas).toHaveBeenCalledTimes(0)

    // 2. Open Host Detail popover -> Esc closes popover before Quick Peek or Canvas.
    fireEvent.click(container.querySelector('[data-host-detail-btn="local"]')!)
    expect(container.querySelector('[data-host-detail-popover="local"]')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(container.querySelector('[data-host-detail-popover="local"]')).toBeNull()
    expect(props.onCloseQuickPeek).toHaveBeenCalledTimes(0)
    expect(props.onCloseCanvas).toHaveBeenCalledTimes(0)

    // 3. With Quick Peek open and no popover/input focus -> Esc closes Quick Peek only.
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(props.onCloseQuickPeek).toHaveBeenCalledTimes(1)
    expect(props.onCloseCanvas).toHaveBeenCalledTimes(0)

    // 4. With Quick Peek closed -> Esc closes Canvas.
    rerender(<GlobalCanvasBoard {...props} quickPeek={null} />)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(props.onCloseCanvas).toHaveBeenCalledTimes(1)
  })

  it('switches grouping view, project frames, scope filters, arrange, and undo arrange', () => {
    const props = makeBoardProps({ canUndoArrange: true })
    const { container, rerender } = render(<GlobalCanvasBoard {...props} />)

    expect(container.querySelectorAll('[data-project-frame]')).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: 'By project / Bot' }))
    expect(props.onChangeGroupingMode).toHaveBeenCalledWith('project')

    rerender(<GlobalCanvasBoard {...props} groupingMode="project" canUndoArrange />)
    expect(container.querySelectorAll('[data-project-frame]')).toHaveLength(2)

    fireEvent.click(screen.getByRole('button', { name: 'Last 7 days' }))
    expect(props.onChangeScopeFilter).toHaveBeenCalledWith('7d')

    fireEvent.click(screen.getByRole('button', { name: 'Include settled' }))
    expect(props.onChangeScopeFilter).toHaveBeenCalledWith('with_settled')

    fireEvent.click(container.querySelector('[data-arrange-btn]')!)
    expect(props.onArrange).toHaveBeenCalledTimes(1)

    const undoBtn = container.querySelector<HTMLButtonElement>('[data-undo-arrange-btn]')!
    expect(undoBtn.disabled).toBe(false)
    expect(undoBtn.classList.contains('is-undo-ready')).toBe(true)
    fireEvent.click(undoBtn)
    expect(props.onUndoArrange).toHaveBeenCalledTimes(1)
  })

  it('cycles Next needing attention across needs_you and failed cards without settling', () => {
    const props = makeBoardProps()
    const { container } = render(<GlobalCanvasBoard {...props} />)

    const nextBtn = container.querySelector<HTMLButtonElement>('[data-next-attention-btn]')!
    expect(container.querySelector('[data-attention-count]')?.textContent).toBe('2')

    fireEvent.click(nextBtn)
    expect(props.onOpenQuickPeek).toHaveBeenLastCalledWith('card-need')
    expect(
      container.querySelector('[data-session-card="card-need"]')?.getAttribute('data-focus-ping')
    ).toBe('true')

    fireEvent.click(nextBtn)
    expect(props.onOpenQuickPeek).toHaveBeenLastCalledWith('card-fail')
    expect(
      container.querySelector('[data-session-card="card-fail"]')?.getAttribute('data-focus-ping')
    ).toBe('true')
    expect(props.onSettleCard).not.toHaveBeenCalled()
  })

  it('renders same-host solid edges, cross-host dashed edges, and highlights connected edges on hover', () => {
    const props = makeBoardProps()
    const { container } = render(<GlobalCanvasBoard {...props} />)

    const sameEdge = container.querySelector('[data-lineage-edge="edge-same"]')!
    const crossEdge = container.querySelector('[data-lineage-edge="edge-cross"]')!

    expect(sameEdge.getAttribute('data-edge-kind')).toBe('same-host')
    expect(sameEdge.querySelector('path')?.getAttribute('stroke-dasharray')).toBeNull()
    expect(crossEdge.getAttribute('data-edge-kind')).toBe('cross-host')
    expect(crossEdge.querySelector('path')?.getAttribute('stroke-dasharray')).toBe('6 5')
    expect(crossEdge.querySelector('circle')).toBeTruthy()

    const workCard = container.querySelector('[data-session-card="card-work"]')!
    fireEvent.mouseEnter(workCard)
    expect(sameEdge.getAttribute('data-edge-highlighted')).toBe('true')
    expect(crossEdge.getAttribute('data-edge-highlighted')).toBe('true')
  })

  it('handles external Focus Jump with viewport pan, radar ping, and zero settle/navigation side effects', () => {
    vi.useFakeTimers()
    const props = makeBoardProps({
      focusJumpRequest: { rowKey: 'card-fail', seq: 9 }
    })
    const { container } = render(<GlobalCanvasBoard {...props} />)

    act(() => {
      vi.advanceTimersByTime(250)
    })

    expect(props.onConsumeFocusJump).toHaveBeenCalledWith(9)
    expect(props.onCommitViewport).toHaveBeenCalledTimes(1)
    expect(
      container.querySelector('[data-session-card="card-fail"]')?.getAttribute('data-focus-ping')
    ).toBe('true')
    expect(props.onSettleCard).not.toHaveBeenCalled()
    expect(props.onOpenFullConversation).not.toHaveBeenCalled()
  })

  it('renders Quick Peek with read-only brief, plain-text messages, and exactly two footer buttons', () => {
    const quickPeek = makeQuickPeekState({
      rowKey: 'card-fail',
      contextUsagePercent: 82,
      messages: [
        { id: 'm1', role: 'user', text: 'First message' },
        { id: 'm2', role: 'assistant', text: 'Second message' },
        { id: 'm3', role: 'user', text: 'Third message' },
        { id: 'm4', role: 'assistant', text: '<script>alert(1)</script> latest' }
      ]
    })
    const props = makeBoardProps({ quickPeek })
    const { container } = render(<GlobalCanvasBoard {...props} />)

    const drawer = container.querySelector<HTMLElement>('[data-quick-peek-drawer="card-fail"]')!
    expect(drawer.querySelector('[data-peek-session-brief]')?.textContent).toContain(
      'Cached Chat Margins brief'
    )
    expect(drawer.querySelector('[data-peek-ctx-badge]')?.textContent).toBe('Ctx 82%')
    // Only latest 3 messages shown and HTML tags remain escaped plain text.
    const messageEls = drawer.querySelectorAll('[data-peek-message]')
    expect(messageEls).toHaveLength(3)
    expect(drawer.querySelector('script')).toBeNull()
    expect(messageEls[2]?.textContent).toContain('<script>alert(1)</script> latest')

    // Footer contains strictly two buttons: Mark as settled + Open full conversation.
    const footer = drawer.querySelector<HTMLElement>('[data-peek-footer]')!
    const footerButtons = within(footer).getAllByRole('button')
    expect(footerButtons).toHaveLength(2)

    fireEvent.click(drawer.querySelector('[data-peek-settle-btn]')!)
    expect(props.onSettleCard).toHaveBeenCalledWith('card-fail')

    fireEvent.click(drawer.querySelector('[data-peek-open-chat-btn]')!)
    expect(props.onOpenFullConversation).toHaveBeenCalledWith('card-fail')
  })

  it('renders collapsible Canvas Tray with hover preview and one-click restore', () => {
    const tucked = makeSessionCard({
      rowKey: 'card-tray-1',
      title: 'Tucked background build',
      visualState: 'done_unread',
      tuckedInTray: true
    })
    const props = makeBoardProps({ trayCards: [tucked] })
    const { container } = render(<GlobalCanvasBoard {...props} />)

    const tray = container.querySelector<HTMLElement>('[data-canvas-tray]')!
    const chip = tray.querySelector<HTMLElement>('[data-tray-card="card-tray-1"]')!

    fireEvent.mouseEnter(chip)
    expect(tray.querySelector('[data-tray-preview="card-tray-1"]')).toBeTruthy()
    fireEvent.mouseLeave(chip)
    expect(tray.querySelector('[data-tray-preview="card-tray-1"]')).toBeNull()

    fireEvent.click(tray.querySelector('[data-tray-restore="card-tray-1"]')!)
    expect(props.onRestoreFromTray).toHaveBeenCalledWith('card-tray-1')

    fireEvent.click(tray.querySelector('[data-tray-toggle]')!)
    expect(tray.querySelector('[data-tray-list]')).toBeNull()
  })

  it('pans canvas on blank drag and zooms within [0.3, 1.8] via wheel and toolbar', () => {
    vi.useFakeTimers()
    const props = makeBoardProps({ viewport: { panX: 10, panY: 20, zoom: 1 } })
    const { container } = render(<GlobalCanvasBoard {...props} />)

    const stage = container.querySelector<HTMLElement>('[data-canvas-stage]')!
    fireEvent.pointerDown(stage, { button: 0, clientX: 200, clientY: 200 })
    fireEvent.pointerMove(window, { clientX: 250, clientY: 230 })
    expect(props.onCommitViewport).toHaveBeenCalledTimes(0)
    fireEvent.pointerUp(window, { clientX: 250, clientY: 230 })
    expect(props.onCommitViewport).toHaveBeenCalledWith({ panX: 60, panY: 50, zoom: 1 })

    fireEvent.wheel(stage, { deltaY: 120, clientX: 100, clientY: 100 })
    act(() => {
      vi.advanceTimersByTime(200)
    })
    const committed = vi.mocked(props.onCommitViewport).mock.calls.at(-1)?.[0]
    expect(committed?.zoom).toBeLessThan(1)
    expect(committed?.zoom).toBeGreaterThanOrEqual(0.3)

    fireEvent.click(container.querySelector('[data-zoom-reset-btn]')!)
    act(() => vi.advanceTimersByTime(240))
    expect(vi.mocked(props.onCommitViewport).mock.calls.at(-1)?.[0]?.zoom).toBe(1)
  })

  it('renders GlobalCanvasTitlebarToggle with active pressed state and toggle callback', () => {
    const onToggle = vi.fn()
    render(
      <TooltipProvider>
        <GlobalCanvasTitlebarToggle active onToggle={onToggle} />
      </TooltipProvider>
    )
    const button = screen.getByRole('button', { name: 'Return to conversation' })
    expect(button.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(button)
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  it('creates new note via toolbar button and drags note with single pointerup commit', () => {
    const props = makeBoardProps({ notes: [makeNoteRecord({ id: 'n1', x: 300, y: 260 })] })
    const { container } = render(<GlobalCanvasBoard {...props} />)
    fireEvent.click(container.querySelector('[data-add-note-btn]')!)
    expect(props.onCreateNote).toHaveBeenCalledTimes(1)

    const noteEl = container.querySelector<HTMLElement>('[data-canvas-note="n1"]')!
    fireEvent.pointerDown(noteEl, { button: 0, clientX: 50, clientY: 50 })
    fireEvent.pointerMove(window, { clientX: 90, clientY: 110 })
    expect(props.onCommitNotePosition).toHaveBeenCalledTimes(0)
    fireEvent.pointerUp(window, { clientX: 90, clientY: 110 })
    expect(props.onCommitNotePosition).toHaveBeenCalledTimes(1)
    expect(props.onCommitNotePosition).toHaveBeenCalledWith('n1', { x: 340, y: 320 })
  })

  it('renders Quick Peek loading skeleton, error fallback summary, and empty states cleanly', () => {
    const props = makeBoardProps({
      quickPeek: makeQuickPeekState({
        rowKey: 'card-need',
        loading: true,
        sessionBrief: null,
        messages: []
      })
    })
    const { container, rerender } = render(<GlobalCanvasBoard {...props} />)
    expect(container.querySelector('[data-peek-loading]')).toBeTruthy()
    expect(container.querySelector<HTMLButtonElement>('[data-peek-settle-btn]')?.disabled).toBe(
      true
    )

    rerender(
      <GlobalCanvasBoard
        {...props}
        quickPeek={makeQuickPeekState({
          rowKey: 'card-fail',
          loading: false,
          error: 'Could not read history',
          sessionBrief: null,
          messages: [],
          fallbackSummary: 'Fallback summary from status feed.'
        })}
      />
    )
    expect(container.querySelector('[data-peek-error]')?.textContent).toContain(
      'Fallback summary from status feed.'
    )

    rerender(
      <GlobalCanvasBoard
        {...props}
        quickPeek={makeQuickPeekState({
          rowKey: 'card-fail',
          loading: false,
          error: null,
          sessionBrief: null,
          messages: [],
          fallbackSummary: null
        })}
      />
    )
    expect(container.querySelector('[data-peek-empty]')).toBeTruthy()
  })

  it('pans vertically on trackpad two-finger scroll and zooms only on pinch or mouse wheel notches (B1)', () => {
    const rect = makeRect(0, 0, 800, 600)
    const base = { panX: 0, panY: 0, zoom: 1 }
    const makeWheel = (init: Partial<WheelGestureEvent>): WheelGestureEvent => ({
      deltaX: 0,
      deltaY: 0,
      deltaMode: 0,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      clientX: 200,
      clientY: 200,
      ...init
    })

    expect(computeWheelViewportUpdate(makeWheel({ deltaX: 0, deltaY: 60 }), rect, base)).toEqual({
      panX: 0,
      panY: -60,
      zoom: 1
    })

    expect(computeWheelViewportUpdate(makeWheel({ deltaX: 1, deltaY: 60 }), rect, base)).toEqual({
      panX: -1,
      panY: -60,
      zoom: 1
    })

    const discreteMouse = computeWheelViewportUpdate(
      makeWheel({ deltaX: 0, deltaY: 120 }),
      rect,
      base
    )
    expect(discreteMouse.zoom).toBeLessThan(1)

    const discrete100Mouse = computeWheelViewportUpdate(
      makeWheel({ deltaX: 0, deltaY: -100 }),
      rect,
      base
    )
    expect(discrete100Mouse.zoom).toBeGreaterThan(1)

    const lineModeMouse = computeWheelViewportUpdate(
      makeWheel({ deltaX: 0, deltaY: 3, deltaMode: 1 }),
      rect,
      base
    )
    expect(lineModeMouse.zoom).toBeLessThan(1)

    const pinchZoom = computeWheelViewportUpdate(
      makeWheel({ deltaX: 0, deltaY: -60, ctrlKey: true }),
      rect,
      base
    )
    expect(pinchZoom.zoom).toBeGreaterThan(1)

    const metaZoom = computeWheelViewportUpdate(
      makeWheel({ deltaX: 0, deltaY: 60, metaKey: true }),
      rect,
      base
    )
    expect(metaZoom.zoom).toBeLessThan(1)

    // Verify end-to-end inside GlobalCanvasBoard that trackpad vertical scroll pans without zooming.
    vi.useFakeTimers()
    const props = makeBoardProps({ viewport: { panX: 10, panY: 20, zoom: 1 } })
    const { container } = render(<GlobalCanvasBoard {...props} />)
    const stage = container.querySelector<HTMLElement>('[data-canvas-stage]')!
    fireEvent.wheel(stage, { deltaX: 0, deltaY: 60, clientX: 200, clientY: 200 })
    act(() => {
      vi.advanceTimersByTime(200)
    })
    expect(props.onCommitViewport).toHaveBeenCalledWith({ panX: 10, panY: -40, zoom: 1 })
  })

  it('preserves active pointer ownership across multi-touch and commits final pointerup coordinates (B2)', () => {
    const props = makeBoardProps()
    const { container } = render(<GlobalCanvasBoard {...props} />)

    const stage = container.querySelector<HTMLElement>('[data-canvas-stage]')!
    const card = container.querySelector<HTMLElement>('[data-session-card="card-need"]')!

    fireEvent.pointerDown(card, { button: 0, pointerId: 1, clientX: 100, clientY: 200 })
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 160, clientY: 240 })
    expect(card.style.transform).toContain('translate3d(100px, 220px, 0)')

    // Second pointer on blank stage must not hijack card drag ownership.
    fireEvent.pointerDown(stage, { button: 0, pointerId: 2, clientX: 300, clientY: 300 })
    fireEvent.pointerMove(window, { pointerId: 2, clientX: 160, clientY: 240 })
    fireEvent.pointerUp(window, { pointerId: 2, clientX: 160, clientY: 240 })
    expect(props.onCommitViewport).toHaveBeenCalledTimes(0)
    expect(card.style.transform).toContain('translate3d(100px, 220px, 0)')

    // Final release coordinates after last move must not be dropped.
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 185, clientY: 250 })
    expect(props.onCommitCardPosition).toHaveBeenCalledTimes(1)
    expect(props.onCommitCardPosition).toHaveBeenCalledWith('card-need', { x: 125, y: 230 })
  })

  it('flushes pending debounced wheel viewport commits on pointerdown and unmount (B3)', () => {
    vi.useFakeTimers()
    const props = makeBoardProps({ viewport: { panX: 0, panY: 0, zoom: 1 } })
    const { container, unmount } = render(<GlobalCanvasBoard {...props} />)
    const stage = container.querySelector<HTMLElement>('[data-canvas-stage]')!

    fireEvent.wheel(stage, { deltaY: 120, clientX: 100, clientY: 100 })
    expect(props.onCommitViewport).toHaveBeenCalledTimes(0)

    act(() => {
      vi.advanceTimersByTime(50)
    })
    fireEvent.pointerDown(stage, { button: 0, pointerId: 1, clientX: 100, clientY: 100 })
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 100, clientY: 100 })

    expect(props.onCommitViewport).toHaveBeenCalledTimes(1)
    expect(vi.mocked(props.onCommitViewport).mock.calls[0]?.[0]?.zoom).toBeLessThan(1)

    act(() => {
      vi.advanceTimersByTime(200)
    })
    expect(props.onCommitViewport).toHaveBeenCalledTimes(1)

    // Pending wheel commit must also flush on unmount before debounce fires.
    fireEvent.wheel(stage, { deltaY: 120, clientX: 100, clientY: 100 })
    act(() => {
      vi.advanceTimersByTime(40)
    })
    unmount()
    expect(props.onCommitViewport).toHaveBeenCalledTimes(2)
  })

  it('anchors same-host, cross-host, and host connector edges to real rendered node heights across LOD modes (B4)', () => {
    const observers: {
      observer: ResizeObserver
      callback: ResizeObserverCallback
      targets: Set<Element>
    }[] = []
    class MockResizeObserver implements ResizeObserver {
      private record: {
        observer: ResizeObserver
        callback: ResizeObserverCallback
        targets: Set<Element>
      }
      constructor(callback: ResizeObserverCallback) {
        this.record = { observer: this, callback, targets: new Set() }
        observers.push(this.record)
      }
      observe(target: Element): void {
        this.record.targets.add(target)
      }
      unobserve(target: Element): void {
        this.record.targets.delete(target)
      }
      disconnect(): void {
        this.record.targets.clear()
      }
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver)

    const props = makeBoardProps({
      cardPositions: {
        'card-need': { x: 100, y: 200 },
        'card-work': { x: 100, y: 360 },
        'card-fail': { x: 420, y: 200 },
        'card-settled': { x: 420, y: 360 }
      },
      hostPositions: {
        local: { x: 100, y: 24 },
        'runtime:mac-mini': { x: 420, y: 24 }
      }
    })
    const { container, rerender } = render(<GlobalCanvasBoard {...props} />)

    const emitSizes = (
      sizesBySelector: Record<string, { width: number; height: number }>
    ): void => {
      const active = observers.at(-1)!
      const entries: ResizeObserverEntry[] = []
      for (const [selector, size] of Object.entries(sizesBySelector)) {
        const el = container.querySelector<HTMLElement>(selector)!
        const boxSize: ResizeObserverSize = { inlineSize: size.width, blockSize: size.height }
        entries.push({
          target: el,
          borderBoxSize: [boxSize],
          contentBoxSize: [boxSize],
          devicePixelContentBoxSize: [boxSize],
          contentRect: makeRect(0, 0, size.width, size.height)
        })
      }
      act(() => {
        active.callback(entries, active.observer)
      })
    }

    emitSizes({
      '[data-session-card="card-need"]': { width: 256, height: 92 },
      '[data-session-card="card-work"]': { width: 256, height: 110 },
      '[data-session-card="card-fail"]': { width: 256, height: 92 },
      '[data-host-hub="local"]': { width: 256, height: 98 }
    })

    const samePath = container
      .querySelector('[data-lineage-edge="edge-same"] path')
      ?.getAttribute('d')
    expect(samePath).toBe('M 122 292 C 122 326, 122 326, 122 360')

    const crossPath = container
      .querySelector('[data-lineage-edge="edge-cross"] path')
      ?.getAttribute('d')
    expect(crossPath).toContain('M 356 415 ')
    expect(crossPath).toContain(' 420 246')

    const hostPaths = [...container.querySelectorAll('.orca-gc-edge-host')].map((p) =>
      p.getAttribute('d')
    )
    expect(hostPaths[0]).toContain('M 228 122 ')

    // Switch to Overview LOD and emit shorter card/hub heights; edges must re-anchor immediately.
    rerender(<GlobalCanvasBoard {...props} viewport={{ panX: 0, panY: 0, zoom: 0.5 }} />)
    emitSizes({
      '[data-session-card="card-need"]': { width: 256, height: 64 },
      '[data-host-hub="local"]': { width: 256, height: 80 }
    })

    const overviewSamePath = container
      .querySelector('[data-lineage-edge="edge-same"] path')
      ?.getAttribute('d')
    expect(overviewSamePath).toBe('M 122 264 C 122 312, 122 312, 122 360')
    expect(container.querySelector('.orca-gc-edge-host')?.getAttribute('d')).toContain('M 228 104 ')
  })

  it('animates Focus Jump smoothly, avoids open Quick Peek drawer, and restarts radar ping on repeated seq within 950ms (B5)', () => {
    vi.useFakeTimers()
    const baseProps = makeBoardProps({
      quickPeek: makeQuickPeekState({ rowKey: 'card-need' }),
      viewport: { panX: 0, panY: 0, zoom: 1 }
    })
    const { container, rerender } = render(<GlobalCanvasBoard {...baseProps} />)

    const stage = container.querySelector<HTMLElement>('[data-canvas-stage]')!
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(makeRect(0, 0, 600, 500))
    const targetCard = container.querySelector<HTMLElement>('[data-session-card="card-fail"]')!
    Object.defineProperty(targetCard, 'offsetWidth', { configurable: true, value: 256 })
    Object.defineProperty(targetCard, 'offsetHeight', { configurable: true, value: 92 })

    rerender(
      <GlobalCanvasBoard
        {...baseProps}
        focusJumpRequest={{ rowKey: 'card-fail', seq: 9 }}
        viewport={{ panX: 0, panY: 0, zoom: 1 }}
      />
    )

    const world = container.querySelector<HTMLElement>('[data-canvas-world]')!
    expect(world.classList.contains('is-viewport-animating')).toBe(true)

    act(() => {
      vi.advanceTimersByTime(250)
    })
    expect(world.classList.contains('is-viewport-animating')).toBe(false)

    const committed = vi.mocked(baseProps.onCommitViewport).mock.calls.at(-1)?.[0]
    expect(committed).toEqual({ panX: -338, panY: 24, zoom: 1 })
    // Rendered card x span [344 - 338 = 6, 262] stays completely left of Quick Peek drawer at x=268.
    const renderedLeft = 344 + committed!.panX
    expect(renderedLeft).toBeGreaterThanOrEqual(0)
    expect(renderedLeft + 256).toBeLessThanOrEqual(268)

    const firstRing = targetCard.querySelector('[data-focus-ping-ring]')!
    expect(firstRing.getAttribute('data-focus-ping-ring')).toBe('focus:9')

    // Repeat Focus Jump to the same card within 950ms must remount the ping ring to restart animation.
    rerender(
      <GlobalCanvasBoard
        {...baseProps}
        focusJumpRequest={{ rowKey: 'card-fail', seq: 10 }}
        viewport={{ panX: 0, panY: 0, zoom: 1 }}
      />
    )
    expect(world.classList.contains('is-viewport-animating')).toBe(true)
    const secondRing = targetCard.querySelector('[data-focus-ping-ring]')!
    expect(secondRing.getAttribute('data-focus-ping-ring')).toBe('focus:10')
    expect(secondRing).not.toBe(firstRing)

    // Manual wheel immediately turns off viewport transition for zero-lag responsiveness.
    fireEvent.wheel(stage, { deltaY: 60, clientX: 100, clientY: 100 })
    expect(world.classList.contains('is-viewport-animating')).toBe(false)
  })

  it('keeps tray hover preview unclipped, validates drop bounds, and cleans up tray window listeners on unmount (B6, B7)', () => {
    const trayBlock = cssBlock(THEME_CSS, '.orca-gc-tray')
    expect(trayBlock).toContain('overflow: visible')
    expect(trayBlock).not.toContain('overflow: hidden')
    expect(cssBlock(THEME_CSS, '.orca-gc-tray-list')).toContain('overflow-x: auto')

    const tucked = makeSessionCard({
      rowKey: 'card-tray-drag',
      title: 'Background worker',
      visualState: 'done_unread',
      tuckedInTray: true
    })
    const props = makeBoardProps({ trayCards: [tucked], viewport: { panX: 0, panY: 0, zoom: 1 } })
    const { container, unmount } = render(<GlobalCanvasBoard {...props} />)

    const stage = container.querySelector<HTMLElement>('[data-canvas-stage]')!
    const tray = container.querySelector<HTMLElement>('[data-canvas-tray]')!
    const chip = tray.querySelector<HTMLElement>('[data-tray-card="card-tray-drag"]')!
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(makeRect(0, 48, 800, 500))
    vi.spyOn(tray, 'getBoundingClientRect').mockReturnValue(makeRect(12, 460, 776, 78))

    // Dropping on the toolbar above the stage must not restore the card.
    fireEvent.pointerDown(chip, { button: 0, pointerId: 1, clientX: 120, clientY: 500 })
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 120, clientY: 20 })
    expect(props.onRestoreFromTray).toHaveBeenCalledTimes(0)

    // Dropping inside the tray itself must not restore the card.
    fireEvent.pointerDown(chip, { button: 0, pointerId: 1, clientX: 120, clientY: 500 })
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 260, clientY: 500 })
    expect(props.onRestoreFromTray).toHaveBeenCalledTimes(0)

    // Dropping on the open canvas stage restores with accurate world coordinates.
    fireEvent.pointerDown(chip, { button: 0, pointerId: 1, clientX: 120, clientY: 500 })
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 300, clientY: 248 })
    expect(props.onRestoreFromTray).toHaveBeenCalledTimes(1)
    expect(props.onRestoreFromTray).toHaveBeenCalledWith('card-tray-drag', { x: 300, y: 200 })

    // Unmounting mid-drag removes window listeners so late pointerup cannot write back.
    fireEvent.pointerDown(chip, { button: 0, pointerId: 1, clientX: 120, clientY: 500 })
    unmount()
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 300, clientY: 248 })
    expect(props.onRestoreFromTray).toHaveBeenCalledTimes(1)
  })

  it('prevents Radix context menu portal pointer events from panning the canvas stage (B9)', async () => {
    const props = makeBoardProps()
    const { container } = render(<GlobalCanvasBoard {...props} />)

    const stage = container.querySelector<HTMLElement>('[data-canvas-stage]')!
    const card = container.querySelector<HTMLElement>('[data-session-card="card-fail"]')!

    fireEvent.contextMenu(card)
    const menuItem = await screen.findByRole('menuitem', { name: 'Tuck to tray' })
    expect(stage.contains(menuItem)).toBe(false)

    fireEvent.pointerDown(menuItem, { button: 0, pointerId: 1, clientX: 100, clientY: 100 })
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 100, clientY: 122 })
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 100, clientY: 122 })

    expect(stage.classList.contains('is-panning')).toBe(false)
    expect(props.onCommitViewport).toHaveBeenCalledTimes(0)
  })
})
