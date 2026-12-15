export const CHAT_MARGIN_MIN_SIDE_WIDTH_PX = 210
export const CHAT_MARGIN_RIGHT_RAIL_CLEARANCE_PX = 44
export const CHAT_MARGIN_NO_RAIL_OFFSET_PX = 20
export const CHAT_MARGIN_BOTTOM_TRIGGER_CLEARANCE_PX = 64
export const CHAT_MARGIN_TRANSCRIPT_GAP_PX = 12
export const CHAT_MARGIN_DEFAULT_HEADER_HEIGHT_PX = 38
export const CHAT_MARGIN_FALLBACK_CONTENT_MAX_WIDTH_REM = 46

export type ChatMarginMeasuredColumnBounds = {
  left: number
  right: number
}

export type ChatMarginGeometryInput = {
  containerWidth: number
  containerHeight: number
  contentMaxWidthCss: string | null | undefined
  rootFontSizePx?: number
  measuredColumnBounds?: ChatMarginMeasuredColumnBounds | null
  headerHeightPx?: number
  findBarHeightPx?: number
  hasMessageRail?: boolean
}

export type ChatMarginGeometry = {
  containerWidth: number
  containerHeight: number
  leftMarginPx: number
  rightMarginPx: number
  canDockLeft: boolean
  canDockRight: boolean
  leftZoneWidth: number
  rightRailOffsetPx: number
  rightMemoWidth: number
  topInsetPx: number
  memoDockedTopPx: number
  memoMaxDockedHeightPx: number
}

export type ChatMarginRectSize = {
  width: number
  height: number
}

export const EMPTY_CHAT_MARGIN_GEOMETRY: ChatMarginGeometry = {
  containerWidth: 0,
  containerHeight: 0,
  leftMarginPx: 0,
  rightMarginPx: 0,
  canDockLeft: false,
  canDockRight: false,
  leftZoneWidth: 0,
  rightRailOffsetPx: CHAT_MARGIN_RIGHT_RAIL_CLEARANCE_PX,
  rightMemoWidth: 212,
  topInsetPx: CHAT_MARGIN_DEFAULT_HEADER_HEIGHT_PX,
  memoDockedTopPx: CHAT_MARGIN_DEFAULT_HEADER_HEIGHT_PX + 8,
  memoMaxDockedHeightPx: 320
}

/** Returns null when chat width is set to `full` (`none`), otherwise pixels. */
export function parseChatContentMaxWidthPx(
  rawCssValue: string | null | undefined,
  rootFontSizePx = 16
): number | null {
  const safeRootFont = Number.isFinite(rootFontSizePx) && rootFontSizePx > 0 ? rootFontSizePx : 16
  const value = (rawCssValue ?? '').trim().toLowerCase()
  if (value === 'none') {
    return null
  }
  const fallback = CHAT_MARGIN_FALLBACK_CONTENT_MAX_WIDTH_REM * safeRootFont
  if (!value) {
    return fallback
  }
  const remMatch = /^([0-9]+(?:\.[0-9]+)?)rem$/.exec(value)
  if (remMatch) {
    const parsed = Number.parseFloat(remMatch[1] ?? '')
    return Number.isFinite(parsed) && parsed > 0 ? parsed * safeRootFont : fallback
  }
  const pxMatch = /^([0-9]+(?:\.[0-9]+)?)px$/.exec(value)
  if (pxMatch) {
    const parsed = Number.parseFloat(pxMatch[1] ?? '')
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
  }
  return fallback
}

