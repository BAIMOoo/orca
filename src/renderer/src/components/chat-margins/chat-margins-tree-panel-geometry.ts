import type { ChatMarginTreeNode, SessionLineageNodeStatus } from './chat-margins-contracts'
import type { ChatMarginGeometry } from './chat-margins-geometry'
import type { ChatMarginFloatingRect } from './chat-margins-prefs'

export const TREE_PANEL_MIN_WIDTH_PX = 300
export const TREE_PANEL_MIN_HEIGHT_PX = 240
export const TREE_PANEL_EDGE_MARGIN_PX = 8
export const TREE_PANEL_BOTTOM_MARGIN_PX = 8
export const TREE_PANEL_WIDE_MIN_CONTAINER_WIDTH_PX = 640
export const TREE_TOOLTIP_DEFAULT_WIDTH_PX = 248
export const TREE_TOOLTIP_DEFAULT_HEIGHT_PX = 104
export const TREE_TOOLTIP_BOTTOM_CLEARANCE_PX = 48

export type TreePanelResizeDirection = 'e' | 's' | 'se'
export type TreeActiveSummaryStatus = 'needs' | 'failed' | 'working' | 'done'

export const TREE_STATUS_PRIORITY: Readonly<Record<SessionLineageNodeStatus, number>> = {
  needs: 1,
  failed: 2,
  working: 3,
  done: 4,
  settled: 5,
  idle: 6
}

export function isWideTreePanelMode(
  geometry: Pick<ChatMarginGeometry, 'canDockLeft' | 'containerWidth'>
): boolean {
  return geometry.canDockLeft && geometry.containerWidth >= TREE_PANEL_WIDE_MIN_CONTAINER_WIDTH_PX
}

export function clampTreePanelRect(
  rect: ChatMarginFloatingRect,
  containerWidth: number,
  containerHeight: number,
  topInsetPx = 38
): ChatMarginFloatingRect {
  const safeW = Math.max(0, Math.floor(containerWidth))
  const safeH = Math.max(0, Math.floor(containerHeight))
  const minTop = Math.max(TREE_PANEL_EDGE_MARGIN_PX, Math.floor(topInsetPx))
  const maxWidth = Math.max(0, safeW - TREE_PANEL_EDGE_MARGIN_PX * 2)
  const maxHeight = Math.max(0, safeH - minTop - TREE_PANEL_BOTTOM_MARGIN_PX)
  const effectiveMinW = Math.min(TREE_PANEL_MIN_WIDTH_PX, maxWidth)
  const effectiveMinH = Math.min(TREE_PANEL_MIN_HEIGHT_PX, maxHeight)

  const width = Math.round(Math.max(effectiveMinW, Math.min(maxWidth, rect.width)))
  const height = Math.round(Math.max(effectiveMinH, Math.min(maxHeight, rect.height)))
  const maxLeft = Math.max(TREE_PANEL_EDGE_MARGIN_PX, safeW - width - TREE_PANEL_EDGE_MARGIN_PX)
  const maxTop = Math.max(minTop, safeH - height - TREE_PANEL_BOTTOM_MARGIN_PX)

  return {
    left: Math.round(Math.max(TREE_PANEL_EDGE_MARGIN_PX, Math.min(maxLeft, rect.left))),
    top: Math.round(Math.max(minTop, Math.min(maxTop, rect.top))),
    width,
    height
  }
}

export function getDefaultTreePanelRect(
  geometry: Pick<ChatMarginGeometry, 'containerWidth' | 'containerHeight' | 'topInsetPx'>,
  wideMode: boolean
): ChatMarginFloatingRect {
  const { containerWidth, containerHeight, topInsetPx } = geometry
  if (!wideMode) {
    const width = Math.min(Math.max(TREE_PANEL_MIN_WIDTH_PX, containerWidth - 24), 448)
    const height = Math.min(
      Math.max(TREE_PANEL_MIN_HEIGHT_PX, containerHeight - topInsetPx - 28),
      384
    )
    return clampTreePanelRect(
      {
        left: Math.round((containerWidth - width) / 2),
        top: Math.max(topInsetPx + 6, 40),
        width,
        height
      },
      containerWidth,
      containerHeight,
      topInsetPx
    )
  }

  const width = Math.min(504, Math.max(TREE_PANEL_MIN_WIDTH_PX, Math.round(containerWidth * 0.48)))
  const height = Math.min(
    412,
    Math.max(TREE_PANEL_MIN_HEIGHT_PX, Math.round(containerHeight - topInsetPx - 64))
  )
  return clampTreePanelRect(
    {
      left: 16,
      top: Math.max(topInsetPx + 6, 44),
      width,
      height
    },
    containerWidth,
    containerHeight,
    topInsetPx
  )
}

