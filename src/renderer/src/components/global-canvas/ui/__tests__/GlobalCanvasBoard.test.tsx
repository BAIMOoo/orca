// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { GlobalCanvasBoard } from '../GlobalCanvasBoard'
import { GlobalCanvasTitlebarToggle } from '../GlobalCanvasTitlebarToggle'
import {
  makeBoardProps,
  makeNoteRecord,
  makeQuickPeekState,
  makeSessionCard
} from './canvas-test-data'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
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
    const props = makeBoardProps({
      focusJumpRequest: { rowKey: 'card-fail', seq: 9 }
    })
    const { container } = render(<GlobalCanvasBoard {...props} />)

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
})