export function computeChatMarginLayout(input: ChatMarginGeometryInput): ChatMarginGeometry {
  const containerWidth = Number.isFinite(input.containerWidth)
    ? Math.max(0, input.containerWidth)
    : 0
  const containerHeight = Number.isFinite(input.containerHeight)
    ? Math.max(0, input.containerHeight)
    : 0
  if (containerWidth <= 0 || containerHeight <= 0) {
    return EMPTY_CHAT_MARGIN_GEOMETRY
  }

  const topInsetPx = Math.max(
    CHAT_MARGIN_DEFAULT_HEADER_HEIGHT_PX,
    Math.ceil(Math.max(0, input.headerHeightPx ?? 0) + Math.max(0, input.findBarHeightPx ?? 0))
  )
  const memoDockedTopPx = topInsetPx + 8
  const memoMaxDockedHeightPx = Math.max(
    140,
    Math.floor(containerHeight - memoDockedTopPx - CHAT_MARGIN_BOTTOM_TRIGGER_CLEARANCE_PX)
  )
  const hasRail = input.hasMessageRail ?? containerWidth >= 512
  const rightRailOffsetPx = hasRail
    ? CHAT_MARGIN_RIGHT_RAIL_CLEARANCE_PX
    : CHAT_MARGIN_NO_RAIL_OFFSET_PX

  const maxWidthPx = parseChatContentMaxWidthPx(input.contentMaxWidthCss, input.rootFontSizePx)
  if (maxWidthPx === null) {
    return {
      containerWidth,
      containerHeight,
      leftMarginPx: 0,
      rightMarginPx: 0,
      canDockLeft: false,
      canDockRight: false,
      leftZoneWidth: 0,
      rightRailOffsetPx,
      rightMemoWidth: 220,
      topInsetPx,
      memoDockedTopPx,
      memoMaxDockedHeightPx
    }
  }

  const nominalColumnWidth = Math.min(containerWidth, maxWidthPx)
  const nominalSide = Math.max(0, (containerWidth - nominalColumnWidth) / 2)
  let leftMarginPx = nominalSide
  let rightMarginPx = nominalSide

  const measured = input.measuredColumnBounds
  if (measured && measured.right - measured.left >= 240) {
    leftMarginPx = Math.min(leftMarginPx, Math.max(0, measured.left))
    rightMarginPx = Math.min(rightMarginPx, Math.max(0, containerWidth - measured.right))
  }

  const canDockLeft = leftMarginPx >= CHAT_MARGIN_MIN_SIDE_WIDTH_PX
  const canDockRight = rightMarginPx >= CHAT_MARGIN_MIN_SIDE_WIDTH_PX
  const leftZoneWidth = canDockLeft
    ? Math.floor(Math.max(194, Math.min(380, leftMarginPx - CHAT_MARGIN_TRANSCRIPT_GAP_PX)))
    : 0
  const availableRightWidth = Math.floor(
    rightMarginPx - rightRailOffsetPx - CHAT_MARGIN_TRANSCRIPT_GAP_PX
  )
  const rightMemoWidth = canDockRight
    ? Math.min(236, Math.max(152, availableRightWidth))
    : Math.min(236, Math.max(196, Math.floor(containerWidth - 24)))

  return {
    containerWidth,
    containerHeight,
    leftMarginPx: Math.floor(leftMarginPx),
    rightMarginPx: Math.floor(rightMarginPx),
    canDockLeft,
    canDockRight,
    leftZoneWidth,
    rightRailOffsetPx,
    rightMemoWidth,
    topInsetPx,
    memoDockedTopPx,
    memoMaxDockedHeightPx
  }
}

export const CHAT_MARGIN_FLOATING_BOTTOM_MARGIN_PX = 16
export const CHAT_MARGIN_FLOATING_MIN_HEIGHT_PX = 160

export function clampFloatingMemoPosition(
  position: { left: number; top: number },
  cardSize: ChatMarginRectSize,
  containerSize: ChatMarginRectSize,
  topInsetPx = 8,
  bottomMarginPx = 8
): { left: number; top: number } {
  const minLeft = 8
  const maxLeft = Math.max(minLeft, Math.floor(containerSize.width - cardSize.width - 8))
  const minTop = Math.max(8, Math.floor(topInsetPx))
  const maxTop = Math.max(
    minTop,
    Math.floor(containerSize.height - cardSize.height - bottomMarginPx)
  )
  return {
    left: Math.round(Math.max(minLeft, Math.min(maxLeft, position.left))),
    top: Math.round(Math.max(minTop, Math.min(maxTop, position.top)))
  }
}

