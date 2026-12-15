import type { CanvasViewport } from './global-canvas-ui-types'

export type ViewportAnimationHandle = {
  getCurrent: () => CanvasViewport
  cancel: () => CanvasViewport
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

function isSameViewport(a: CanvasViewport, b: CanvasViewport): boolean {
  return (
    Math.abs(a.panX - b.panX) < 0.01 &&
    Math.abs(a.panY - b.panY) < 0.01 &&
    Math.abs(a.zoom - b.zoom) < 0.0001
  )
}

export function startViewportTransition(params: {
  from: CanvasViewport
  to: CanvasViewport
  durationMs: number
  onFrame: (viewport: CanvasViewport) => void
  onComplete: (finalViewport: CanvasViewport) => void
}): ViewportAnimationHandle | null {
  const { from, to, durationMs, onFrame, onComplete } = params
  if (prefersReducedMotion() || isSameViewport(from, to) || durationMs <= 0) {
    return null
  }
  const startTime = performance.now()
  let current: CanvasViewport = from
  let cancelled = false
  let rafId = 0

  const step = (): void => {
    if (cancelled) {
      return
    }
    const progress = Math.min(1, Math.max(0, (performance.now() - startTime) / durationMs))
    if (progress >= 1) {
      cancelled = true
      current = to
      onComplete(to)
      return
    }
    const eased = 1 - (1 - progress) ** 3
    current = {
      panX: from.panX + (to.panX - from.panX) * eased,
      panY: from.panY + (to.panY - from.panY) * eased,
      zoom: from.zoom + (to.zoom - from.zoom) * eased
    }
    onFrame(current)
    rafId = window.requestAnimationFrame(step)
  }

  onFrame(from)
  rafId = window.requestAnimationFrame(step)

  return {
    getCurrent: () => current,
    cancel: () => {
      if (!cancelled) {
        cancelled = true
        window.cancelAnimationFrame(rafId)
      }
      return current
    }
  }
}
