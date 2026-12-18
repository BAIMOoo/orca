import type React from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { startViewportTransition, type ViewportAnimationHandle } from './canvas-viewport-animation'
import { computeWheelViewportUpdate, isScrollableOverlayTarget } from './canvas-wheel-gesture'
import {
  CANVAS_VIEWPORT_TRANSITION_MS,
  CANVAS_WHEEL_COMMIT_DEBOUNCE_MS,
  CANVAS_ZOOM_STEP
} from './global-canvas-constants'
import type { CanvasPoint, CanvasViewport } from './global-canvas-ui-types'
import {
  clampZoom,
  computeFitViewport,
  computeFocusCardViewport,
  resolveVisibleStageInsets,
  screenPointToWorldPoint,
  zoomAtPoint,
  type CanvasBounds,
  type CanvasNodeSize
} from './global-canvas-viewport-math'
import { useCanvasPointerDrag, type UseCanvasPointerDragResult } from './use-canvas-pointer-drag'

type TransientViewportState = { base: CanvasViewport; current: CanvasViewport }
type StageOverlayOptions = { avoidQuickPeek?: boolean }

export type UseCanvasViewportInteractionParams = {
  stageRef: React.RefObject<HTMLDivElement | null>
  viewport: CanvasViewport
  onCommitViewport: (viewport: CanvasViewport) => void
  onCommitCardPosition: (rowKey: string, position: CanvasPoint) => void
  onCommitHostColumnMove: (hostId: string, hostPosition: CanvasPoint, delta: CanvasPoint) => void
  onCommitNotePosition: (noteId: string, position: CanvasPoint) => void
}

export type UseCanvasViewportInteractionResult = UseCanvasPointerDragResult & {
  effectiveViewport: CanvasViewport
  isViewportAnimating: boolean
  flushPendingWheel: () => CanvasViewport | null
  zoomByDirection: (direction: 'in' | 'out') => void
  resetZoom: () => void
  fitBounds: (bounds: CanvasBounds | null, options?: StageOverlayOptions) => void
  focusRect: (position: CanvasPoint, size: CanvasNodeSize, options?: StageOverlayOptions) => void
  resolveDropWorldPoint: (clientX: number, clientY: number) => CanvasPoint | null
}

