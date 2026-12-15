import type React from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { CANVAS_DRAG_THRESHOLD_PX } from './global-canvas-constants'
import type { CanvasActiveDragPreview, CanvasPoint, CanvasViewport } from './global-canvas-ui-types'
import { screenDeltaToWorldDelta } from './global-canvas-viewport-math'

type ActivePointerSession =
  | {
      kind: 'pan'
      startClientX: number
      startClientY: number
      originViewport: CanvasViewport
      moved: boolean
      latestViewport: CanvasViewport
    }
  | {
      kind: 'card' | 'host' | 'note'
      id: string
      startClientX: number
      startClientY: number
      originPos: CanvasPoint
      zoom: number
      moved: boolean
      dx: number
      dy: number
    }

export type UseCanvasPointerDragParams = {
  effectiveViewport: CanvasViewport
  onTransientPan: (nextViewport: CanvasViewport) => void
  onCancelPan: () => void
  onCommitPan: (finalViewport: CanvasViewport) => void
  onCommitCardPosition: (rowKey: string, position: CanvasPoint) => void
  onCommitHostColumnMove: (hostId: string, hostPosition: CanvasPoint, delta: CanvasPoint) => void
  onCommitNotePosition: (noteId: string, position: CanvasPoint) => void
  onCancelPendingWheel: () => void
}

export type UseCanvasPointerDragResult = {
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
}

export function useCanvasPointerDrag({
  effectiveViewport,
  onTransientPan,
  onCancelPan,
  onCommitPan,
  onCommitCardPosition,
  onCommitHostColumnMove,
  onCommitNotePosition,
  onCancelPendingWheel
}: UseCanvasPointerDragParams): UseCanvasPointerDragResult {
  const [dragPreview, setDragPreview] = useState<CanvasActiveDragPreview | null>(null)
  const [isPanning, setIsPanning] = useState(false)

  const latestRef = useRef({
    effectiveViewport,
    onTransientPan,
    onCancelPan,
    onCommitPan,
    onCommitCardPosition,
    onCommitHostColumnMove,
    onCommitNotePosition
  })
  const sessionRef = useRef<ActivePointerSession | null>(null)
  const cleanupListenersRef = useRef<(() => void) | null>(null)
  const suppressClickRef = useRef(false)
  const suppressTimerRef = useRef<number | null>(null)

  useEffect(() => {
    latestRef.current = {
      effectiveViewport,
      onTransientPan,
      onCancelPan,
      onCommitPan,
      onCommitCardPosition,
      onCommitHostColumnMove,
      onCommitNotePosition
    }
  }, [
    effectiveViewport,
    onTransientPan,
    onCancelPan,
    onCommitPan,
    onCommitCardPosition,
    onCommitHostColumnMove,
    onCommitNotePosition
  ])

  const markRecentDrag = useCallback(() => {
    suppressClickRef.current = true
    if (suppressTimerRef.current !== null) {
      window.clearTimeout(suppressTimerRef.current)
    }
    suppressTimerRef.current = window.setTimeout(() => {
      suppressClickRef.current = false
      suppressTimerRef.current = null
    }, 0)
  }, [])

  const shouldSuppressClick = useCallback(() => suppressClickRef.current, [])

  const attachSession = useCallback(
    (session: ActivePointerSession) => {
      cleanupListenersRef.current?.()
      sessionRef.current = session
      if (session.kind === 'pan') {
        setIsPanning(true)
      }

      const handleMove = (moveEvent: PointerEvent): void => {
        const current = sessionRef.current
        if (!current) {
          return
        }
        const screenDx = moveEvent.clientX - current.startClientX
        const screenDy = moveEvent.clientY - current.startClientY
        if (!current.moved && Math.hypot(screenDx, screenDy) < CANVAS_DRAG_THRESHOLD_PX) {
          return
        }
        current.moved = true

        if (current.kind === 'pan') {
          const next: CanvasViewport = {
            panX: Math.round(current.originViewport.panX + screenDx),
            panY: Math.round(current.originViewport.panY + screenDy),
            zoom: current.originViewport.zoom
          }
          current.latestViewport = next
          latestRef.current.onTransientPan(next)
          return
        }

        const worldDelta = screenDeltaToWorldDelta(screenDx, screenDy, current.zoom)
        current.dx = worldDelta.x
        current.dy = worldDelta.y
        setDragPreview({
          kind: current.kind,
          id: current.id,
          dx: worldDelta.x,
          dy: worldDelta.y
        })
      }

      const detach = (): void => {
        window.removeEventListener('pointermove', handleMove)
        window.removeEventListener('pointerup', handleUp)
        window.removeEventListener('pointercancel', handleCancel)
        cleanupListenersRef.current = null
        sessionRef.current = null
        setIsPanning(false)
        setDragPreview(null)
      }

      const handleUp = (): void => {
        const current = sessionRef.current
        detach()
        if (!current || !current.moved) {
          return
        }
        markRecentDrag()
        if (current.kind === 'pan') {
          latestRef.current.onCommitPan(current.latestViewport)
          return
        }
        const finalPos: CanvasPoint = {
          x: Math.round(current.originPos.x + current.dx),
          y: Math.round(current.originPos.y + current.dy)
        }
        const roundedDelta: CanvasPoint = {
          x: Math.round(current.dx),
          y: Math.round(current.dy)
        }
        if (current.kind === 'card') {
          latestRef.current.onCommitCardPosition(current.id, finalPos)
        } else if (current.kind === 'host') {
          latestRef.current.onCommitHostColumnMove(current.id, finalPos, roundedDelta)
        } else {
          latestRef.current.onCommitNotePosition(current.id, finalPos)
        }
      }

      const handleCancel = (): void => {
        const current = sessionRef.current
        detach()
        if (current?.kind === 'pan') {
          latestRef.current.onCancelPan()
        }
      }

      cleanupListenersRef.current = detach
      window.addEventListener('pointermove', handleMove)
      window.addEventListener('pointerup', handleUp)
      window.addEventListener('pointercancel', handleCancel)
    },
    [markRecentDrag]
  )

  const startPanDrag = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) {
        return
      }
      onCancelPendingWheel()
      const originViewport = latestRef.current.effectiveViewport
      attachSession({
        kind: 'pan',
        startClientX: event.clientX,
        startClientY: event.clientY,
        originViewport,
        moved: false,
        latestViewport: originViewport
      })
    },
    [attachSession, onCancelPendingWheel]
  )

  const startItemDrag = useCallback(
    (
      kind: 'card' | 'host' | 'note',
      id: string,
      originPos: CanvasPoint,
      event: React.PointerEvent<HTMLDivElement>
    ) => {
      event.stopPropagation()
      attachSession({
        kind,
        id,
        startClientX: event.clientX,
        startClientY: event.clientY,
        originPos,
        zoom: latestRef.current.effectiveViewport.zoom,
        moved: false,
        dx: 0,
        dy: 0
      })
    },
    [attachSession]
  )

  useEffect(
    () => () => {
      cleanupListenersRef.current?.()
      if (suppressTimerRef.current !== null) {
        window.clearTimeout(suppressTimerRef.current)
      }
    },
    []
  )

  return {
    dragPreview,
    isPanning,
    shouldSuppressClick,
    startPanDrag,
    startItemDrag
  }
}
