import type { CanvasViewport } from './global-canvas-ui-types'
import { zoomAtPoint } from './global-canvas-viewport-math'

const SCROLLABLE_OVERLAY_SELECTOR =
  '.orca-gc-popover-body, .orca-gc-peek-body, .orca-gc-tray-list, textarea, [data-slot="context-menu-content"]'

export function isScrollableOverlayTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false
  }
  return Boolean(target.closest(SCROLLABLE_OVERLAY_SELECTOR))
}

export function computeWheelViewportUpdate(
  event: WheelEvent,
  stageRect: DOMRect,
  current: CanvasViewport
): CanvasViewport {
  if (event.ctrlKey || event.metaKey) {
    const clampedDelta = Math.min(120, Math.max(-120, event.deltaY))
    const factor = Math.exp(-clampedDelta * 0.004)
    return zoomAtPoint(
      current,
      event.clientX - stageRect.left,
      event.clientY - stageRect.top,
      current.zoom * factor
    )
  }

  if (Math.abs(event.deltaX) > 0 || event.shiftKey) {
    const panDx = event.shiftKey && event.deltaX === 0 ? event.deltaY : event.deltaX
    const panDy = event.shiftKey && event.deltaX === 0 ? 0 : event.deltaY
    return {
      panX: Math.round(current.panX - panDx),
      panY: Math.round(current.panY - panDy),
      zoom: current.zoom
    }
  }

  const clampedDelta = Math.min(120, Math.max(-120, event.deltaY))
  const factor = Math.exp(-clampedDelta * 0.0022)
  return zoomAtPoint(
    current,
    event.clientX - stageRect.left,
    event.clientY - stageRect.top,
    current.zoom * factor
  )
}
