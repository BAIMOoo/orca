import type React from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { computeWheelViewportUpdate, isScrollableOverlayTarget } from './canvas-wheel-gesture'
import { CANVAS_WHEEL_COMMIT_DEBOUNCE_MS, CANVAS_ZOOM_STEP } from './global-canvas-constants'
import type { CanvasActiveDragPreview, CanvasPoint, CanvasViewport } from './global-canvas-ui-types'
import {
  clampZoom,
  computeFitViewport,
  computeFocusCardViewport,
  screenPointToWorldPoint,
  zoomAtPoint,
  type CanvasBounds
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
  shouldSuppressClick: () => boolean
  startPanDrag: (event: React.PointerEvent<HTMLDivElement>) => void
  startItemDrag: (
    kind: 'card' | 'host' | 'note',
    id: string,
    originPos: CanvasPoint,
    event: React.PointerEvent<HTMLDivElement>
  ) => void
  zoomByDirection: (direction: 'in' | 'out') => void
  resetZoom: () => void
  fitBounds: (bounds: CanvasBounds | null) => void
  focusRect: (position: CanvasPoint, size: { width: number; height: number }) => void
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
  const effectiveViewport =
    transientViewport && transientViewport.base === viewport ? transientViewport.current : viewport

  const latestRef = useRef({ viewport, effectiveViewport, onCommitViewport })
  const wheelCommitTimerRef = useRef<number | null>(null)
  const pendingWheelViewportRef = useRef<CanvasViewport | null>(null)

  useEffect(() => {
    latestRef.current = { viewport, effectiveViewport, onCommitViewport }
  }, [viewport, effectiveViewport, onCommitViewport])

  const cancelPendingWheelCommit = useCallback(() => {
    if (wheelCommitTimerRef.current !== null) {
      window.clearTimeout(wheelCommitTimerRef.current)
      wheelCommitTimerRef.current = null
    }
    pendingWheelViewportRef.current = null
  }, [])

  const setTransientCurrent = useCallback((nextViewport: CanvasViewport) => {
    setTransientViewport({ base: latestRef.current.viewport, current: nextViewport })
  }, [])

  const clearTransientViewport = useCallback(() => {
    setTransientViewport(null)
  }, [])

  const commitImmediateViewport = useCallback(
    (nextViewport: CanvasViewport) => {
      cancelPendingWheelCommit()
      setTransientViewport({ base: latestRef.current.viewport, current: nextViewport })
      latestRef.current.onCommitViewport(nextViewport)
    },
    [cancelPendingWheelCommit]
  )

  const pointerDrag = useCanvasPointerDrag({
    effectiveViewport,
    onTransientPan: setTransientCurrent,
    onCancelPan: clearTransientViewport,
    onCommitPan: commitImmediateViewport,
    onCommitCardPosition,
    onCommitHostColumnMove,
    onCommitNotePosition,
    onCancelPendingWheel: cancelPendingWheelCommit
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
  }, [stageRef])

  useEffect(
    () => () => {
      if (wheelCommitTimerRef.current !== null) {
        window.clearTimeout(wheelCommitTimerRef.current)
      }
    },
    []
  )

  const zoomByDirection = useCallback(
    (direction: 'in' | 'out') => {
      const current = latestRef.current.effectiveViewport
      const rect = stageRef.current?.getBoundingClientRect()
      const anchorX = rect && rect.width > 0 ? rect.width / 2 : 480
      const anchorY = rect && rect.height > 0 ? rect.height / 2 : 320
      const targetZoom =
        direction === 'in'
          ? clampZoom(current.zoom * CANVAS_ZOOM_STEP)
          : clampZoom(current.zoom / CANVAS_ZOOM_STEP)
      commitImmediateViewport(zoomAtPoint(current, anchorX, anchorY, targetZoom))
    },
    [commitImmediateViewport, stageRef]
  )

  const resetZoom = useCallback(() => {
    const current = latestRef.current.effectiveViewport
    const rect = stageRef.current?.getBoundingClientRect()
    const anchorX = rect && rect.width > 0 ? rect.width / 2 : 480
    const anchorY = rect && rect.height > 0 ? rect.height / 2 : 320
    commitImmediateViewport(zoomAtPoint(current, anchorX, anchorY, 1))
  }, [commitImmediateViewport, stageRef])

  const fitBounds = useCallback(
    (bounds: CanvasBounds | null) => {
      const rect = stageRef.current?.getBoundingClientRect()
      const width = rect && rect.width > 0 ? rect.width : 960
      const height = rect && rect.height > 0 ? rect.height : 640
      commitImmediateViewport(computeFitViewport(bounds, width, height))
    },
    [commitImmediateViewport, stageRef]
  )

  const focusRect = useCallback(
    (position: CanvasPoint, size: { width: number; height: number }) => {
      const rect = stageRef.current?.getBoundingClientRect()
      const width = rect && rect.width > 0 ? rect.width : 960
      const height = rect && rect.height > 0 ? rect.height : 640
      const next = computeFocusCardViewport(
        position,
        size,
        latestRef.current.effectiveViewport,
        width,
        height
      )
      commitImmediateViewport(next)
    },
    [commitImmediateViewport, stageRef]
  )

  const resolveDropWorldPoint = useCallback(
    (clientX: number, clientY: number): CanvasPoint | null => {
      const rect = stageRef.current?.getBoundingClientRect()
      if (!rect) {
        return null
      }
      return screenPointToWorldPoint(
        clientX - rect.left,
        clientY - rect.top,
        latestRef.current.effectiveViewport
      )
    },
    [stageRef]
  )

  return {
    effectiveViewport,
    dragPreview: pointerDrag.dragPreview,
    isPanning: pointerDrag.isPanning,
    shouldSuppressClick: pointerDrag.shouldSuppressClick,
    startPanDrag: pointerDrag.startPanDrag,
    startItemDrag: pointerDrag.startItemDrag,
    zoomByDirection,
    resetZoom,
    fitBounds,
    focusRect,
    resolveDropWorldPoint
  }
}
