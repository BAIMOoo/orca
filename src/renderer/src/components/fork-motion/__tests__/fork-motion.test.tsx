// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import {
  CopyFeedbackIcon,
  FloatingActionCapsule,
  ForkCollapse,
  ForkMotionProvider,
  HoldConfirmButton,
  HoverHighlightMenu,
  OdometerNumber,
  useForkPresence,
  useForkRafTween
} from '../index'

let reducedMotion = false

beforeEach(() => {
  reducedMotion = false
  const matchMedia = window.matchMedia.bind(window)
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
    const result = matchMedia(query)
    if (query === '(prefers-reduced-motion: reduce)') {
      Object.defineProperty(result, 'matches', { get: () => reducedMotion })
    }
    return result
  })
  vi.useFakeTimers({
    toFake: [
      'setTimeout',
      'clearTimeout',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'performance'
    ]
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('fork motion lifecycle', () => {
  it('useForkPresence_exits_cleanly', () => {
    const { result, rerender, unmount } = renderHook(({ open }) => useForkPresence(open), {
      initialProps: { open: true }
    })
    rerender({ open: false })
    expect(result.current.present).toBe(true)
    expect(result.current.state).toBe('exiting')
    act(() => {
      result.current.onAnimationEnd()
    })
    expect(result.current.present).toBe(false)
    expect(vi.getTimerCount()).toBe(0)

    rerender({ open: true })
    rerender({ open: false })
    act(() => {
      vi.advanceTimersByTime(279)
    })
    expect(result.current.present).toBe(true)
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(result.current.present).toBe(false)
    expect(vi.getTimerCount()).toBe(0)

    rerender({ open: true })
    rerender({ open: false })
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('useForkPresence_reopen_cancels_exit', () => {
    const { result, rerender } = renderHook(({ open }) => useForkPresence(open), {
      initialProps: { open: true }
    })
    rerender({ open: false })
    const staleExit = result.current.onAnimationEnd
    act(() => {
      vi.advanceTimersByTime(50)
    })
    rerender({ open: true })
    act(() => {
      staleExit()
      vi.advanceTimersByTime(600)
    })
    expect(result.current.present).toBe(true)
    expect(result.current.state).toBe('open')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('reduced_motion_shortcuts_sync', () => {
    reducedMotion = true
    const { result, rerender } = renderHook(({ open }) => useForkPresence(open), {
      initialProps: { open: true }
    })
    rerender({ open: false })
    expect(result.current.present).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    const collapse = render(<ForkCollapse open>Content</ForkCollapse>)
    collapse.rerender(<ForkCollapse open={false}>Content</ForkCollapse>)
    expect(screen.queryByText('Content')).toBeNull()

    const { result: tween } = renderHook(useForkRafTween)
    const onUpdate = vi.fn()
    const onComplete = vi.fn()
    const raf = vi.spyOn(window, 'requestAnimationFrame')
    tween.current.start({ from: 0, to: 42, onUpdate, onComplete })
    expect(onUpdate.mock.calls).toEqual([[42]])
    expect(onComplete).toHaveBeenCalledTimes(1)
    expect(raf).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cancels interrupted tweens and pending work on unmount', () => {
    const { result, unmount } = renderHook(useForkRafTween)
    const oldUpdate = vi.fn()
    const staleComplete = vi.fn()
    const update = vi.fn()
    const complete = vi.fn()
    result.current.start({ from: 0, to: 100, onUpdate: oldUpdate, onComplete: staleComplete })
    act(() => {
      vi.advanceTimersByTime(64)
    })
    expect(oldUpdate).toHaveBeenCalled()
    result.current.start({
      from: 30,
      to: 2,
      durationMs: 100,
      onUpdate: update,
      onComplete: complete
    })
    act(() => {
      vi.advanceTimersByTime(200)
    })
    expect(staleComplete).not.toHaveBeenCalled()
    expect(update).toHaveBeenLastCalledWith(2)
    expect(complete).toHaveBeenCalledTimes(1)
    result.current.start({ from: 2, to: 3, onUpdate: update, onComplete: complete })
    unmount()
    expect(vi.getTimerCount()).toBe(0)
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(complete).toHaveBeenCalledTimes(1)
  })

  it('holds collapse contents inert through the closing transition', () => {
    const { rerender } = render(<ForkCollapse open>Content</ForkCollapse>)
    rerender(<ForkCollapse open={false}>Content</ForkCollapse>)
    const root = screen.getByText('Content').parentElement!
    expect(root.inert).toBe(true)
    expect(root.getAttribute('aria-hidden')).toBe('true')
    act(() => {
      vi.advanceTimersByTime(280)
    })
    expect(screen.queryByText('Content')).toBeNull()
  })
})

describe('hold confirmation', () => {
  it('hold_confirm_cancels_before_threshold', () => {
    const confirm = vi.fn()
    render(
      <HoldConfirmButton holdDurationMs={800} onConfirm={confirm}>
        Hold
      </HoldConfirmButton>
    )
    const button = screen.getByRole('button', { name: 'Hold' })
    const pointer = { button: 0, pointerId: 1, isPrimary: true }
    for (const release of [
      fireEvent.pointerUp,
      fireEvent.pointerLeave,
      fireEvent.pointerCancel,
      fireEvent.blur
    ]) {
      fireEvent.pointerDown(button, pointer)
      expect(button.getAttribute('data-fm-holding')).toBe('true')
      act(() => {
        vi.advanceTimersByTime(799)
      })
      release(button, pointer)
      expect(button.getAttribute('data-fm-holding')).toBe('false')
      act(() => {
        vi.advanceTimersByTime(1000)
      })
      expect(confirm).not.toHaveBeenCalled()
    }
    fireEvent.pointerDown(button, pointer)
    act(() => {
      vi.advanceTimersByTime(800)
    })
    expect(confirm).toHaveBeenCalledTimes(1)
    fireEvent.pointerDown(button, pointer)
    act(() => {
      vi.advanceTimersByTime(2000)
    })
    expect(confirm).toHaveBeenCalledTimes(1)
    fireEvent.pointerUp(button, pointer)
    fireEvent.pointerDown(button, pointer)
    act(() => {
      vi.advanceTimersByTime(800)
    })
    expect(confirm).toHaveBeenCalledTimes(2)
  })

  it('retains the hold threshold under reduced motion and cancels keyboard presses', () => {
    reducedMotion = true
    const confirm = vi.fn()
    const { unmount } = render(<HoldConfirmButton onConfirm={confirm}>Hold</HoldConfirmButton>)
    const button = screen.getByRole('button', { name: 'Hold' })
    fireEvent.keyDown(button, { key: ' ' })
    act(() => {
      vi.advanceTimersByTime(799)
    })
    fireEvent.keyUp(button, { key: ' ' })
    expect(confirm).not.toHaveBeenCalled()
    fireEvent.keyDown(button, { key: 'Enter' })
    fireEvent.keyDown(button, { key: 'Escape' })
    act(() => {
      vi.advanceTimersByTime(800)
    })
    expect(confirm).not.toHaveBeenCalled()
    fireEvent.keyDown(button, { key: 'Enter' })
    act(() => {
      vi.advanceTimersByTime(800)
    })
    expect(confirm).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(button, { key: 'Enter', repeat: true })
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(confirm).toHaveBeenCalledTimes(1)
    fireEvent.keyUp(button, { key: 'Enter' })
    fireEvent.keyDown(button, { key: ' ' })
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})

function Capsule() {
  const [query, setQuery] = useState('')
  return (
    <FloatingActionCapsule
      query={query}
      onQueryChange={setQuery}
      onScrollToTop={() => {}}
      searchLabel="Search"
      scrollToTopLabel="Top"
    />
  )
}

it('floating_capsule_expand_and_collapse', () => {
  // happy-dom does not lay out elements. Supply the intrinsic widths at the DOM boundary.
  const originalRect = HTMLElement.prototype.getBoundingClientRect
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    if (this.classList.contains('orca-fm-capsule')) {
      return new DOMRect(
        0,
        0,
        this.style.width
          ? Number.parseFloat(this.style.width)
          : this.querySelector('input')
            ? 230
            : 68,
        36
      )
    }
    return originalRect.call(this)
  })
  const { container } = render(<Capsule />)
  const root = container.querySelector<HTMLElement>('.orca-fm-capsule')!
  const search = screen.getByRole('button', { name: 'Search' })
  expect(root.style.width).toBe('')
  fireEvent.click(search)
  const input = screen.getByRole('textbox', { name: 'Search' })
  expect(document.activeElement).toBe(input)
  expect(root.style.width).toBe('68px')
  act(() => {
    vi.advanceTimersByTime(600)
  })
  expect(root.style.width).toBe('')
  fireEvent.change(input, { target: { value: 'foo' } })
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(document.activeElement).toBe(search)
  act(() => {
    vi.advanceTimersByTime(400)
  })
  expect(root.style.width).toBe('')
})

it('preserves odometer integer places as the fraction changes', () => {
  const view = render(<OdometerNumber value={123.4} locale="en-US" prefix="$" />)
  const wheels = view.container.querySelectorAll('.orca-fm-odometer-wheel')
  expect(wheels[0]?.getAttribute('style')).toBe('transform: translateY(-10%);')
  expect(wheels[3]?.getAttribute('style')).toBe('transform: translateY(-40%);')
  view.rerender(<OdometerNumber value={123.45} locale="en-US" prefix="$" />)
  expect(view.container.querySelectorAll('.orca-fm-odometer-wheel')[0]).toBe(wheels[0])
  expect(view.container.querySelectorAll('.orca-fm-odometer-wheel')[3]).toBe(wheels[3])
  view.unmount()

  reducedMotion = true
  const reduced = render(<OdometerNumber value={1234.56} locale="en-US" prefix="$" suffix=" USD" />)
  expect(reduced.container.textContent).toBe('$1,234.56 USD')
  expect(reduced.container.querySelector('.orca-fm-odometer-wheel')).toBeNull()
})

it('supports nested motion providers and independent short menus', () => {
  reducedMotion = true
  const onSelect = vi.fn()
  const { rerender, container } = render(
    <ForkMotionProvider>
      <HoverHighlightMenu items={[{ id: 'a', label: 'First' }]} onSelect={onSelect} />
      <HoverHighlightMenu items={[{ id: 'a', label: 'Second' }]} onSelect={onSelect} />
      <CopyFeedbackIcon copied={false} />
    </ForkMotionProvider>
  )
  const first = screen.getByRole('button', { name: 'First' })
  fireEvent.pointerEnter(first)
  expect(first.querySelector('.bg-accent')).not.toBeNull()
  expect(screen.getByRole('button', { name: 'Second' }).querySelector('.bg-accent')).toBeNull()
  fireEvent.click(first)
  expect(onSelect).toHaveBeenCalledWith('a')
  rerender(
    <ForkMotionProvider>
      <CopyFeedbackIcon copied />
    </ForkMotionProvider>
  )
  expect(container.querySelector('[data-fm-copied="true"]')).not.toBeNull()
})
