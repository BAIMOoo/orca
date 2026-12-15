// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GlobalCanvasBoard } from '../GlobalCanvasBoard'
import { computeWheelViewportUpdate, type WheelGestureEvent } from '../canvas-wheel-gesture'
import { computeFocusCardViewport, resolveVisibleStageInsets } from '../global-canvas-viewport-math'
import { makeBoardProps, makeQuickPeekState, makeSessionCard } from './canvas-test-data'

const THEME_CSS = readFileSync(resolve(import.meta.dirname, '../global-canvas-theme.css'), 'utf8')

function cssBlock(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(css)
  return match?.[1] ?? ''
}

function makeRect(left: number, top: number, width: number, height: number): DOMRect {
  return new DOMRect(left, top, width, height)
}

function parseWorldTransform(el: HTMLElement): { panX: number; panY: number; zoom: number } {
  const match = /translate3d\((-?[\d.]+)px,\s*(-?[\d.]+)px,\s*0\)\s*scale\(([\d.]+)\)/.exec(
    el.style.transform
  )
  return {
    panX: Number(match?.[1] ?? Number.NaN),
    panY: Number(match?.[2] ?? Number.NaN),
    zoom: Number(match?.[3] ?? Number.NaN)
  }
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('GlobalCanvasViewportInteraction regressions', () => {
  it('accumulates subpixel trackpad vertical and shift-horizontal pan without rounding loss (B1)', () => {
    const rect = makeRect(0, 0, 800, 600)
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

    let vp = { panX: 0, panY: 0, zoom: 1 }
    for (let step = 0; step < 60; step += 1) {
      vp = computeWheelViewportUpdate(makeWheel({ deltaY: 0.4 }), rect, vp)
    }
    expect(vp.panX).toBe(0)
    expect(vp.panY).toBeCloseTo(-24, 5)
    expect(vp.zoom).toBe(1)

    let shiftVp = { panX: 0, panY: 0, zoom: 1 }
    for (let step = 0; step < 40; step += 1) {
      shiftVp = computeWheelViewportUpdate(
        makeWheel({ deltaY: 0.4, shiftKey: true }),
        rect,
        shiftVp
      )
    }
    expect(shiftVp.panX).toBeCloseTo(-16, 5)
    expect(shiftVp.panY).toBe(0)
    expect(shiftVp.zoom).toBe(1)

    vi.useFakeTimers()
    const props = makeBoardProps({ viewport: { panX: 0, panY: 0, zoom: 1 } })
    const { container } = render(<GlobalCanvasBoard {...props} />)
    const stage = container.querySelector<HTMLElement>('[data-canvas-stage]')!
    for (let step = 0; step < 60; step += 1) {
      fireEvent.wheel(stage, { deltaX: 0, deltaY: 0.4, clientX: 200, clientY: 200 })
    }
    act(() => {
      vi.advanceTimersByTime(200)
    })
    const committed = vi.mocked(props.onCommitViewport).mock.calls.at(-1)?.[0]
    expect(committed?.panX).toBe(0)
    expect(committed?.panY).toBeCloseTo(-24, 5)
    expect(committed?.zoom).toBe(1)
  })

  it('pins card left edge inside safe margin on narrow 440px and 280px stages during Focus Jump (B5)', () => {
    const base = { panX: 0, panY: 0, zoom: 1 }
    const cardPos = { x: 344, y: 180 }
    const cardSize = { width: 256, height: 92 }

    // 440px stage with 320px Quick Peek drawer (visibleWidth = 108px): left edge pinned >= 12px.
    const vp440 = computeFocusCardViewport(
      cardPos,
      cardSize,
      base,
      440,
      500,
      resolveVisibleStageInsets(440, true)
    )
    const left440 = cardPos.x * vp440.zoom + vp440.panX
    expect(vp440.zoom).toBeGreaterThanOrEqual(0.6)
    expect(left440).toBeGreaterThanOrEqual(12)

    // 280px stage with Quick Peek drawer (visibleWidth = 12px): left edge still pinned >= 12px.
    const vp280 = computeFocusCardViewport(
      cardPos,
      cardSize,
      base,
      280,
      500,
      resolveVisibleStageInsets(280, true)
    )
    const left280 = cardPos.x * vp280.zoom + vp280.panX
    expect(vp280.zoom).toBeGreaterThanOrEqual(0.6)
    expect(left280).toBeGreaterThanOrEqual(12)

    // 540px stage with Quick Peek drawer (visibleWidth = 208px): scales down cleanly to fit fully.
    const vp540 = computeFocusCardViewport(
      cardPos,
      cardSize,
      base,
      540,
      500,
      resolveVisibleStageInsets(540, true)
    )
    const left540 = cardPos.x * vp540.zoom + vp540.panX
    const right540 = left540 + cardSize.width * vp540.zoom
    expect(vp540.zoom).toBeGreaterThanOrEqual(0.6)
    expect(left540).toBeGreaterThanOrEqual(11)
    expect(right540).toBeLessThanOrEqual(208)
  })

  it('rejects tray chip drops onto open Quick Peek drawer or Host Detail popover while allowing open stage drops (B7)', () => {
    const tucked = makeSessionCard({
      rowKey: 'card-tray-overlay',
      title: 'Overlay blocked chip',
      visualState: 'done_unread',
      tuckedInTray: true
    })
    const props = makeBoardProps({
      trayCards: [tucked],
      quickPeek: makeQuickPeekState({ rowKey: 'card-need' }),
      viewport: { panX: 0, panY: 0, zoom: 1 }
    })
    const { container } = render(<GlobalCanvasBoard {...props} />)

    const stage = container.querySelector<HTMLElement>('[data-canvas-stage]')!
    const tray = container.querySelector<HTMLElement>('[data-canvas-tray]')!
    const chip = tray.querySelector<HTMLElement>('[data-tray-card="card-tray-overlay"]')!
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(makeRect(0, 84, 600, 460))
    vi.spyOn(tray, 'getBoundingClientRect').mockReturnValue(makeRect(12, 480, 576, 54))

    // Dropping over Quick Peek area (x=475, y=230) must NOT restore card even without explicit drawer rect mock.
    fireEvent.pointerDown(chip, { button: 0, pointerId: 1, clientX: 120, clientY: 500 })
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 475, clientY: 230 })
    expect(props.onRestoreFromTray).toHaveBeenCalledTimes(0)

    // Open Host Detail popover and mock its rect; dropping on it must also be rejected.
    fireEvent.click(container.querySelector('[data-host-detail-btn="local"]')!)
    const popover = container.querySelector<HTMLElement>('[data-host-detail-popover="local"]')!
    vi.spyOn(popover, 'getBoundingClientRect').mockReturnValue(makeRect(12, 96, 312, 240))
    fireEvent.pointerDown(chip, { button: 0, pointerId: 2, clientX: 120, clientY: 500 })
    fireEvent.pointerUp(window, { pointerId: 2, clientX: 120, clientY: 200 })
    expect(props.onRestoreFromTray).toHaveBeenCalledTimes(0)

    // Dropping on open uncovered canvas stage below popover and left of Quick Peek succeeds.
    fireEvent.pointerDown(chip, { button: 0, pointerId: 3, clientX: 120, clientY: 500 })
    fireEvent.pointerUp(window, { pointerId: 3, clientX: 150, clientY: 380 })
    expect(props.onRestoreFromTray).toHaveBeenCalledTimes(1)
    expect(props.onRestoreFromTray).toHaveBeenCalledWith('card-tray-overlay', { x: 150, y: 296 })
  })

  it('restores tray chip on blank stage under touch implicit pointer capture while still rejecting tray and overlay drops (B7)', () => {
    const tucked = makeSessionCard({
      rowKey: 'card-tray-touch',
      title: 'Touch dragged chip',
      visualState: 'done_unread',
      tuckedInTray: true
    })
    const props = makeBoardProps({
      trayCards: [tucked],
      quickPeek: makeQuickPeekState({ rowKey: 'card-need' }),
      viewport: { panX: 0, panY: 0, zoom: 1 }
    })
    const { container } = render(<GlobalCanvasBoard {...props} />)

    const stage = container.querySelector<HTMLElement>('[data-canvas-stage]')!
    const tray = container.querySelector<HTMLElement>('[data-canvas-tray]')!
    const chip = tray.querySelector<HTMLElement>('[data-tray-card="card-tray-touch"]')!
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(makeRect(0, 84, 600, 460))
    vi.spyOn(tray, 'getBoundingClientRect').mockReturnValue(makeRect(12, 480, 576, 54))

    fireEvent.click(container.querySelector('[data-host-detail-btn="local"]')!)
    const popover = container.querySelector<HTMLElement>('[data-host-detail-popover="local"]')!
    vi.spyOn(popover, 'getBoundingClientRect').mockReturnValue(makeRect(12, 96, 312, 240))

    // Touch implicit pointer capture delivers pointerup back to the original tray chip.
    // Releasing inside tray, Quick Peek, or Host Detail popover must still reject restore.
    fireEvent.pointerDown(chip, {
      button: 0,
      pointerId: 10,
      pointerType: 'touch',
      clientX: 120,
      clientY: 500
    })
    fireEvent.pointerUp(chip, { pointerId: 10, pointerType: 'touch', clientX: 260, clientY: 500 })
    expect(props.onRestoreFromTray).toHaveBeenCalledTimes(0)

    fireEvent.pointerDown(chip, {
      button: 0,
      pointerId: 11,
      pointerType: 'touch',
      clientX: 120,
      clientY: 500
    })
    fireEvent.pointerUp(chip, { pointerId: 11, pointerType: 'touch', clientX: 475, clientY: 230 })
    expect(props.onRestoreFromTray).toHaveBeenCalledTimes(0)

    fireEvent.pointerDown(chip, {
      button: 0,
      pointerId: 12,
      pointerType: 'touch',
      clientX: 120,
      clientY: 500
    })
    fireEvent.pointerUp(chip, { pointerId: 12, pointerType: 'touch', clientX: 120, clientY: 200 })
    expect(props.onRestoreFromTray).toHaveBeenCalledTimes(0)

    // Releasing on uncovered blank stage (180, 380) with target still on the tray chip restores once.
    fireEvent.pointerDown(chip, {
      button: 0,
      pointerId: 13,
      pointerType: 'touch',
      clientX: 120,
      clientY: 500
    })
    fireEvent.pointerUp(chip, { pointerId: 13, pointerType: 'touch', clientX: 180, clientY: 380 })
    expect(props.onRestoreFromTray).toHaveBeenCalledTimes(1)
    expect(props.onRestoreFromTray).toHaveBeenCalledWith('card-tray-touch', { x: 180, y: 296 })
  })

  it('cancels smooth Focus Jump rAF mid-flight on wheel or pointer drag from the live interpolated frame without teleporting (B16)', () => {
    expect(cssBlock(THEME_CSS, '.orca-gc-world.is-viewport-animating')).toBe('')

    vi.useFakeTimers()
    const baseProps = makeBoardProps({
      cardPositions: {
        'card-need': { x: 40, y: 180 },
        'card-work': { x: 40, y: 340 },
        'card-fail': { x: 1400, y: 180 },
        'card-settled': { x: 344, y: 340 }
      },
      viewport: { panX: 0, panY: 0, zoom: 1 }
    })
    const { container, rerender } = render(<GlobalCanvasBoard {...baseProps} />)
    const stage = container.querySelector<HTMLElement>('[data-canvas-stage]')!
    const world = container.querySelector<HTMLElement>('[data-canvas-world]')!
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(makeRect(0, 0, 800, 600))

    // Start Focus Jump to distant card (target panX = 400 - (1400 + 128) = -1128).
    rerender(
      <GlobalCanvasBoard
        {...baseProps}
        focusJumpRequest={{ rowKey: 'card-fail', seq: 21 }}
        viewport={{ panX: 0, panY: 0, zoom: 1 }}
      />
    )
    expect(world.classList.contains('is-viewport-animating')).toBe(true)
    expect(baseProps.onCommitViewport).toHaveBeenCalledTimes(0)

    // Advance partway (~64ms of 220ms): world should be midway, not at 0 and not at -1128.
    act(() => {
      vi.advanceTimersByTime(64)
    })
    const midWheelFrame = parseWorldTransform(world)
    expect(midWheelFrame.panX).toBeLessThan(-100)
    expect(midWheelFrame.panX).toBeGreaterThan(-1000)

    // Vertical wheel scroll mid-transition must keep exact mid-flight panX and pan only vertically.
    fireEvent.wheel(stage, { deltaX: 0, deltaY: 60, clientX: 200, clientY: 200 })
    expect(world.classList.contains('is-viewport-animating')).toBe(false)
    const afterWheelFrame = parseWorldTransform(world)
    expect(afterWheelFrame.panX).toBeCloseTo(midWheelFrame.panX, 4)
    expect(afterWheelFrame.panY).toBeCloseTo(midWheelFrame.panY - 60, 4)

    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(baseProps.onCommitViewport).toHaveBeenCalledTimes(1)
    const wheelCommitted = vi.mocked(baseProps.onCommitViewport).mock.calls[0]?.[0]
    expect(wheelCommitted?.panX).toBeCloseTo(midWheelFrame.panX, 4)
    expect(wheelCommitted?.panY).toBeCloseTo(midWheelFrame.panY - 60, 4)

    // Now test mid-transition pointer pan drag continuation from live interpolated frame.
    rerender(
      <GlobalCanvasBoard
        {...baseProps}
        focusJumpRequest={{ rowKey: 'card-fail', seq: 22 }}
        viewport={{ panX: 0, panY: 0, zoom: 1 }}
      />
    )
    act(() => {
      vi.advanceTimersByTime(64)
    })
    const midDragFrame = parseWorldTransform(world)
    expect(midDragFrame.panX).toBeLessThan(-100)
    expect(midDragFrame.panX).toBeGreaterThan(-1000)

    fireEvent.pointerDown(stage, { button: 0, pointerId: 1, clientX: 200, clientY: 200 })
    expect(world.classList.contains('is-viewport-animating')).toBe(false)
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 230, clientY: 240 })
    expect(baseProps.onCommitViewport).toHaveBeenCalledTimes(1)
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 230, clientY: 240 })
    expect(baseProps.onCommitViewport).toHaveBeenCalledTimes(2)
    const dragCommitted = vi.mocked(baseProps.onCommitViewport).mock.calls[1]?.[0]
    expect(dragCommitted?.panX).toBe(Math.round(midDragFrame.panX + 30))
    expect(dragCommitted?.panY).toBe(Math.round(midDragFrame.panY + 40))
  })
})
