import type { CanvasViewport } from './global-canvas-ui-types'
import { zoomAtPoint } from './global-canvas-viewport-math'

const SCROLLABLE_OVERLAY_SELECTOR =
  '.orca-gc-popover-body, .orca-gc-peek-body, .orca-gc-tray-list, textarea, [role="menu"], [data-radix-menu-content], [data-slot="context-menu-content"]'

export function isScrollableOverlayTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false
  }
  return Boolean(target.closest(SCROLLABLE_OVERLAY_SELECTOR))
}

export type WheelGestureEvent = Pick<
  WheelEvent,
  'ctrlKey' | 'metaKey' | 'shiftKey' | 'deltaX' | 'deltaY' | 'deltaMode' | 'clientX' | 'clientY'
>

export function isDiscreteMouseWheelZoom(event: WheelGestureEvent): boolean {
  if (event.deltaMode !== 0) {
    return true
  }
  if (event.deltaX !== 0 || event.deltaY === 0) {
    return false
  }
  const absY = Math.abs(event.deltaY)
  return Number.isInteger(absY) && absY >= 100 && (absY % 100 === 0 || absY % 120 === 0)
}

function normalizeWheelZoomDelta(event: WheelGestureEvent): number {
  const scaled =
    event.deltaMode === 1
      ? event.deltaY * 32
      : event.deltaMode === 2
        ? event.deltaY * 120
        : event.deltaY
  return Math.min(120, Math.max(-120, scaled))
}

export function computeWheelViewportUpdate(
  event: WheelGestureEvent,
  stageRect: DOMRect,
  current: CanvasViewport
): CanvasViewport {
  if (event.ctrlKey || event.metaKey) {
    const clampedDelta = normalizeWheelZoomDelta(event)
    const factor = Math.exp(-clampedDelta * 0.004)
    return zoomAtPoint(
      current,
      event.clientX - stageRect.left,
      event.clientY - stageRect.top,
      current.zoom * factor
    )
  }

  if (event.shiftKey) {
    const panDx = event.deltaX === 0 ? event.deltaY : event.deltaX
    const panDy = event.deltaX === 0 ? 0 : event.deltaY
    return {
      panX: Math.round(current.panX - panDx),
      panY: Math.round(current.panY - panDy),
      zoom: current.zoom
    }
  }

  if (isDiscreteMouseWheelZoom(event)) {
    const clampedDelta = normalizeWheelZoomDelta(event)
    const factor = Math.exp(-clampedDelta * 0.0022)
    return zoomAtPoint(
      current,
      event.clientX - stageRect.left,
      event.clientY - stageRect.top,
      current.zoom * factor
    )
  }

  return {
    panX: Math.round(current.panX - event.deltaX),
    panY: Math.round(current.panY - event.deltaY),
    zoom: current.zoom
  }
}
