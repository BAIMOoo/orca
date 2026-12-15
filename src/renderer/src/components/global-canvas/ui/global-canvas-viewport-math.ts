import {
  CANVAS_CARD_DEFAULT_HEIGHT,
  CANVAS_CARD_DEFAULT_WIDTH,
  CANVAS_CARD_VERTICAL_GAP,
  CANVAS_COLUMN_GAP,
  CANVAS_FIT_PADDING,
  CANVAS_FOCUS_MIN_ZOOM,
  CANVAS_FOCUS_NARROW_MIN_ZOOM,
  CANVAS_HUB_HEIGHT,
  CANVAS_HUB_WIDTH,
  CANVAS_MAX_ZOOM,
  CANVAS_MIN_ZOOM,
  CANVAS_NOTE_DEFAULT_HEIGHT,
  CANVAS_NOTE_DEFAULT_WIDTH,
  CANVAS_NOTE_MIN_WIDTH,
  CANVAS_OVERLAY_MARGIN,
  CANVAS_OVERVIEW_LOD_THRESHOLD,
  CANVAS_PEEK_DRAWER_WIDTH
} from './global-canvas-constants'
import type {
  CanvasHostHubModel,
  CanvasLineageEdgeModel,
  CanvasPoint,
  CanvasProjectFrameModel,
  CanvasSessionCardModel,
  CanvasViewport,
  GlobalCanvasNoteRecord
} from './global-canvas-ui-types'

export type CanvasNodeSize = { width: number; height: number }
export type CanvasStageInsets = { right?: number }
export type CanvasRect = { x: number; y: number; width: number; height: number }
export type CanvasBounds = { minX: number; minY: number; maxX: number; maxY: number }

export function clampZoom(zoom: number): number {
  return Number.isFinite(zoom) ? Math.min(CANVAS_MAX_ZOOM, Math.max(CANVAS_MIN_ZOOM, zoom)) : 1
}

export function isOverviewLod(zoom: number): boolean {
  return zoom < CANVAS_OVERVIEW_LOD_THRESHOLD
}

export function screenDeltaToWorldDelta(dx: number, dy: number, zoom: number): CanvasPoint {
  const safeZoom = Math.max(CANVAS_MIN_ZOOM, zoom)
  return { x: dx / safeZoom, y: dy / safeZoom }
}

export function screenPointToWorldPoint(
  screenX: number,
  screenY: number,
  viewport: CanvasViewport
): CanvasPoint {
  const safeZoom = Math.max(CANVAS_MIN_ZOOM, viewport.zoom)
  return { x: (screenX - viewport.panX) / safeZoom, y: (screenY - viewport.panY) / safeZoom }
}

export function zoomAtPoint(
  viewport: CanvasViewport,
  anchorX: number,
  anchorY: number,
  targetZoom: number
): CanvasViewport {
  const nextZoom = clampZoom(targetZoom)
  const prevZoom = Math.max(CANVAS_MIN_ZOOM, viewport.zoom)
  const ratio = nextZoom / prevZoom
  return {
    panX: anchorX - (anchorX - viewport.panX) * ratio,
    panY: anchorY - (anchorY - viewport.panY) * ratio,
    zoom: nextZoom
  }
}

export function resolveHostPosition(
  hostId: string,
  hostPositions: Readonly<Record<string, CanvasPoint>>,
  fallbackIndex: number
): CanvasPoint {
  return hostPositions[hostId] ?? defaultCanvasHostPosition(fallbackIndex)
}

export function defaultCanvasHostPosition(index: number, y = 24): CanvasPoint {
  return { x: 36 + index * (CANVAS_HUB_WIDTH + CANVAS_COLUMN_GAP), y }
}

export function resolveCardPosition(
  card: CanvasSessionCardModel,
  cardPositions: Readonly<Record<string, CanvasPoint>>,
  fallbackIndex: number
): CanvasPoint {
  return cardPositions[card.rowKey] ?? { x: 36, y: 174 + fallbackIndex * CANVAS_CARD_VERTICAL_GAP }
}

