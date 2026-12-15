import {
  CANVAS_COLUMN_CARD_GAP,
  canvasLayoutGroupKey,
  getCanvasGroupPosition,
  isCanvasCardInScope
} from './core/global-canvas-layout-engine'
import type { CanvasModeLayout } from './core/global-canvas-layout-store'
import type {
  CanvasHostHubModel,
  CanvasSessionCardModel,
  GlobalCanvasScopeFilter
} from './core/global-canvas-types'
import type {
  CanvasBoardLayout,
  CanvasPoint,
  CanvasProjectFrameModel
} from './ui/global-canvas-ui-types'
import {
  defaultCanvasHostPosition,
  resolveCardSize,
  resolveHostSize
} from './ui/global-canvas-viewport-math'
import type { CanvasMeasuredSizes } from './ui/use-canvas-node-sizes'

export function scopeForCanvasFocus(
  card: CanvasSessionCardModel,
  scope: GlobalCanvasScopeFilter,
  now: number
): GlobalCanvasScopeFilter {
  if (isCanvasCardInScope(card, scope, now)) {
    return scope
  }
  return scope === 'active' && isCanvasCardInScope(card, '7d', now) ? '7d' : 'with_settled'
}

const FRAME_PADDING = 16
const FRAME_HEADER = 32
const HUB_ROW_GAP = 32

type CanvasHosts = readonly Pick<CanvasHostHubModel, 'hostId'>[]

export function layoutCanvasProjectHubs(hosts: CanvasHosts): Record<string, CanvasPoint> {
  return Object.fromEntries(
    hosts.map(({ hostId }, index) => [hostId, defaultCanvasHostPosition(index, 0)])
  )
}

export function layoutCanvasProjects(
  visibleCards: readonly CanvasSessionCardModel[],
  layout: CanvasModeLayout,
  hosts: CanvasHosts,
  sizes: CanvasMeasuredSizes
): CanvasBoardLayout {
  const hubBottom = hosts.reduce(
    (bottom, { hostId }) => Math.max(bottom, resolveHostSize(hostId, sizes.hubs).height),
    0
  )
  const frameTop = hubBottom + HUB_ROW_GAP
  const positions = new Map<string, CanvasPoint>()
  const frames = new Map<string, CanvasProjectFrameModel>()
  const nextY = new Map<string, number>()
  for (const card of [...visibleCards].sort((a, b) => a.slotOrder - b.slotOrder)) {
    const groupKey = canvasLayoutGroupKey(card, 'project')
    const origin = getCanvasGroupPosition(layout, 'project', groupKey)
    const slotY = nextY.get(groupKey) ?? frameTop + FRAME_HEADER
    const manual = Object.hasOwn(layout.cardPositions, card.rowKey)
      ? layout.cardPositions[card.rowKey]
      : undefined
    const position = manual
      ? { x: origin.x + manual.x, y: origin.y + manual.y }
      : { x: origin.x, y: slotY }
    positions.set(card.rowKey, position)
    const size = resolveCardSize(card, sizes.cards)
    const height = Math.max(size.height, card.customSize?.height ?? 0)
    nextY.set(groupKey, slotY + height + CANVAS_COLUMN_CARD_GAP)

    const x = position.x - FRAME_PADDING
    // A manually positioned card can sit above the frame's minimum top.
    const y = Math.max(frameTop, position.y - FRAME_HEADER)
    const right = position.x + size.width + FRAME_PADDING
    const bottom = Math.max(y + FRAME_HEADER, position.y + height) + FRAME_PADDING
    const previous = frames.get(groupKey)
    const left = Math.min(previous?.x ?? x, x)
    const top = Math.min(previous?.y ?? y, y)
    frames.set(groupKey, {
      groupKey,
      label: card.groupLabel,
      kind: card.groupKind,
      x: left,
      y: top,
      width: Math.max(previous ? previous.x + previous.width : right, right) - left,
      height: Math.max(previous ? previous.y + previous.height : bottom, bottom) - top,
      sessionCount: (previous?.sessionCount ?? 0) + 1
    })
  }
  return { cardPositions: Object.fromEntries(positions), projectFrames: [...frames.values()] }
}