export function getMaximizedTreePanelRect(
  geometry: Pick<ChatMarginGeometry, 'containerWidth' | 'containerHeight' | 'topInsetPx'>
): ChatMarginFloatingRect {
  const { containerWidth, containerHeight, topInsetPx } = geometry
  const width = Math.round(containerWidth * 0.88)
  const height = Math.round(containerHeight * 0.84)
  const left = Math.round((containerWidth - width) / 2)
  const top = Math.max(topInsetPx + 6, Math.round((containerHeight - height) / 2))
  return clampTreePanelRect(
    { left, top, width, height },
    containerWidth,
    containerHeight,
    topInsetPx
  )
}

export function resizeTreePanelRect(args: {
  startRect: ChatMarginFloatingRect
  direction: TreePanelResizeDirection
  dx: number
  dy: number
  containerWidth: number
  containerHeight: number
  topInsetPx: number
}): ChatMarginFloatingRect {
  const { startRect, direction, dx, dy, containerWidth, containerHeight, topInsetPx } = args
  const maxWidthFromLeft = Math.max(
    0,
    Math.floor(containerWidth - TREE_PANEL_EDGE_MARGIN_PX - startRect.left)
  )
  const maxHeightFromTop = Math.max(
    0,
    Math.floor(containerHeight - TREE_PANEL_BOTTOM_MARGIN_PX - startRect.top)
  )
  const minWidth = Math.min(TREE_PANEL_MIN_WIDTH_PX, maxWidthFromLeft)
  const minHeight = Math.min(TREE_PANEL_MIN_HEIGHT_PX, maxHeightFromTop)

  const rawWidth =
    direction === 'e' || direction === 'se'
      ? Math.max(minWidth, Math.min(maxWidthFromLeft, startRect.width + dx))
      : startRect.width
  const rawHeight =
    direction === 's' || direction === 'se'
      ? Math.max(minHeight, Math.min(maxHeightFromTop, startRect.height + dy))
      : startRect.height

  return clampTreePanelRect(
    {
      left: startRect.left,
      top: startRect.top,
      width: rawWidth,
      height: rawHeight
    },
    containerWidth,
    containerHeight,
    topInsetPx
  )
}