export function resolveCardSize(
  card: CanvasSessionCardModel,
  measuredSizes?: Readonly<Record<string, CanvasNodeSize>>
): CanvasNodeSize {
  const measured = measuredSizes?.[card.rowKey]
  return measured && measured.width > 0 && measured.height > 0
    ? measured
    : {
        width: card.customSize?.width ?? CANVAS_CARD_DEFAULT_WIDTH,
        height: card.customSize?.height ?? CANVAS_CARD_DEFAULT_HEIGHT
      }
}

export function resolveHostSize(
  hostId: string,
  measuredSizes?: Readonly<Record<string, CanvasNodeSize>>
): CanvasNodeSize {
  const measured = measuredSizes?.[hostId]
  return measured && measured.width > 0 && measured.height > 0
    ? measured
    : { width: CANVAS_HUB_WIDTH, height: CANVAS_HUB_HEIGHT }
}

export function resolveVisibleStageInsets(
  stageWidth: number,
  hasQuickPeek: boolean,
  measuredDrawerWidth?: number
): { right: number } {
  if (!hasQuickPeek || stageWidth <= 0) {
    return { right: 0 }
  }
  const drawerWidth =
    measuredDrawerWidth && measuredDrawerWidth > 0
      ? measuredDrawerWidth
      : Math.min(CANVAS_PEEK_DRAWER_WIDTH, Math.max(0, stageWidth - CANVAS_OVERLAY_MARGIN * 2))
  const occludedRight = drawerWidth + CANVAS_OVERLAY_MARGIN
  return occludedRight < stageWidth ? { right: occludedRight } : { right: 0 }
}

export function computeWorldBounds(params: {
  hosts: readonly CanvasHostHubModel[]
  cards: readonly CanvasSessionCardModel[]
  hostPositions: Readonly<Record<string, CanvasPoint>>
  cardPositions: Readonly<Record<string, CanvasPoint>>
  projectFrames: readonly CanvasProjectFrameModel[]
  notes: readonly GlobalCanvasNoteRecord[]
  measuredCardSizes?: Readonly<Record<string, CanvasNodeSize>>
  measuredHostSizes?: Readonly<Record<string, CanvasNodeSize>>
}): CanvasBounds | null {
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY

  const includeRect = (x: number, y: number, width: number, height: number): void => {
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x + width)
    maxY = Math.max(maxY, y + height)
  }

  params.hosts.forEach((hub, index) => {
    const pos = resolveHostPosition(hub.hostId, params.hostPositions, index)
    const size = resolveHostSize(hub.hostId, params.measuredHostSizes)
    includeRect(pos.x, pos.y, size.width, size.height)
  })
  params.cards.forEach((card, index) => {
    const pos = resolveCardPosition(card, params.cardPositions, index)
    const size = resolveCardSize(card, params.measuredCardSizes)
    includeRect(pos.x, pos.y, size.width, size.height)
  })
  for (const frame of params.projectFrames) {
    includeRect(frame.x, frame.y, frame.width, frame.height)
  }
  for (const note of params.notes) {
    const width = Math.max(note.width ?? CANVAS_NOTE_DEFAULT_WIDTH, CANVAS_NOTE_MIN_WIDTH)
    includeRect(note.x, note.y, width, CANVAS_NOTE_DEFAULT_HEIGHT)
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return null
  }
  return { minX, minY, maxX, maxY }
}

export function computeFitViewport(
  bounds: CanvasBounds | null,
  containerWidth: number,
  containerHeight: number,
  insets?: CanvasStageInsets
): CanvasViewport {
  if (!bounds || containerWidth <= 0 || containerHeight <= 0) {
    return { panX: 24, panY: 20, zoom: 1 }
  }
  const rightInset =
    insets?.right && insets.right > 0 && insets.right < containerWidth ? insets.right : 0
  const visibleWidth = containerWidth - rightInset
  const contentWidth = Math.max(1, bounds.maxX - bounds.minX + CANVAS_FIT_PADDING * 2)
  const contentHeight = Math.max(1, bounds.maxY - bounds.minY + CANVAS_FIT_PADDING * 2)
  const rawZoom = Math.min(visibleWidth / contentWidth, containerHeight / contentHeight)
  const zoom = clampZoom(Math.min(1.05, rawZoom))
  const centerX = (bounds.minX + bounds.maxX) / 2
  const centerY = (bounds.minY + bounds.maxY) / 2
  return {
    panX: Math.round(visibleWidth / 2 - centerX * zoom),
    panY: Math.round(containerHeight / 2 - centerY * zoom),
    zoom
  }
}

