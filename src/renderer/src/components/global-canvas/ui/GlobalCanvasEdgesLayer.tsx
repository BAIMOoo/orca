import React from 'react'
import { cn } from '@/lib/class-names'
import type {
  CanvasActiveDragPreview,
  CanvasHostHubModel,
  CanvasLineageEdgeModel,
  CanvasPoint,
  CanvasSessionCardModel,
  GlobalCanvasGroupingMode
} from './global-canvas-ui-types'
import {
  computeHostConnectorPath,
  computeLineageEdgeGeometry,
  resolveCardPosition,
  resolveCardSize,
  resolveHostPosition,
  resolveHostSize,
  type CanvasNodeSize,
  type CanvasRect
} from './global-canvas-viewport-math'

export type GlobalCanvasEdgesLayerProps = {
  hubs: readonly CanvasHostHubModel[]
  visibleCards: readonly CanvasSessionCardModel[]
  hostPositions: Readonly<Record<string, CanvasPoint>>
  cardPositions: Readonly<Record<string, CanvasPoint>>
  edges: readonly CanvasLineageEdgeModel[]
  groupingMode: GlobalCanvasGroupingMode
  dragPreview: CanvasActiveDragPreview | null
  isArranging?: boolean
  highlightedRowKey: string | null
  measuredCardSizes?: Readonly<Record<string, CanvasNodeSize>>
  measuredHostSizes?: Readonly<Record<string, CanvasNodeSize>>
}

function resolveDraggedCardRect(
  card: CanvasSessionCardModel,
  index: number,
  cardPositions: Readonly<Record<string, CanvasPoint>>,
  groupingMode: GlobalCanvasGroupingMode,
  dragPreview: CanvasActiveDragPreview | null,
  measuredCardSizes?: Readonly<Record<string, CanvasNodeSize>>
): CanvasRect {
  const base = resolveCardPosition(card, cardPositions, index)
  const size = resolveCardSize(card, measuredCardSizes)
  let dx = 0
  let dy = 0
  if (dragPreview?.kind === 'card' && dragPreview.id === card.rowKey) {
    dx = dragPreview.dx
    dy = dragPreview.dy
  } else if (
    groupingMode === 'host' &&
    dragPreview?.kind === 'host' &&
    dragPreview.id === card.hostId
  ) {
    dx = dragPreview.dx
    dy = dragPreview.dy
  }
  return { x: base.x + dx, y: base.y + dy, width: size.width, height: size.height }
}

export const GlobalCanvasEdgesLayer = React.memo(function GlobalCanvasEdgesLayer({
  hubs,
  visibleCards,
  hostPositions,
  cardPositions,
  edges,
  groupingMode,
  dragPreview,
  isArranging = false,
  highlightedRowKey,
  measuredCardSizes,
  measuredHostSizes
}: GlobalCanvasEdgesLayerProps): React.JSX.Element {
  const cardRects = new Map<string, CanvasRect>()
  const cardHostByRowKey = new Map<string, string>()
  visibleCards.forEach((card, index) => {
    cardRects.set(
      card.rowKey,
      resolveDraggedCardRect(
        card,
        index,
        cardPositions,
        groupingMode,
        dragPreview,
        measuredCardSizes
      )
    )
    cardHostByRowKey.set(card.rowKey, card.hostId)
  })

  const hubRects = new Map<string, CanvasRect>()
  hubs.forEach((hub, index) => {
    const base = resolveHostPosition(hub.hostId, hostPositions, index)
    const size = resolveHostSize(hub.hostId, measuredHostSizes)
    const dx = dragPreview?.kind === 'host' && dragPreview.id === hub.hostId ? dragPreview.dx : 0
    const dy = dragPreview?.kind === 'host' && dragPreview.id === hub.hostId ? dragPreview.dy : 0
    hubRects.set(hub.hostId, {
      x: base.x + dx,
      y: base.y + dy,
      width: size.width,
      height: size.height
    })
  })

  const sameHostChildren = new Set<string>()
  const renderedEdges: {
    edge: CanvasLineageEdgeModel
    path: string
    endX: number
    endY: number
    highlighted: boolean
  }[] = []

  for (const edge of edges) {
    const fromRect = cardRects.get(edge.fromRowKey)
    const toRect = cardRects.get(edge.toRowKey)
    if (!fromRect || !toRect) {
      continue
    }
    if (
      edge.kind === 'same-host' &&
      cardHostByRowKey.get(edge.fromRowKey) === cardHostByRowKey.get(edge.toRowKey)
    ) {
      sameHostChildren.add(edge.toRowKey)
    }
    const geometry = computeLineageEdgeGeometry(fromRect, toRect, edge.kind)
    const highlighted =
      highlightedRowKey !== null &&
      (highlightedRowKey === edge.fromRowKey || highlightedRowKey === edge.toRowKey)
    renderedEdges.push({
      edge,
      path: geometry.path,
      endX: geometry.endX,
      endY: geometry.endY,
      highlighted
    })
  }

  const hubConnectors: { id: string; path: string }[] = []
  if (groupingMode === 'host') {
    for (const card of visibleCards) {
      if (sameHostChildren.has(card.rowKey)) {
        continue
      }
      const hubRect = hubRects.get(card.hostId)
      const cardRect = cardRects.get(card.rowKey)
      if (!hubRect || !cardRect) {
        continue
      }
      hubConnectors.push({
        id: `${card.hostId}:${card.rowKey}`,
        path: computeHostConnectorPath(hubRect, cardRect)
      })
    }
  }

  return (
    <svg
      className="orca-gc-edges-layer"
      data-arranging={isArranging && !dragPreview ? 'true' : undefined}
      aria-hidden="true"
      data-canvas-edges=""
    >
      {hubConnectors.map((connector) => (
        <path key={connector.id} className="orca-gc-edge-host" d={connector.path} />
      ))}

      {renderedEdges.map(({ edge, path, endX, endY, highlighted }) => (
        <g
          key={edge.id}
          data-lineage-edge={edge.id}
          data-edge-kind={edge.kind}
          data-edge-highlighted={highlighted ? 'true' : 'false'}
        >
          <path
            d={path}
            className={cn(
              edge.kind === 'cross-host' ? 'orca-gc-edge-remote' : 'orca-gc-edge-same',
              highlighted && 'is-highlighted'
            )}
            strokeDasharray={edge.kind === 'cross-host' ? '6 5' : undefined}
          />
          {edge.kind === 'cross-host' ? (
            <circle cx={endX} cy={endY} r={3.5} className="orca-gc-edge-dot" />
          ) : null}
        </g>
      ))}
    </svg>
  )
})
