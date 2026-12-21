import {
  CHAT_MARGIN_LEFT_PILL_WIDTH_PX,
  CHAT_MARGIN_PILL_EDGE_OFFSET_PX,
  CHAT_MARGIN_RIGHT_PILL_WIDTH_PX,
  DEFAULT_RETREATED_PILLS,
  resolveRetreatedPills,
  type ResolvedRetreatedPills
} from './chat-margins-header-pills'

export {
  CHAT_MARGIN_COMPACT_PILL_WIDTH_PX,
  CHAT_MARGIN_HEADER_CLEARANCE_PX,
  CHAT_MARGIN_HEADER_LEFT_DEFAULT_INSET_PX,
  CHAT_MARGIN_HEADER_PILL_HEIGHT_PX,
  CHAT_MARGIN_HEADER_PILL_TOP_PX,
  CHAT_MARGIN_HEADER_RIGHT_DEFAULT_RESERVE_PX,
  CHAT_MARGIN_LEFT_PILL_WIDTH_PX,
  CHAT_MARGIN_PILL_EDGE_OFFSET_PX,
  CHAT_MARGIN_RIGHT_PILL_WIDTH_PX
} from './chat-margins-header-pills'

export { escapeCssAttributeValue, measureActiveTabAnchorX } from './chat-margins-tab-anchor'

export const CHAT_MARGIN_MIN_SIDE_WIDTH_PX = 210
export const CHAT_MARGIN_RIGHT_RAIL_CLEARANCE_PX = 44
export const CHAT_MARGIN_NO_RAIL_OFFSET_PX = 20
export const CHAT_MARGIN_BOTTOM_TRIGGER_CLEARANCE_PX = 64
export const CHAT_MARGIN_TRANSCRIPT_GAP_PX = 12
export const CHAT_MARGIN_DOCKED_TOP_MIN_PX = 12
export const CHAT_MARGIN_DOCKED_GAP_PX = 8
export const CHAT_MARGIN_FALLBACK_CONTENT_MAX_WIDTH_REM = 46

export type ChatMarginPillPlacement = 'margin' | 'header' | 'footer'

export type ChatMarginMeasuredColumnBounds = { left: number; right: number }
export type ChatMarginHeaderSpan = { left: number; right: number }

export type ChatMarginGeometryInput = {
  containerWidth: number
  containerHeight: number
  contentMaxWidthCss: string | null | undefined
  rootFontSizePx?: number
  measuredColumnBounds?: ChatMarginMeasuredColumnBounds | null
  headerHeightPx?: number
  headerLeftInsetPx?: number
  headerRightInsetPx?: number
  headerLeftOccupiedEndPx?: number
  headerLeftBadgeBottomPx?: number
  headerCenterBannerBounds?: ChatMarginHeaderSpan | null
  headerCenterBannerBottomPx?: number
  headerRightOccupiedStartPx?: number
  findBarHeightPx?: number
  findBarBottomPx?: number
  findBarLeftPx?: number
  inFlowTopPx?: number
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
  treeDockedTopPx: number
  memoDockedTopPx: number
  memoMaxDockedHeightPx: number
} & ResolvedRetreatedPills

export type ChatMarginRectSize = { width: number; height: number }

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
  topInsetPx: CHAT_MARGIN_DOCKED_TOP_MIN_PX,
  treeDockedTopPx: CHAT_MARGIN_DOCKED_TOP_MIN_PX,
  memoDockedTopPx: CHAT_MARGIN_DOCKED_TOP_MIN_PX,
  memoMaxDockedHeightPx: 320,
  ...DEFAULT_RETREATED_PILLS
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
  const match = /^([0-9]+(?:\.[0-9]+)?)(rem|px)$/.exec(value)
  const parsed = match ? Number.parseFloat(match[1] ?? '') : Number.NaN
  if (!match || !Number.isFinite(parsed) || parsed <= 0) {
    return fallback
  }
  return match[2] === 'rem' ? parsed * safeRootFont : parsed
}