export function useCanvasViewportInteraction({
  stageRef,
  viewport,
  onCommitViewport,
  onCommitCardPosition,
  onCommitHostColumnMove,
  onCommitNotePosition
}: UseCanvasViewportInteractionParams): UseCanvasViewportInteractionResult {
  const [transientViewport, setTransientViewport] = useState<TransientViewportState | null>(null)
  const [animatedViewport, setAnimatedViewport] = useState<CanvasViewport | null>(null)
  const isViewportAnimating = animatedViewport !== null
  const effectiveViewport =
    animatedViewport ??
    (transientViewport && transientViewport.base === viewport
      ? transientViewport.current
      : viewport)

  const latestRef = useRef({ viewport, effectiveViewport, onCommitViewport })
  const wheelCommitTimerRef = useRef<number | null>(null)
  const pendingWheelViewportRef = useRef<CanvasViewport | null>(null)
  const viewportAnimRef = useRef<ViewportAnimationHandle | null>(null)

  useEffect(() => {
    latestRef.current = { viewport, effectiveViewport, onCommitViewport }
  }, [viewport, effectiveViewport, onCommitViewport])

  const stopViewportAnimation = useCallback((preserveFrame = true): CanvasViewport | null => {
    const active = viewportAnimRef.current
    if (!active) {
      return null
    }
    viewportAnimRef.current = null
    const frame = active.cancel()
    setAnimatedViewport(null)
    if (preserveFrame) {
      setTransientViewport({ base: latestRef.current.viewport, current: frame })
    }
    return frame
  }, [])

  const clearPendingWheelCommit = useCallback((commit: boolean): CanvasViewport | null => {
    if (wheelCommitTimerRef.current !== null) {
      window.clearTimeout(wheelCommitTimerRef.current)
      wheelCommitTimerRef.current = null
    }
    const pending = pendingWheelViewportRef.current
    pendingWheelViewportRef.current = null
    if (commit && pending) {
      latestRef.current.onCommitViewport(pending)
    }
    return pending
  }, [])

  const flushPendingWheelCommit = useCallback(
    (): CanvasViewport | null => clearPendingWheelCommit(true),
    [clearPendingWheelCommit]
  )

  const handleTransientPan = useCallback(
    (nextViewport: CanvasViewport) => {
      stopViewportAnimation(false)
      setTransientViewport({ base: latestRef.current.viewport, current: nextViewport })
    },
    [stopViewportAnimation]
  )

  const handleCancelPan = useCallback((originViewport: CanvasViewport) => {
    setTransientViewport(
      originViewport === latestRef.current.viewport
        ? null
        : { base: latestRef.current.viewport, current: originViewport }
    )
  }, [])

  const commitImmediateViewport = useCallback(
    (nextViewport: CanvasViewport) => {
      clearPendingWheelCommit(false)
      stopViewportAnimation(false)
      setTransientViewport({ base: latestRef.current.viewport, current: nextViewport })
      latestRef.current.onCommitViewport(nextViewport)
    },
    [clearPendingWheelCommit, stopViewportAnimation]
  )

  const animateViewportTo = useCallback(
    (nextViewport: CanvasViewport) => {
      const from =
        stopViewportAnimation(false) ??
        pendingWheelViewportRef.current ??
        latestRef.current.effectiveViewport
      clearPendingWheelCommit(false)
      const commitFinal = (finalViewport: CanvasViewport): void => {
        viewportAnimRef.current = null
        setAnimatedViewport(null)
        setTransientViewport({ base: latestRef.current.viewport, current: finalViewport })
        latestRef.current.onCommitViewport(finalViewport)
      }
      const handle = startViewportTransition({
        from,
        to: nextViewport,
        durationMs: CANVAS_VIEWPORT_TRANSITION_MS,
        onFrame: setAnimatedViewport,
        onComplete: commitFinal
      })
      if (!handle) {
        commitFinal(nextViewport)
        return
      }
      viewportAnimRef.current = handle
    },
    [clearPendingWheelCommit, stopViewportAnimation]
  )

  const pointerDrag = useCanvasPointerDrag({
    effectiveViewport,
    onTransientPan: handleTransientPan,
    onCancelPan: handleCancelPan,
    onCommitPan: commitImmediateViewport,
    onCommitCardPosition,
    onCommitHostColumnMove,
    onCommitNotePosition,
    onFlushPendingWheel: () => {
      const interrupted = stopViewportAnimation(true)
      return flushPendingWheelCommit() ?? interrupted
    }
  })

  useEffect(() => {
    const stageEl = stageRef.current
    if (!stageEl) {
      return
    }
    const handleWheel = (event: WheelEvent): void => {
      if (isScrollableOverlayTarget(event.target)) {
        return
      }
      event.preventDefault()
      const current =
        stopViewportAnimation(false) ??
        pendingWheelViewportRef.current ??
        latestRef.current.effectiveViewport
      const next = computeWheelViewportUpdate(event, stageEl.getBoundingClientRect(), current)
      pendingWheelViewportRef.current = next
      setTransientViewport({ base: latestRef.current.viewport, current: next })
      if (wheelCommitTimerRef.current !== null) {
        window.clearTimeout(wheelCommitTimerRef.current)
      }
      wheelCommitTimerRef.current = window.setTimeout(
        flushPendingWheelCommit,
        CANVAS_WHEEL_COMMIT_DEBOUNCE_MS
      )
    }
    stageEl.addEventListener('wheel', handleWheel, { passive: false })
    return () => stageEl.removeEventListener('wheel', handleWheel)
  }, [flushPendingWheelCommit, stageRef, stopViewportAnimation])

  useEffect(
    () => () => {
      viewportAnimRef.current?.cancel()
      viewportAnimRef.current = null
      flushPendingWheelCommit()
    },
    [flushPendingWheelCommit]
  )

  const readCurrentViewport = useCallback(
    (): CanvasViewport =>
      viewportAnimRef.current?.getCurrent() ??
      pendingWheelViewportRef.current ??
      latestRef.current.effectiveViewport,
    []
  )

  const readStageMetrics = useCallback(
    (avoidQuickPeek?: boolean) => {
      const rect = stageRef.current?.getBoundingClientRect()
      const width = rect && rect.width > 0 ? rect.width : 960
      const height = rect && rect.height > 0 ? rect.height : 640
      const drawerEl = avoidQuickPeek
        ? stageRef.current?.querySelector<HTMLElement>('[data-quick-peek-drawer]')
        : null
      const insets = avoidQuickPeek
        ? resolveVisibleStageInsets(width, true, drawerEl?.offsetWidth ?? 0)
        : { right: 0 }
      return { width, height, insets }
    },
    [stageRef]
  )

  const zoomByDirection = useCallback(
    (direction: 'in' | 'out') => {
      const current = viewportAnimRef.current?.target ?? readCurrentViewport()
      const { width, height } = readStageMetrics()
      const targetZoom = clampZoom(
        direction === 'in' ? current.zoom * CANVAS_ZOOM_STEP : current.zoom / CANVAS_ZOOM_STEP
      )
      animateViewportTo(zoomAtPoint(current, width / 2, height / 2, targetZoom))
    },
    [animateViewportTo, readCurrentViewport, readStageMetrics]
  )

  const resetZoom = useCallback(() => {
    const { width, height } = readStageMetrics()
    animateViewportTo(zoomAtPoint(readCurrentViewport(), width / 2, height / 2, 1))
  }, [animateViewportTo, readCurrentViewport, readStageMetrics])

  const fitBounds = useCallback(
    (bounds: CanvasBounds | null, options?: StageOverlayOptions) => {
      const { width, height, insets } = readStageMetrics(options?.avoidQuickPeek)
      animateViewportTo(computeFitViewport(bounds, width, height, insets))
    },
    [animateViewportTo, readStageMetrics]
  )

  const focusRect = useCallback(
    (position: CanvasPoint, size: CanvasNodeSize, options?: StageOverlayOptions) => {
      const { width, height, insets } = readStageMetrics(options?.avoidQuickPeek)
      animateViewportTo(
        computeFocusCardViewport(position, size, readCurrentViewport(), width, height, insets)
      )
    },
    [animateViewportTo, readCurrentViewport, readStageMetrics]
  )

  const resolveDropWorldPoint = useCallback(
    (clientX: number, clientY: number): CanvasPoint | null => {
      const rect = stageRef.current?.getBoundingClientRect()
      if (
        !rect ||
        rect.width <= 0 ||
        rect.height <= 0 ||
        clientX < rect.left ||
        clientX > rect.right ||
        clientY < rect.top ||
        clientY > rect.bottom
      ) {
        return null
      }
      return screenPointToWorldPoint(clientX - rect.left, clientY - rect.top, readCurrentViewport())
    },
    [readCurrentViewport, stageRef]
  )

  return {
    ...pointerDrag,
    effectiveViewport,
    isViewportAnimating,
    flushPendingWheel: flushPendingWheelCommit,
    zoomByDirection,
    resetZoom,
    fitBounds,
    focusRect,
    resolveDropWorldPoint
  }
}