export function computeTreeTooltipPosition(args: {
  anchorX: number
  anchorY: number
  viewportWidth: number
  viewportHeight: number
  tipWidth?: number
  tipHeight?: number
  bottomClearancePx?: number
}): { left: number; top: number; maxWidth: number; maxHeight: number } {
  const margin = 8
  const vpW = Math.max(120, Math.floor(args.viewportWidth))
  const vpH = Math.max(100, Math.floor(args.viewportHeight))
  const bottomClearance = Math.max(
    TREE_TOOLTIP_BOTTOM_CLEARANCE_PX,
    Math.ceil(args.bottomClearancePx ?? TREE_TOOLTIP_BOTTOM_CLEARANCE_PX)
  )
  const maxWidth = Math.min(TREE_TOOLTIP_DEFAULT_WIDTH_PX, Math.max(104, vpW - margin * 2))
  const maxHeight = Math.max(48, vpH - bottomClearance - margin)
  const tipW = Math.min(
    args.tipWidth !== undefined && args.tipWidth > 0 ? Math.ceil(args.tipWidth) : maxWidth,
    maxWidth
  )
  const rawTipH =
    args.tipHeight !== undefined && args.tipHeight > 0
      ? Math.ceil(args.tipHeight)
      : TREE_TOOLTIP_DEFAULT_HEIGHT_PX
  const maxLeft = Math.max(margin, vpW - tipW - margin)

  let left = args.anchorX + 14
  if (left + tipW > vpW - margin) {
    left = args.anchorX - tipW - 12
  }
  const maxBottom = Math.max(margin, vpH - bottomClearance)
  const pointerGap = 10
  const minBand = 52
  const aboveBottom = Math.min(maxBottom, Math.floor(args.anchorY - pointerGap))
  const aboveSpace = Math.max(0, aboveBottom - margin)
  const belowTop = Math.max(margin, Math.ceil(args.anchorY + pointerGap))
  const belowSpace = Math.max(0, maxBottom - belowTop)

  let top: number
  let resolvedMaxH: number
  if (belowSpace >= rawTipH) {
    top = belowTop
    resolvedMaxH = belowSpace
  } else if (aboveSpace >= rawTipH) {
    top = aboveBottom - rawTipH
    resolvedMaxH = rawTipH
  } else {
    const strictAbove = Math.max(0, Math.min(maxBottom, Math.floor(args.anchorY - 4)) - margin)
    const strictBelow = Math.max(0, maxBottom - Math.max(margin, Math.ceil(args.anchorY + 4)))
    const placeAbove =
      aboveSpace > belowSpace || (aboveSpace === belowSpace && strictAbove > strictBelow)
    const space = placeAbove ? aboveSpace : belowSpace
    const strict = placeAbove ? strictAbove : strictBelow
    const band = space >= minBand ? space : Math.min(strict, Math.max(space, minBand))
    resolvedMaxH = band > 0 ? band : Math.min(maxHeight, minBand)
    top = placeAbove
      ? margin
      : space >= minBand
        ? belowTop
        : Math.max(margin, maxBottom - resolvedMaxH)
  }

  const clampedTop = Math.round(top)
  return {
    left: Math.round(Math.max(margin, Math.min(maxLeft, left))),
    top: clampedTop,
    maxWidth,
    maxHeight: Math.max(1, Math.min(resolvedMaxH, Math.max(1, maxBottom - clampedTop)))
  }
}

const EXTERNAL_ESCAPE_GUARD_SELECTOR = [
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  '[aria-modal="true"]',
  '[data-native-chat-subagent-sheet]',
  '[data-subagent-sheet]',
  '[data-session-memo-panel]',
  'input',
  'textarea',
  'select',
  '[contenteditable]:not([contenteditable="false"])'
].join(', ')

export function isBlockedExternalEscapeTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false
  }
  if (target instanceof HTMLElement && target.isContentEditable) {
    return true
  }
  return target.closest(EXTERNAL_ESCAPE_GUARD_SELECTOR) !== null
}

const ACTIVE_SUMMARY_STATUSES: readonly TreeActiveSummaryStatus[] = [
  'needs',
  'failed',
  'working',
  'done'
]

export function summarizeTreeActiveStatus(
  nodes: readonly Pick<ChatMarginTreeNode, 'status'>[]
): { status: TreeActiveSummaryStatus; count: number } | null {
  const counts: Record<TreeActiveSummaryStatus, number> = {
    needs: 0,
    failed: 0,
    working: 0,
    done: 0
  }
  for (const node of nodes) {
    if (
      node.status === 'needs' ||
      node.status === 'failed' ||
      node.status === 'working' ||
      node.status === 'done'
    ) {
      counts[node.status] += 1
    }
  }
  let best: TreeActiveSummaryStatus | null = null
  for (const status of ACTIVE_SUMMARY_STATUSES) {
    if (
      counts[status] > 0 &&
      (best === null || TREE_STATUS_PRIORITY[status] < TREE_STATUS_PRIORITY[best])
    ) {
      best = status
    }
  }
  return best ? { status: best, count: counts[best] } : null
}

export function formatTreeNodeCreatedAt(createdAt: number | null | undefined): string | null {
  if (typeof createdAt !== 'number' || !Number.isFinite(createdAt) || createdAt <= 0) {
    return null
  }
  const date = new Date(createdAt)
  if (Number.isNaN(date.getTime())) {
    return null
  }
  const pad2 = (value: number): string => String(value).padStart(2, '0')
  const now = new Date()
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  const time = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
  if (sameDay) {
    return time
  }
  const monthDay = `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
  if (date.getFullYear() === now.getFullYear()) {
    return `${monthDay} ${time}`
  }
  return `${date.getFullYear()}-${monthDay} ${time}`
}
