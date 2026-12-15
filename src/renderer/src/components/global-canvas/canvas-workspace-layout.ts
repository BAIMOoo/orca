import {
  canvasLayoutGroupKey,
  isCanvasCardInScope,
  type layoutCanvasCards
} from './core/global-canvas-layout-engine'
import type { CanvasSessionCardModel, GlobalCanvasScopeFilter } from './core/global-canvas-types'
import { CANVAS_CARD_DEFAULT_HEIGHT, CANVAS_CARD_DEFAULT_WIDTH } from './ui/global-canvas-constants'
import type { CanvasProjectFrameModel } from './ui/global-canvas-ui-types'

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

export function buildCanvasProjectFrames(
  placedCards: ReturnType<typeof layoutCanvasCards>
): CanvasProjectFrameModel[] {
  const frames = new Map<string, CanvasProjectFrameModel>()
  for (const { card, position } of placedCards) {
    if (card.tuckedInTray) {
      continue
    }
    const groupKey = canvasLayoutGroupKey(card, 'project')
    const x = position.x - FRAME_PADDING
    const y = position.y - FRAME_HEADER
    const right = position.x + (card.customSize?.width ?? CANVAS_CARD_DEFAULT_WIDTH) + FRAME_PADDING
    const bottom =
      position.y + (card.customSize?.height ?? CANVAS_CARD_DEFAULT_HEIGHT) + FRAME_PADDING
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
  return [...frames.values()]
}
