// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createRef, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MINIMAL_SIDEBAR_SPLIT_DEFAULT_RATIO,
  MinimalSidebarSplitPane
} from './MinimalSidebarSplitPane'

class FakeResizeObserver implements ResizeObserver {
  static instances: FakeResizeObserver[] = []
  callback: ResizeObserverCallback
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback
    FakeResizeObserver.instances.push(this)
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

function stubSyncRaf(): void {
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    cb(16)
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
}

function mockHeight(element: Element, height: number): void {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 280, height))
}

function ControlledSplit({
  initialRatio = MINIMAL_SIDEBAR_SPLIT_DEFAULT_RATIO,
  initialLowerOpen = true,
  onCommit,
  onDragStateChange
}: {
  initialRatio?: number
  initialLowerOpen?: boolean
  onCommit?: (next: number) => void
  onDragStateChange?: (dragging: boolean) => void
}) {
  const [ratio, setRatio] = useState(initialRatio)
  const [lowerOpen, setLowerOpen] = useState(initialLowerOpen)
  return (
    <MinimalSidebarSplitPane
      upper={<div>Upper pane</div>}
      lower={<div>Lower pane</div>}
      hasUpper
      hasLower
      lowerOpen={lowerOpen}
      ratio={ratio}
      onRatioChange={(next) => {
        setRatio(next)
        onCommit?.(next)
      }}
      onAutoExpandLower={() => setLowerOpen(true)}
      onDragStateChange={onDragStateChange}
    />
  )
}