export function computeFocusCardViewport(
  position: CanvasPoint,
  size: CanvasNodeSize,
  currentViewport: CanvasViewport,
  containerWidth: number,
  containerHeight: number,
  insets?: CanvasStageInsets
): CanvasViewport {
  const safeWidth = containerWidth > 0 ? containerWidth : 960
  const safeHeight = containerHeight > 0 ? containerHeight : 640
  const rightInset =
    insets?.right && insets.right > 0 && insets.right < safeWidth ? insets.right : 0
  const visibleWidth = safeWidth - rightInset
  const desiredZoom = clampZoom(Math.max(currentViewport.zoom, CANVAS_FOCUS_MIN_ZOOM))
  const zoom =
    size.width > 0 && size.width * desiredZoom > visibleWidth
      ? clampZoom(
          Math.min(
            desiredZoom,
            Math.max(
              CANVAS_FOCUS_NARROW_MIN_ZOOM,
              (visibleWidth - CANVAS_OVERLAY_MARGIN * 2) / size.width
            )
          )
        )
      : desiredZoom
  const panX =
    size.width * zoom <= visibleWidth
      ? Math.round(visibleWidth / 2 - (position.x + size.width / 2) * zoom)
      : Math.ceil(CANVAS_OVERLAY_MARGIN - position.x * zoom)
  const panY =
    size.height * zoom <= safeHeight
      ? Math.round(safeHeight / 2 - (position.y + size.height / 2) * zoom)
      : Math.ceil(CANVAS_OVERLAY_MARGIN - position.y * zoom)
  return { panX, panY, zoom }
}

export function computeNoteSpawnPosition(
  viewport: CanvasViewport,
  containerWidth: number,
  containerHeight: number,
  noteCount: number
): CanvasPoint {
  const safeWidth = containerWidth > 0 ? containerWidth : 960
  const safeHeight = containerHeight > 0 ? containerHeight : 640
  const center = screenPointToWorldPoint(safeWidth / 2, safeHeight / 2, viewport)
  const stagger = (noteCount % 6) * 18
  return {
    x: Math.round(center.x - CANVAS_NOTE_DEFAULT_WIDTH / 2 + stagger),
    y: Math.round(center.y - CANVAS_NOTE_DEFAULT_HEIGHT / 2 + stagger)
  }
}

export type ComputedEdgeGeometry = { path: string; endX: number; endY: number }

export function computeLineageEdgeGeometry(
  from: CanvasRect,
  to: CanvasRect,
  kind: CanvasLineageEdgeModel['kind']
): ComputedEdgeGeometry {
  if (kind === 'cross-host') {
    const goesRight = to.x + to.width / 2 >= from.x + from.width / 2
    const startX = goesRight ? from.x + from.width : from.x
    const startY = from.y + from.height / 2
    const endX = goesRight ? to.x : to.x + to.width
    const endY = to.y + to.height / 2
    const curveOffset = Math.max(56, Math.abs(endX - startX) * 0.42)
    const c1x = goesRight ? startX + curveOffset : startX - curveOffset
    const c2x = goesRight ? endX - curveOffset : endX + curveOffset
    return {
      path: `M ${startX} ${startY} C ${c1x} ${startY}, ${c2x} ${endY}, ${endX} ${endY}`,
      endX,
      endY
    }
  }

  const startX = from.x + 22
  const startY = from.y + from.height
  const endX = to.x + 22
  const endY = to.y
  const midY = (startY + endY) / 2
  return {
    path: `M ${startX} ${startY} C ${startX} ${midY}, ${endX} ${midY}, ${endX} ${endY}`,
    endX,
    endY
  }
}

export function computeHostConnectorPath(hubRect: CanvasRect, cardRect: CanvasRect): string {
  const startX = hubRect.x + hubRect.width / 2
  const startY = hubRect.y + hubRect.height
  const endX = cardRect.x + cardRect.width / 2
  const endY = cardRect.y
  const midY = (startY + endY) / 2
  return `M ${startX} ${startY} C ${startX} ${midY}, ${endX} ${midY}, ${endX} ${endY}`
}
