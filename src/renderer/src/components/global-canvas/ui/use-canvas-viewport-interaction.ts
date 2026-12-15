import type React from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { computeWheelViewportUpdate, isScrollableOverlayTarget } from './canvas-wheel-gesture'
import {
  CANVAS_VIEWPORT_TRANSITION_MS,
  CANVAS_WHEEL_COMMIT_DEBOUNCE_MS,
  CANVAS_ZOOM_STEP
} from './global-canvas-constants'
import type { CanvasActiveDragPreview, CanvasPoint, CanvasViewport } from './global-canvas-ui-types'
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
import { useCanvasPointerDrag } from './use-canvas-pointer-drag'

type TransientViewportState = {
  base: CanvasViewport
  current: CanvasViewport
}

export type UseCanvasViewportInteractionParams = {
  stageRef: React.RefObject<HTMLDivElement | null>
  viewport: CanvasViewport
  onCommitViewport: (viewport: CanvasViewport) => void
  onCommitCardPosition: (rowKey: string, position: CanvasPoint) => void
  onCommitHostColumnMove: (hostId: string, hostPosition: CanvasPoint, delta: CanvasPoint) => void
  onCommitNotePosition: (noteId: string, position: CanvasPoint) => void
}

export type UseCanvasViewportInteractionResult = {
  effectiveViewport: CanvasViewport
  dragPreview: CanvasActiveDragPreview | null
  isPanning: boolean
  isViewportAnimating: boolean
  shouldSuppressClick: () => boolean
  flushPendingWheel: () => CanvasViewport | null
  startPanDrag: (event: React.PointerEvent<HTMLDivElement>) => void
  startItemDrag: (
    kind: 'card' | 'host' | 'note',
    id: string,
    originPos: CanvasPoint,
    event: React.PointerEvent<HTMLDivElement>
  ) => void
  zoomByDirection: (direction: 'in' | 'out') => void
  resetZoom: () => void
  fitBounds: (bounds: CanvasBounds | null, options?: { avoidQuickPeek?: boolean }) => void
  focusRect: (
    position: CanvasPoint,
    size: CanvasNodeSize,
    options?: { avoidQuickPeek?: boolean }
  ) => void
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
  const [isViewportAnimating, setIsViewportAnimating] = useState(false)
  const effectiveViewport =
    transientViewport && transientViewport.base === viewport ? transientViewport.current : viewport

  const latestRef = useRef({ viewport, effectiveViewport, onCommitViewport })
  const wheelCommitTimerRef = useRef<number | null>(null)
  const pendingWheelViewportRef = useRef<CanvasViewport | null>(null)
  const viewportAnimTimerRef = useRef<number | null>(null)

  useEffect(() => {
    latestRef.current = { viewport, effectiveViewport, onCommitViewport }
  }, [viewport, effectiveViewport, onCommitViewport])

  const stopViewportAnimation = useCallback(() => {
    if (viewportAnimTimerRef.current !== null) {
      window.clearTimeout(viewportAnimTimerRef.current)
      viewportAnimTimerRef.current = null
    }
    setIsViewportAnimating(false)
  }, [])

  const startViewportAnimation = useCallback(() => {
    if (viewportAnimTimerRef.current !== null) {
      window.clearTimeout(viewportAnimTimerRef.current)
    }
    setIsViewportAnimating(true)
    viewportAnimTimerRef.current = window.setTimeout(() => {
      viewportAnimTimerRef.current = null
      setIsViewportAnimating(false)
    }, CANVAS_VIEWPORT_TRANSITION_MS)
  }, [])

  const cancelPendingWheelCommit = useCallback(() => {
    if (wheelCommitTimerRef.current !== null) {
      window.clearTimeout(wheelCommitTimerRef.current)
      wheelCommitTimerRef.current = null
    }
    pendingWheelViewportRef.current = null
  }, [])

  const flushPendingWheelCommit = useCallback((): CanvasViewport | null => {
    if (wheelCommitTimerRef.current !== null) {
      window.clearTimeout(wheelCommitTimerRef.current)
      wheelCommitTimerRef.current = null
    }
    const pending = pendingWheelViewportRef.current
    pendingWheelViewportRef.current = null
    if (pending) {
      latestRef.current.onCommitViewport(pending)
    }
    return pending
  }, [])

  const handleTransientPan = useCallback(
    (nextViewport: CanvasViewport) => {
      stopViewportAnimation()
      setTransientViewport({ base: latestRef.current.viewport, current: nextViewport })
    },
    [stopViewportAnimation]
  )

  const handleCancelPan = useCallback((originViewport: CanvasViewport) => {
    if (originViewport === latestRef.current.viewport) {
      setTransientViewport(null)
      return
    }
    setTransientViewport({ base: latestRef.current.viewport, current: originViewport })
  }, [])

  const commitImmediateViewport = useCallback(
    (nextViewport: CanvasViewport, options?: { animate?: boolean }) => {
      cancelPendingWheelCommit()
      if (options?.animate) {
        startViewportAnimation()
      } else {
        stopViewportAnimation()
      }
      setTransientViewport({ base: latestRef.current.viewport, current: nextViewport })
      latestRef.current.onCommitViewport(nextViewport)
    },
    [cancelPendingWheelCommit, startViewportAnimation, stopViewportAnimation]
  )

  const pointerDrag = useCanvasPointerDrag({
    effectiveViewport,
    onTransientPan: handleTransientPan,
    onCancelPan: handleCancelPan,
    onCommitPan: (finalViewport) => commitImmediateViewport(finalViewport),
    onCommitCardPosition,
    onCommitHostColumnMove,
    onCommitNotePosition,
    onFlushPendingWheel: () => {
      stopViewportAnimation()
      return flushPendingWheelCommit()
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
      stopViewportAnimation()
      const current = pendingWheelViewportRef.current ?? latestRef.current.effectiveViewport
      const next = computeWheelViewportUpdate(event, stageEl.getBoundingClientRect(), current)
      pendingWheelViewportRef.current = next
      setTransientViewport({ base: latestRef.current.viewport, current: next })
      if (wheelCommitTimerRef.current !== null) {
        window.clearTimeout(wheelCommitTimerRef.current)
      }
      wheelCommitTimerRef.current = window.setTimeout(() => {
        const committed = pendingWheelViewportRef.current
        wheelCommitTimerRef.current = null
        pendingWheelViewportRef.current = null
        if (committed) {
          latestRef.current.onCommitViewport(committed)
        }
      }, CANVAS_WHEEL_COMMIT_DEBOUNCE_MS)
    }

    stageEl.addEventListener('wheel', handleWheel, { passive: false })
    return () => {
      stageEl.removeEventListener('wheel', handleWheel)
    }
  }, [stageRef, stopViewportAnimation])

  useEffect(
    () => () => {
      if (viewportAnimTimerRef.current !== null) {
        window.clearTimeout(viewportAnimTimerRef.current)
        viewportAnimTimerRef.current = null
      }
      flushPendingWheelCommit()
    },
    [flushPendingWheelCommit]
  )

  const readStageSize = useCallback((): { width: number; height: number } => {
    const rect = stageRef.current?.getBoundingClientRect()
    return {
      width: rect && rect.width > 0 ? rect.width : 960,
      height: rect && rect.height > 0 ? rect.height : 640
    }
  }, [stageRef])

  const resolveStageInsets = useCallback(
    (stageWidth: number, avoidQuickPeek?: boolean) => {
      if (!avoidQuickPeek) {
        return { right: 0 }
      }
      const drawerEl = stageRef.current?.querySelector<HTMLElement>('[data-quick-peek-drawer]')
      return resolveVisibleStageInsets(stageWidth, true, drawerEl?.offsetWidth ?? 0)
    },
    [stageRef]
  )

  const zoomByDirection = useCallback(
    (direction: 'in' | 'out') => {
      const current = pendingWheelViewportRef.current ?? latestRef.current.effectiveViewport
      const { width, height } = readStageSize()
      const targetZoom = clampZoom(
        direction === 'in' ? current.zoom * CANVAS_ZOOM_STEP : current.zoom / CANVAS_ZOOM_STEP
      )
      commitImmediateViewport(zoomAtPoint(current, width / 2, height / 2, targetZoom))
    },
    [commitImmediateViewport, readStageSize]
  )

  const resetZoom = useCallback(() => {
    const current = pendingWheelViewportRef.current ?? latestRef.current.effectiveViewport
    const { width, height } = readStageSize()
    commitImmediateViewport(zoomAtPoint(current, width / 2, height / 2, 1))
  }, [commitImmediateViewport, readStageSize])

  const fitBounds = useCallback(
    (bounds: CanvasBounds | null, options?: { avoidQuickPeek?: boolean }) => {
      const { width, height } = readStageSize()
      const insets = resolveStageInsets(width, options?.avoidQuickPeek)
      commitImmediateViewport(computeFitViewport(bounds, width, height, insets), { animate: true })
    },
    [commitImmediateViewport, readStageSize, resolveStageInsets]
  )

  const focusRect = useCallback(
    (position: CanvasPoint, size: CanvasNodeSize, options?: { avoidQuickPeek?: boolean }) => {
      const { width, height } = readStageSize()
      const insets = resolveStageInsets(width, options?.avoidQuickPeek)
      const current = pendingWheelViewportRef.current ?? latestRef.current.effectiveViewport
      const next = computeFocusCardViewport(position, size, current, width, height, insets)
      commitImmediateViewport(next, { animate: true })
    },
    [commitImmediateViewport, readStageSize, resolveStageInsets]
  )

  const resolveDropWorldPoint = useCallback(
    (clientX: number, clientY: number): CanvasPoint | null => {
      const rect = stageRef.current?.getBoundingClientRect()
      if (!rect || rect.width <= 0 || rect.height <= 0) {
        return null
      }
      if (
        clientX < rect.left ||
        clientX > rect.right ||
        clientY < rect.top ||
        clientY > rect.bottom
      ) {
        return null
      }
      return screenPointToWorldPoint(
        clientX - rect.left,
        clientY - rect.top,
        pendingWheelViewportRef.current ?? latestRef.current.effectiveViewport
      )
    },
    [stageRef]
  )

  return {
    effectiveViewport,
    dragPreview: pointerDrag.dragPreview,
    isPanning: pointerDrag.isPanning,
    isViewportAnimating,
    shouldSuppressClick: pointerDrag.shouldSuppressClick,
    flushPendingWheel: flushPendingWheelCommit,
    startPanDrag: pointerDrag.startPanDrag,
    startItemDrag: pointerDrag.startItemDrag,
    zoomByDirection,
    resetZoom,
    fitBounds,
    focusRect,
    resolveDropWorldPoint
  }
}