export function computeChatMarginLayout(input: ChatMarginGeometryInput): ChatMarginGeometry {
  const positivePx = (value: number | undefined): number =>
    typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
  const containerWidth = positivePx(input.containerWidth)
  const containerHeight = positivePx(input.containerHeight)
  if (containerWidth <= 0 || containerHeight <= 0) {
    return EMPTY_CHAT_MARGIN_GEOMETRY
  }

  const dockBelow = (bottomPx: number): number =>
    bottomPx > 0
      ? Math.max(CHAT_MARGIN_DOCKED_TOP_MIN_PX, Math.ceil(bottomPx) + CHAT_MARGIN_DOCKED_GAP_PX)
      : CHAT_MARGIN_DOCKED_TOP_MIN_PX
  const headerHeightPx = positivePx(input.headerHeightPx)
  const headerLeftBadgeBottomPx = positivePx(input.headerLeftBadgeBottomPx)
  const headerCenterBannerBottomPx = positivePx(input.headerCenterBannerBottomPx)
  const inFlowTopPx = positivePx(input.inFlowTopPx)
  const measuredFindBarBottomPx = positivePx(input.findBarBottomPx)
  const legacyFindBarHeightPx = positivePx(input.findBarHeightPx)
  const effectiveFindBarBottomPx =
    measuredFindBarBottomPx > 0
      ? measuredFindBarBottomPx
      : legacyFindBarHeightPx > 0
        ? headerHeightPx + legacyFindBarHeightPx
        : 0

  const topInsetPx = Math.max(
    CHAT_MARGIN_DOCKED_TOP_MIN_PX,
    Math.ceil(
      Math.max(
        headerHeightPx,
        headerLeftBadgeBottomPx,
        headerCenterBannerBottomPx,
        effectiveFindBarBottomPx,
        inFlowTopPx
      )
    )
  )
  const inFlowDockedTopPx = dockBelow(inFlowTopPx)
  const memoDockedTopPx = Math.max(dockBelow(effectiveFindBarBottomPx), inFlowDockedTopPx)
  const memoMaxDockedHeightPx = Math.max(
    140,
    Math.floor(containerHeight - memoDockedTopPx - CHAT_MARGIN_BOTTOM_TRIGGER_CLEARANCE_PX)
  )
  const hasRail = input.hasMessageRail ?? containerWidth >= 512
  const baseRight = hasRail ? CHAT_MARGIN_RIGHT_RAIL_CLEARANCE_PX : CHAT_MARGIN_NO_RAIL_OFFSET_PX
  const rightStart = positivePx(input.headerRightOccupiedStartPx)
  const actionsReserve =
    rightStart > 0 && rightStart < containerWidth
      ? Math.ceil(containerWidth - rightStart) + CHAT_MARGIN_DOCKED_GAP_PX
      : 0
  const rightRailOffsetPx = Math.max(baseRight, actionsReserve)

  const maxWidthPx = parseChatContentMaxWidthPx(input.contentMaxWidthCss, input.rootFontSizePx)
  let leftMarginPx = 0
  let rightMarginPx = 0
  if (maxWidthPx !== null) {
    const nominalSide = Math.max(0, (containerWidth - Math.min(containerWidth, maxWidthPx)) / 2)
    leftMarginPx = nominalSide
    rightMarginPx = nominalSide
    const measured = input.measuredColumnBounds
    if (measured && measured.right - measured.left >= 240) {
      leftMarginPx = Math.min(leftMarginPx, Math.max(0, measured.left))
      rightMarginPx = Math.min(rightMarginPx, Math.max(0, containerWidth - measured.right))
    }
  }

  const rightAvail = Math.floor(rightMarginPx - rightRailOffsetPx - CHAT_MARGIN_TRANSCRIPT_GAP_PX)
  const canDockLeft = maxWidthPx !== null && leftMarginPx >= CHAT_MARGIN_MIN_SIDE_WIDTH_PX
  const canDockRight =
    maxWidthPx !== null && rightMarginPx >= CHAT_MARGIN_MIN_SIDE_WIDTH_PX && rightAvail >= 152
  const leftZoneWidth = canDockLeft
    ? Math.floor(Math.max(194, Math.min(380, leftMarginPx - CHAT_MARGIN_TRANSCRIPT_GAP_PX)))
    : 0
  const rightMemoWidth =
    maxWidthPx === null
      ? 220
      : canDockRight
        ? Math.min(236, Math.max(152, rightAvail))
        : Math.min(236, Math.max(196, Math.floor(containerWidth - 24)))

  const flooredLeftMargin = Math.floor(leftMarginPx)
  const flooredRightMargin = Math.floor(rightMarginPx)
  const leftInMargin =
    flooredLeftMargin >=
    CHAT_MARGIN_PILL_EDGE_OFFSET_PX + CHAT_MARGIN_LEFT_PILL_WIDTH_PX + CHAT_MARGIN_TRANSCRIPT_GAP_PX
  const rightInMargin =
    flooredRightMargin >=
    rightRailOffsetPx + CHAT_MARGIN_RIGHT_PILL_WIDTH_PX + CHAT_MARGIN_TRANSCRIPT_GAP_PX
  const treeBadgeTopPx = Math.max(dockBelow(headerLeftBadgeBottomPx), inFlowDockedTopPx)
  const leftZoneWidthLimit = canDockLeft
    ? Math.min(176, Math.max(140, leftZoneWidth - CHAT_MARGIN_PILL_EDGE_OFFSET_PX))
    : leftInMargin
      ? Math.max(
          CHAT_MARGIN_LEFT_PILL_WIDTH_PX,
          Math.min(
            176,
            flooredLeftMargin - CHAT_MARGIN_PILL_EDGE_OFFSET_PX - CHAT_MARGIN_TRANSCRIPT_GAP_PX
          )
        )
      : CHAT_MARGIN_LEFT_PILL_WIDTH_PX
  const leftZoneRightEdge = CHAT_MARGIN_PILL_EDGE_OFFSET_PX + leftZoneWidthLimit
  const findBarOverlapsLeft =
    effectiveFindBarBottomPx > 0 &&
    typeof input.findBarLeftPx === 'number' &&
    Number.isFinite(input.findBarLeftPx) &&
    input.findBarLeftPx < leftZoneRightEdge + CHAT_MARGIN_DOCKED_GAP_PX
  const treeDockedTopPx = findBarOverlapsLeft
    ? Math.max(treeBadgeTopPx, memoDockedTopPx)
    : treeBadgeTopPx

  const pills = resolveRetreatedPills({
    input,
    containerWidth,
    containerHeight,
    topInsetPx,
    inFlowTopPx,
    treeDockedTopPx,
    memoDockedTopPx,
    rightRailOffsetPx,
    leftInMargin,
    rightInMargin,
    leftMarginEndPx: leftZoneRightEdge,
    rightDockedWidthPx: canDockRight ? rightMemoWidth : CHAT_MARGIN_RIGHT_PILL_WIDTH_PX
  })

  return {
    containerWidth,
    containerHeight,
    leftMarginPx: flooredLeftMargin,
    rightMarginPx: flooredRightMargin,
    canDockLeft,
    canDockRight,
    leftZoneWidth,
    rightRailOffsetPx,
    rightMemoWidth,
    topInsetPx,
    treeDockedTopPx,
    memoDockedTopPx,
    memoMaxDockedHeightPx,
    ...pills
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
  const bottomMargin = CHAT_MARGIN_FLOATING_BOTTOM_MARGIN_PX
  const safeContainerW = Math.max(0, Math.floor(args.containerWidth))
  const safeContainerH = Math.max(0, Math.floor(args.containerHeight))
  const minTop = Math.max(8, Math.floor(args.topInsetPx))
  const maxInnerW = Math.max(0, safeContainerW - 16)
  const width = Math.max(
    Math.min(args.collapsed ? 96 : 152, maxInnerW),
    Math.min(Math.round(args.cardWidth), maxInnerW)
  )
  const fullAvailableH = Math.max(0, safeContainerH - minTop - bottomMargin)
  const minUsableHeight = args.collapsed
    ? 36
    : Math.min(CHAT_MARGIN_FLOATING_MIN_HEIGHT_PX, Math.max(80, fullAvailableH))
  const rawMeasured =
    args.measuredHeight !== null && Number.isFinite(args.measuredHeight) && args.measuredHeight > 0
      ? Math.round(args.measuredHeight)
      : minUsableHeight
  const effectiveHeight = Math.max(
    minUsableHeight,
    Math.min(rawMeasured, Math.max(minUsableHeight, fullAvailableH))
  )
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
  return { left: clamped.left, top: clamped.top, width, maxHeight }
}