afterEach(() => {
  cleanup()
  FakeResizeObserver.instances = []
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('MinimalSidebarSplitPane', () => {
  it('tracks pointer smoothly across collapsed auto-expand and releases on lostpointercapture or buttons=0', () => {
    stubSyncRaf()
    const dragStates: boolean[] = []
    const commits: number[] = []
    const { container } = render(
      <ControlledSplit
        initialLowerOpen={false}
        onCommit={(next) => commits.push(next)}
        onDragStateChange={(d) => dragStates.push(d)}
      />
    )

    const root = container.querySelector<HTMLElement>('.orca-ms-split-pane')!
    const lower = container.querySelector<HTMLElement>('.orca-ms-split-lower')!
    const separator = screen.getByRole('separator')
    mockHeight(root, 400)
    mockHeight(lower, 32)

    // Pull upward from docked collapsed state: <=16px stays collapsed, >16px expands smoothly without jumping to 84px.
    fireEvent.pointerDown(separator, { button: 0, buttons: 1, pointerId: 1, clientY: 368 })
    fireEvent.pointerMove(separator, { pointerId: 1, buttons: 1, clientY: 352 })
    expect(lower.classList.contains('is-collapsed')).toBe(true)

    fireEvent.pointerMove(separator, { pointerId: 1, buttons: 1, clientY: 351 })
    expect(lower.classList.contains('is-collapsed')).toBe(false)
    expect(lower.style.flexBasis).toBe('49px')

    fireEvent.pointerMove(separator, { pointerId: 1, buttons: 1, clientY: 338 })
    expect(lower.style.flexBasis).toBe('62px')

    fireEvent.pointerMove(separator, { pointerId: 1, buttons: 1, clientY: 293 })
    expect(lower.style.flexBasis).toBe('107px')

    fireEvent.pointerUp(separator, { pointerId: 1, buttons: 0 })
    expect(commits.at(-1)).toBe(0.2682)
    expect(dragStates.at(-1)).toBe(false)

    // Buttonless pointermove (outside-window release) stops drag at last held position without drifting.
    mockHeight(lower, 156)
    commits.length = 0
    fireEvent.pointerDown(separator, { button: 0, buttons: 1, pointerId: 2, clientY: 244 })
    fireEvent.pointerMove(separator, { pointerId: 2, buttons: 1, clientY: 224 })
    expect(lower.style.flexBasis).toBe('176px')

    fireEvent.pointerMove(separator, { pointerId: 2, buttons: 0, clientY: 160 })
    expect(lower.style.flexBasis).toBe('176px')
    expect(root.classList.contains('is-dragging')).toBe(false)
    expect(dragStates.at(-1)).toBe(false)
    expect(commits).toEqual([0.4411])

    // lostpointercapture and window blur also settle active drags cleanly.
    fireEvent.pointerDown(separator, { button: 0, buttons: 1, pointerId: 3, clientY: 240 })
    fireEvent.pointerMove(separator, { pointerId: 3, buttons: 1, clientY: 220 })
    fireEvent(separator, new PointerEvent('lostpointercapture', { pointerId: 3 }))
    expect(root.classList.contains('is-dragging')).toBe(false)
    expect(dragStates.at(-1)).toBe(false)

    fireEvent.pointerDown(separator, { button: 0, buttons: 1, pointerId: 4, clientY: 240 })
    fireEvent.pointerMove(separator, { pointerId: 4, buttons: 1, clientY: 230 })
    fireEvent.blur(window)
    expect(root.classList.contains('is-dragging')).toBe(false)
    expect(dragStates.at(-1)).toBe(false)
  })

  it('ignores second pointer and preserves drag under container shrink and keyboard effective ratio', () => {
    stubSyncRaf()
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    const dragStates: boolean[] = []
    const commits: number[] = []
    const { container } = render(
      <ControlledSplit
        initialRatio={0.34}
        initialLowerOpen
        onCommit={(next) => commits.push(next)}
        onDragStateChange={(d) => dragStates.push(d)}
      />
    )

    const root = container.querySelector<HTMLElement>('.orca-ms-split-pane')!
    const lower = container.querySelector<HTMLElement>('.orca-ms-split-lower')!
    const separator = screen.getByRole('separator')
    mockHeight(root, 400)
    mockHeight(lower, 136)
    act(() => FakeResizeObserver.instances[0]!.emit(root, 400))

    // Second pointerdown during an active drag is ignored; first pointer keeps ownership and commits.
    fireEvent.pointerDown(separator, { button: 0, buttons: 1, pointerId: 1, clientY: 264 })
    fireEvent.pointerMove(separator, { pointerId: 1, buttons: 1, clientY: 241 })
    fireEvent.pointerDown(separator, { button: 0, buttons: 1, pointerId: 2, clientY: 241 })
    expect(dragStates).toEqual([true])

    fireEvent.pointerMove(separator, { pointerId: 1, buttons: 1, clientY: 199 })
    fireEvent.pointerUp(separator, { pointerId: 2, buttons: 1 })
    expect(root.classList.contains('is-dragging')).toBe(true)

    fireEvent.pointerUp(separator, { pointerId: 1, buttons: 0 })
    expect(commits.at(-1)).toBe(0.5038)
    expect(dragStates).toEqual([true, false])

    // Mid-drag container shrink from 400px to 260px re-clamps live lower pane and commits against live 259px net height.
    mockHeight(lower, 201)
    fireEvent.pointerDown(separator, { button: 0, buttons: 1, pointerId: 3, clientY: 200 })
    fireEvent.pointerMove(separator, { pointerId: 3, buttons: 1, clientY: 20 })
    expect(lower.style.flexBasis).toBe('303px')

    mockHeight(root, 260)
    act(() => FakeResizeObserver.instances[0]!.emit(root, 260))
    expect(lower.style.flexBasis).toBe('163px')

    fireEvent.pointerMove(separator, { pointerId: 3, buttons: 1, clientY: 15 })
    fireEvent.pointerUp(separator, { pointerId: 3, buttons: 0 })
    expect(commits.at(-1)).toBe(0.6293)

    // Keyboard step on a 200px container starts from effective ratio (~42%) so first ArrowUp moves immediately.
    commits.length = 0
    mockHeight(root, 200)
    act(() => FakeResizeObserver.instances[0]!.emit(root, 200))
    fireEvent.doubleClick(separator)
    expect(separator.getAttribute('aria-valuemin')).toBe('42')
    expect(separator.getAttribute('aria-valuemax')).toBe('52')
    expect(separator.getAttribute('aria-valuenow')).toBe('42')

    fireEvent.keyDown(separator, { key: 'ArrowUp' })
    expect(commits.at(-1)).toBe(0.4721)
    expect(lower.style.flexBasis).toBe('94px')
    expect(separator.getAttribute('aria-valuenow')).toBe('47')

    // Shrinking below 180px net height degrades to compact single-scroll and recovers when enlarged.
    mockHeight(root, 160)
    act(() => FakeResizeObserver.instances[0]!.emit(root, 160))
    expect(screen.queryByRole('separator')).toBeNull()

    mockHeight(root, 320)
    act(() => FakeResizeObserver.instances[0]!.emit(root, 320))
    expect(screen.getByRole('separator')).toBeTruthy()
  })

  it('keeps outer orca-ms-scroll contract, double-click default reset, and omits separator when one side is empty', () => {
    const onRatioChange = vi.fn()
    const onAutoExpandLower = vi.fn()
    const dropZoneRef = createRef<HTMLDivElement>()
    const callbackCleanup = vi.fn()

    const { container, rerender, unmount } = render(
      <MinimalSidebarSplitPane
        upper={<div>Upper</div>}
        lower={<div>Lower</div>}
        hasUpper
        hasLower
        lowerOpen
        ratio={0.66}
        onRatioChange={onRatioChange}
        dropZoneRef={dropZoneRef}
        dropTone="allowed"
      />
    )

    const scrollRoot = container.querySelector<HTMLElement>('.orca-ms-scroll')
    expect(scrollRoot).toBe(dropZoneRef.current)
    expect(scrollRoot?.getAttribute('data-drop-tone')).toBe('allowed')

    // Omitting onRatioReset still resets to DEFAULT_RATIO via onRatioChange on double-click.
    fireEvent.doubleClick(screen.getByRole('separator'))
    expect(onRatioChange).toHaveBeenCalledWith(MINIMAL_SIDEBAR_SPLIT_DEFAULT_RATIO)

    // Docked collapsed state keeps aria-valuemin <= aria-valuenow and lets ArrowUp expand.
    rerender(
      <MinimalSidebarSplitPane
        upper={<div>Upper</div>}
        lower={<div>Lower</div>}
        hasUpper
        hasLower
        lowerOpen={false}
        ratio={0.66}
        onRatioChange={onRatioChange}
        onAutoExpandLower={onAutoExpandLower}
        dropZoneRef={() => callbackCleanup}
      />
    )
    const dockedSep = screen.getByRole('separator')
    expect(dockedSep.getAttribute('aria-valuemin')).toBe('0')
    expect(dockedSep.getAttribute('aria-valuenow')).toBe('0')
    fireEvent.keyDown(dockedSep, { key: 'ArrowUp' })
    expect(onAutoExpandLower).toHaveBeenCalledTimes(1)

    // Single-side modes omit separator and preserve remaining pane.
    rerender(
      <MinimalSidebarSplitPane
        upper={<div>Only upper</div>}
        lower={null}
        hasUpper
        hasLower={false}
        lowerOpen={false}
        ratio={0.34}
        onRatioChange={onRatioChange}
        dropZoneRef={() => callbackCleanup}
      />
    )
    expect(screen.queryByRole('separator')).toBeNull()
    expect(screen.getByText('Only upper')).toBeTruthy()

    unmount()
    expect(callbackCleanup).toHaveBeenCalled()
  })

  it('cancels drag on pointercancel without committing ratio and restores aria-valuenow', () => {
    stubSyncRaf()
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    const dragStates: boolean[] = []
    const commits: number[] = []
    const { container } = render(
      <ControlledSplit
        initialRatio={0.34}
        initialLowerOpen
        onCommit={(next) => commits.push(next)}
        onDragStateChange={(d) => dragStates.push(d)}
      />
    )

    const root = container.querySelector<HTMLElement>('.orca-ms-split-pane')!
    const lower = container.querySelector<HTMLElement>('.orca-ms-split-lower')!
    const separator = screen.getByRole('separator')
    mockHeight(root, 200)
    mockHeight(lower, 84)
    act(() => FakeResizeObserver.instances[0]!.emit(root, 200))

    expect(lower.style.flexBasis).toBe('84px')
    expect(separator.getAttribute('aria-valuemin')).toBe('42')
    expect(separator.getAttribute('aria-valuenow')).toBe('42')
    expect(separator.getAttribute('aria-valuemax')).toBe('52')

    fireEvent.pointerDown(separator, { button: 0, buttons: 1, pointerId: 1, clientY: 116 })
    fireEvent.pointerMove(separator, { pointerId: 1, buttons: 1, clientY: 96 })
    expect(lower.style.flexBasis).toBe('103px')
    expect(separator.getAttribute('aria-valuenow')).toBe('52')

    fireEvent.pointerCancel(separator, { pointerId: 1 })
    expect(commits).toEqual([])
    expect(dragStates).toEqual([true, false])
    expect(root.classList.contains('is-dragging')).toBe(false)
    expect(lower.style.flexBasis).toBe('84px')
    expect(separator.getAttribute('aria-valuenow')).toBe('42')
  })

  it('keeps live aria-valuenow within min-max during collapsed auto-expand and commits on pointerup', () => {
    stubSyncRaf()
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    const dragStates: boolean[] = []
    const commits: number[] = []
    const { container } = render(
      <ControlledSplit
        initialRatio={0.34}
        initialLowerOpen={false}
        onCommit={(next) => commits.push(next)}
        onDragStateChange={(d) => dragStates.push(d)}
      />
    )

    const root = container.querySelector<HTMLElement>('.orca-ms-split-pane')!
    const lower = container.querySelector<HTMLElement>('.orca-ms-split-lower')!
    const separator = screen.getByRole('separator')
    mockHeight(root, 200)
    mockHeight(lower, 32)
    act(() => FakeResizeObserver.instances[0]!.emit(root, 200))

    expect(separator.getAttribute('aria-valuemin')).toBe('0')
    expect(separator.getAttribute('aria-valuenow')).toBe('0')
    expect(separator.getAttribute('aria-valuemax')).toBe('52')

    fireEvent.pointerDown(separator, { button: 0, buttons: 1, pointerId: 1, clientY: 168 })
    fireEvent.pointerMove(separator, { pointerId: 1, buttons: 1, clientY: 151 })
    expect(lower.classList.contains('is-collapsed')).toBe(false)
    expect(lower.style.flexBasis).toBe('49px')
    expect(separator.getAttribute('aria-valuemin')).toBe('42')
    expect(separator.getAttribute('aria-valuemax')).toBe('52')
    expect(separator.getAttribute('aria-valuenow')).toBe('42')

    fireEvent.pointerUp(separator, { pointerId: 1, buttons: 0 })
    expect(commits).toEqual([0.4221])
    expect(lower.style.flexBasis).toBe('84px')
    expect(separator.getAttribute('aria-valuenow')).toBe('42')
    expect(dragStates).toEqual([true, false])
  })
})