export function resolveFloatingMemoBox(args: {
  position: { left: number; top: number }
  cardWidth: number
  measuredHeight: number | null
  collapsed: boolean
  containerWidth: number
  containerHeight: number
  topInsetPx: number
}): { left: number; top: number; width: number; maxHeight: number | undefined } {
  const marginX = 8
  const bottomMargin = CHAT_MARGIN_FLOATING_BOTTOM_MARGIN_PX
  const safeContainerW = Math.max(0, Math.floor(args.containerWidth))
  const safeContainerH = Math.max(0, Math.floor(args.containerHeight))
  const minTop = Math.max(8, Math.floor(args.topInsetPx))
  const width = Math.max(
    Math.min(args.collapsed ? 96 : 152, Math.max(0, safeContainerW - marginX * 2)),
    Math.min(Math.round(args.cardWidth), Math.max(0, safeContainerW - marginX * 2))
  )
  const fullAvailableH = Math.max(0, safeContainerH - minTop - bottomMargin)
  const minUsableHeight = args.collapsed
    ? 36
    : Math.min(CHAT_MARGIN_FLOATING_MIN_HEIGHT_PX, Math.max(80, fullAvailableH))
  const rawMeasured =
    args.measuredHeight !== null && Number.isFinite(args.measuredHeight) && args.measuredHeight > 0
      ? Math.round(args.measuredHeight)
      : args.collapsed
        ? 36
        : minUsableHeight
  const effectiveHeight = args.collapsed
    ? Math.max(36, Math.min(rawMeasured, Math.max(36, fullAvailableH)))
    : Math.max(minUsableHeight, Math.min(rawMeasured, Math.max(minUsableHeight, fullAvailableH)))
  const clamped = clampFloatingMemoPosition(
    args.position,
    { width, height: effectiveHeight },
    { width: safeContainerW, height: safeContainerH },
    minTop,
    bottomMargin
  )
  const maxHeight = args.collapsed
    ? undefined
    : Math.max(minUsableHeight, Math.floor(safeContainerH - clamped.top - bottomMargin))
  return {
    left: clamped.left,
    top: clamped.top,
    width,
    maxHeight
  }
}

export function escapeCssAttributeValue(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value)
  }
  return value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')
}

export function measureActiveTabAnchorX(
  rootElement: HTMLElement | null,
  groupId: string | undefined,
  tabId: string | undefined,
  fallbackX: number
): number {
  if (!rootElement || !tabId || typeof document === 'undefined') {
    return fallbackX
  }
  const escapedTab = escapeCssAttributeValue(tabId)
  const stripSelector = groupId
    ? `[data-tab-group-strip-id="${escapeCssAttributeValue(groupId)}"]`
    : null
  const stripElement = stripSelector ? document.querySelector<HTMLElement>(stripSelector) : null
  const tabElement =
    stripElement?.querySelector<HTMLElement>(`[data-tab-id="${escapedTab}"]`) ??
    document.querySelector<HTMLElement>(`[data-tab-id="${escapedTab}"]`)
  if (!tabElement) {
    return fallbackX
  }
  const rootRect = rootElement.getBoundingClientRect()
  const tabRect = tabElement.getBoundingClientRect()
  if (rootRect.width <= 0 || tabRect.width <= 0) {
    return fallbackX
  }
  let centerClientX = tabRect.left + tabRect.width / 2
  const scroller = tabElement.closest<HTMLElement>('[data-tab-strip-scroller]')
  if (scroller) {
    const scrollerRect = scroller.getBoundingClientRect()
    if (scrollerRect.width > 0) {
      const minX = scrollerRect.left + Math.min(8, scrollerRect.width / 2)
      const maxX = scrollerRect.right - Math.min(8, scrollerRect.width / 2)
      centerClientX = Math.max(minX, Math.min(maxX, centerClientX))
    }
  }
  const relativeX = Math.round(centerClientX - rootRect.left)
  return Math.max(8, Math.min(Math.max(8, Math.round(rootRect.width) - 8), relativeX))
}
