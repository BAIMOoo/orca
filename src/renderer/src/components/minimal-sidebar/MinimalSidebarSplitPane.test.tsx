// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MINIMAL_SIDEBAR_SPLIT_DEFAULT_RATIO,
  MINIMAL_SIDEBAR_SPLIT_MAX_RATIO,
  MINIMAL_SIDEBAR_SPLIT_MIN_RATIO,
  MinimalSidebarSplitPane,
  clampMinimalSidebarSplitRatio,
  computeMinimalSidebarSplitLowerPx
} from './MinimalSidebarSplitPane'

function mockElementHeight(element: Element, height: number): void {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 280, height))
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('MinimalSidebarSplitPane', () => {
  it('drags divider with pointer capture, clamps ratio, and supports keyboard and double-click reset', () => {
    const onRatioChange = vi.fn()
    const onRatioReset = vi.fn()
    const onScroll = vi.fn()
    const onDragStateChange = vi.fn()
    const dropZoneRef = createRef<HTMLDivElement>()

    const rafCallbacks: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafCallbacks.push(cb)
      return rafCallbacks.length
    })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())

    const { container, rerender } = render(
      <MinimalSidebarSplitPane
        upper={<div>Upper bots</div>}
        lower={<div>Lower personal sessions</div>}
        hasUpper
        hasLower
        lowerOpen
        ratio={MINIMAL_SIDEBAR_SPLIT_DEFAULT_RATIO}
        onRatioChange={onRatioChange}
        onRatioReset={onRatioReset}
        onScroll={onScroll}
        onDragStateChange={onDragStateChange}
        footerSlot={<button type="button">Palette hint</button>}
        ariaLabel="Resize active split"
        dropZoneRef={dropZoneRef}
      />
    )

    const root = container.querySelector<HTMLElement>('.orca-ms-split-pane')
    const upper = container.querySelector<HTMLElement>('.orca-ms-split-upper')
    const lower = container.querySelector<HTMLElement>('.orca-ms-split-lower')
    const separator = screen.getByRole('separator', { name: 'Resize active split' })
    expect(root).toBeTruthy()
    expect(dropZoneRef.current).toBe(root)
    expect(separator.getAttribute('aria-orientation')).toBe('horizontal')
    expect(separator.getAttribute('tabindex')).toBe('0')
    expect(screen.getByRole('button', { name: 'Palette hint' })).toBeTruthy()

    mockElementHeight(root!, 400)
    mockElementHeight(lower!, 136)

    const setPointerCapture = vi.fn()
    const releasePointerCapture = vi.fn()
    separator.setPointerCapture = setPointerCapture
    separator.hasPointerCapture = vi.fn(() => true)
    separator.releasePointerCapture = releasePointerCapture

    // Drag upward 64px (136 -> 200px = 0.5) and verify rAF DOM update + single commit on pointerup.
    fireEvent.pointerDown(separator, { button: 0, pointerId: 7, clientY: 260 })
    expect(setPointerCapture).toHaveBeenCalledWith(7)
    expect(onDragStateChange).toHaveBeenCalledWith(true)

    fireEvent.pointerMove(separator, { pointerId: 7, clientY: 196 })
    expect(onRatioChange).not.toHaveBeenCalled()
    expect(rafCallbacks.length).toBe(1)
    rafCallbacks.shift()!(16)
    expect(lower!.style.flexBasis).toBe('200px')

    fireEvent.pointerUp(separator, { pointerId: 7 })
    expect(releasePointerCapture).toHaveBeenCalledWith(7)
    expect(onDragStateChange).toHaveBeenLastCalledWith(false)
    expect(onRatioChange).toHaveBeenCalledTimes(1)
    expect(onRatioChange).toHaveBeenCalledWith(0.5)

    // Extreme downward and upward drags clamp within pixel bounds (84..304) and [0.15, 0.85].
    onRatioChange.mockClear()
    fireEvent.pointerDown(separator, { button: 0, pointerId: 8, clientY: 200 })
    fireEvent.pointerMove(separator, { pointerId: 8, clientY: 700 })
    fireEvent.pointerUp(separator, { pointerId: 8 })
    expect(onRatioChange).toHaveBeenCalledWith(0.21)

    onRatioChange.mockClear()
    fireEvent.pointerDown(separator, { button: 0, pointerId: 9, clientY: 200 })
    fireEvent.pointerMove(separator, { pointerId: 9, clientY: -400 })
    fireEvent.pointerUp(separator, { pointerId: 9 })
    expect(onRatioChange).toHaveBeenCalledWith(0.76)

    // On a tall container (1000px), ratio limits [0.15, 0.85] are binding.
    mockElementHeight(root!, 1000)
    mockElementHeight(lower!, 340)
    onRatioChange.mockClear()
    fireEvent.pointerDown(separator, { button: 0, pointerId: 10, clientY: 600 })
    fireEvent.pointerMove(separator, { pointerId: 10, clientY: 1200 })
    fireEvent.pointerUp(separator, { pointerId: 10 })
    expect(onRatioChange).toHaveBeenCalledWith(MINIMAL_SIDEBAR_SPLIT_MIN_RATIO)

    onRatioChange.mockClear()
    fireEvent.pointerDown(separator, { button: 0, pointerId: 11, clientY: 600 })
    fireEvent.pointerMove(separator, { pointerId: 11, clientY: -600 })
    fireEvent.pointerUp(separator, { pointerId: 11 })
    expect(onRatioChange).toHaveBeenCalledWith(MINIMAL_SIDEBAR_SPLIT_MAX_RATIO)

    // Cancelled drag restores flexBasis without committing.
    onRatioChange.mockClear()
    fireEvent.pointerDown(separator, { button: 0, pointerId: 12, clientY: 600 })
    fireEvent.pointerMove(separator, { pointerId: 12, clientY: 450 })
    fireEvent.pointerCancel(separator, { pointerId: 12 })
    expect(onRatioChange).not.toHaveBeenCalled()
    expect(onDragStateChange).toHaveBeenLastCalledWith(false)

    // Keyboard stepping by 0.05 and clamping at [0.15, 0.85].
    onRatioChange.mockClear()
    fireEvent.keyDown(separator, { key: 'ArrowUp' })
    expect(onRatioChange).toHaveBeenLastCalledWith(0.39)

    fireEvent.keyDown(separator, { key: 'ArrowDown' })
    expect(onRatioChange).toHaveBeenLastCalledWith(0.29)

    rerender(
      <MinimalSidebarSplitPane
        upper={<div>Upper bots</div>}
        lower={<div>Lower personal sessions</div>}
        hasUpper
        hasLower
        lowerOpen
        ratio={0.83}
        onRatioChange={onRatioChange}
        onRatioReset={onRatioReset}
        onScroll={onScroll}
        onDragStateChange={onDragStateChange}
      />
    )
    fireEvent.keyDown(separator, { key: 'ArrowUp' })
    expect(onRatioChange).toHaveBeenLastCalledWith(MINIMAL_SIDEBAR_SPLIT_MAX_RATIO)

    rerender(
      <MinimalSidebarSplitPane
        upper={<div>Upper bots</div>}
        lower={<div>Lower personal sessions</div>}
        hasUpper
        hasLower
        lowerOpen
        ratio={0.17}
        onRatioChange={onRatioChange}
        onRatioReset={onRatioReset}
        onScroll={onScroll}
        onDragStateChange={onDragStateChange}
      />
    )
    fireEvent.keyDown(separator, { key: 'ArrowDown' })
    expect(onRatioChange).toHaveBeenLastCalledWith(MINIMAL_SIDEBAR_SPLIT_MIN_RATIO)

    // Double-click resets split ratio.
    fireEvent.doubleClick(separator)
    expect(onRatioReset).toHaveBeenCalledTimes(1)

    // Both independent scroll panes forward onScroll to hide HoverPeek immediately.
    fireEvent.scroll(upper!)
    fireEvent.scroll(lower!)
    expect(onScroll).toHaveBeenCalledTimes(2)

    expect(clampMinimalSidebarSplitRatio(Number.NaN)).toBe(MINIMAL_SIDEBAR_SPLIT_DEFAULT_RATIO)
    expect(computeMinimalSidebarSplitLowerPx(0.34, 400)).toBe(136)
  })

  it('auto-expands docked lower pane on upward drag over 16px and omits separator when one side is empty', () => {
    const onRatioChange = vi.fn()
    const onAutoExpandLower = vi.fn()

    const { container, rerender } = render(
      <MinimalSidebarSplitPane
        upper={<div>Upper bots</div>}
        lower={<div>Docked lower header</div>}
        hasUpper
        hasLower
        lowerOpen={false}
        ratio={0.34}
        onRatioChange={onRatioChange}
        onAutoExpandLower={onAutoExpandLower}
      />
    )

    const root = container.querySelector<HTMLElement>('.orca-ms-split-pane')
    const lower = container.querySelector<HTMLElement>('.orca-ms-split-lower')
    const separator = screen.getByRole('separator')
    expect(lower?.classList.contains('is-collapsed')).toBe(true)

    mockElementHeight(root!, 400)
    mockElementHeight(lower!, 32)
    // Simulate jsdom/environment without setPointerCapture.
    Object.defineProperty(separator, 'setPointerCapture', {
      value: undefined,
      configurable: true
    })

    // Dragging upward <= 16px does not auto-expand; crossing 16px (24px) triggers onAutoExpandLower once.
    fireEvent.pointerDown(separator, { button: 0, pointerId: 1, clientY: 360 })
    fireEvent.pointerMove(separator, { pointerId: 1, clientY: 344 })
    expect(onAutoExpandLower).not.toHaveBeenCalled()

    fireEvent.pointerMove(separator, { pointerId: 1, clientY: 336 })
    expect(onAutoExpandLower).toHaveBeenCalledTimes(1)

    // Continuing upward drag smoothly follows cursor and commits on pointerup.
    fireEvent.pointerMove(separator, { pointerId: 1, clientY: 192 })
    expect(onAutoExpandLower).toHaveBeenCalledTimes(1)
    fireEvent.pointerUp(separator, { pointerId: 1 })
    expect(onRatioChange).toHaveBeenCalledWith(0.5)

    // Keyboard ArrowUp on docked separator also auto-expands; ArrowDown does not.
    onAutoExpandLower.mockClear()
    fireEvent.keyDown(separator, { key: 'ArrowDown' })
    expect(onAutoExpandLower).not.toHaveBeenCalled()
    fireEvent.keyDown(separator, { key: 'ArrowUp' })
    expect(onAutoExpandLower).toHaveBeenCalledTimes(1)

    // Omitting lower side removes separator and keeps upper filling the pane.
    rerender(
      <MinimalSidebarSplitPane
        upper={<div>Only upper</div>}
        lower={null}
        hasUpper
        hasLower={false}
        lowerOpen={false}
        ratio={0.34}
        onRatioChange={onRatioChange}
        onAutoExpandLower={onAutoExpandLower}
      />
    )
    expect(screen.queryByRole('separator')).toBeNull()
    expect(screen.getByText('Only upper')).toBeTruthy()

    // Omitting upper side also removes separator and renders lower alone.
    rerender(
      <MinimalSidebarSplitPane
        upper={null}
        lower={<div>Only lower</div>}
        hasUpper={false}
        hasLower
        lowerOpen
        ratio={0.34}
        onRatioChange={onRatioChange}
        onAutoExpandLower={onAutoExpandLower}
      />
    )
    expect(screen.queryByRole('separator')).toBeNull()
    expect(screen.getByText('Only lower')).toBeTruthy()
  })

  it('falls back to compact single-scroll below 180px via ResizeObserver and degrades safely when ResizeObserver is absent', () => {
    const observers: FakeResizeObserver[] = []
    class FakeResizeObserver implements ResizeObserver {
      callback: ResizeObserverCallback
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback
        observers.push(this)
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
      emit(target: Element, height: number): void {
        const entry: ResizeObserverEntry = {
          target,
          contentRect: new DOMRect(0, 0, 280, height),
          borderBoxSize: [],
          contentBoxSize: [],
          devicePixelContentBoxSize: []
        }
        this.callback([entry], this)
      }
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)

    const { container, unmount } = render(
      <MinimalSidebarSplitPane
        upper={<div>Upper</div>}
        lower={<div>Lower</div>}
        hasUpper
        hasLower
        lowerOpen
        ratio={0.34}
        onRatioChange={vi.fn()}
      />
    )

    const root = container.querySelector<HTMLElement>('.orca-ms-split-pane')!
    expect(screen.getByRole('separator')).toBeTruthy()

    // Shrinking available height below 180px switches to single-scroll compact mode.
    act(() => {
      observers[0]!.emit(root, 150)
    })
    expect(root.classList.contains('is-compact-scroll')).toBe(true)
    expect(screen.queryByRole('separator')).toBeNull()
    expect(screen.getByText('Upper')).toBeTruthy()
    expect(screen.getByText('Lower')).toBeTruthy()

    // Growing back >= 180px restores split mode.
    act(() => {
      observers[0]!.emit(root, 320)
    })
    expect(root.classList.contains('is-compact-scroll')).toBe(false)
    expect(screen.getByRole('separator')).toBeTruthy()
    unmount()

    // Missing ResizeObserver does not throw.
    vi.stubGlobal('ResizeObserver', undefined)
    render(
      <MinimalSidebarSplitPane
        upper={<div>Safe upper</div>}
        lower={<div>Safe lower</div>}
        hasUpper
        hasLower
        lowerOpen
        ratio={0.34}
        onRatioChange={vi.fn()}
      />
    )
    expect(screen.getByRole('separator')).toBeTruthy()
  })
})
