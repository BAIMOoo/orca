import type {
  ChatMarginGeometryInput,
  ChatMarginHeaderSpan,
  ChatMarginPillPlacement
} from './chat-margins-geometry'

export const CHAT_MARGIN_PILL_EDGE_OFFSET_PX = 12
export const CHAT_MARGIN_LEFT_PILL_WIDTH_PX = 76
export const CHAT_MARGIN_RIGHT_PILL_WIDTH_PX = 64
export const CHAT_MARGIN_COMPACT_PILL_WIDTH_PX = 24
export const CHAT_MARGIN_HEADER_PILL_TOP_PX = 6
export const CHAT_MARGIN_HEADER_PILL_HEIGHT_PX = 24
export const CHAT_MARGIN_HEADER_LEFT_DEFAULT_INSET_PX = 12
export const CHAT_MARGIN_HEADER_RIGHT_DEFAULT_RESERVE_PX = 104
export const CHAT_MARGIN_HEADER_CLEARANCE_PX = 4
const CHAT_MARGIN_HEADER_COMFORT_GAP_PX = 8
const CHAT_MARGIN_HEADER_PILL_GAP_PX = 6
const CHAT_MARGIN_HEADER_COMPACT_GAP_PX = 4

export type ResolvedRetreatedPills = {
  leftPillPlacement: ChatMarginPillPlacement
  leftPillCompact: boolean
  leftPillWidthPx: number
  leftPillLeftPx: number
  leftPillTopPx: number
  rightPillPlacement: ChatMarginPillPlacement
  rightPillCompact: boolean
  rightPillWidthPx: number
  rightPillRightPx: number
  rightPillTopPx: number
}

export const DEFAULT_RETREATED_PILLS: ResolvedRetreatedPills = {
  leftPillPlacement: 'header',
  leftPillCompact: false,
  leftPillWidthPx: CHAT_MARGIN_LEFT_PILL_WIDTH_PX,
  leftPillLeftPx: CHAT_MARGIN_HEADER_LEFT_DEFAULT_INSET_PX,
  leftPillTopPx: CHAT_MARGIN_HEADER_PILL_TOP_PX,
  rightPillPlacement: 'header',
  rightPillCompact: false,
  rightPillWidthPx: CHAT_MARGIN_RIGHT_PILL_WIDTH_PX,
  rightPillRightPx: CHAT_MARGIN_HEADER_RIGHT_DEFAULT_RESERVE_PX,
  rightPillTopPx: CHAT_MARGIN_HEADER_PILL_TOP_PX
}

const slotWidth = (slot: ChatMarginHeaderSpan): number => slot.right - slot.left

const pickLeftInSlot = (
  slot: ChatMarginHeaderSpan,
  width: number,
  preferredStart: number
): number => Math.round(Math.max(slot.left, Math.min(slot.right - width, preferredStart)))

const pickRightEndInSlot = (
  slot: ChatMarginHeaderSpan,
  width: number,
  preferredEnd: number
): number => Math.round(Math.min(slot.right, Math.max(slot.left + width, preferredEnd)))

function computeFreeHeaderSlots(
  input: ChatMarginGeometryInput,
  containerWidth: number
): {
  slots: ChatMarginHeaderSpan[]
  banner: ChatMarginHeaderSpan | null
  preferredLeft: number
  preferredRight: number
} {
  const leftOccupiedEnd =
    typeof input.headerLeftOccupiedEndPx === 'number' &&
    Number.isFinite(input.headerLeftOccupiedEndPx) &&
    input.headerLeftOccupiedEndPx > 0
      ? Math.min(containerWidth, Math.ceil(input.headerLeftOccupiedEndPx))
      : 0
  const legacyLeftInset =
    typeof input.headerLeftInsetPx === 'number' &&
    Number.isFinite(input.headerLeftInsetPx) &&
    input.headerLeftInsetPx > 0
      ? Math.min(containerWidth, Math.ceil(input.headerLeftInsetPx))
      : 0
  const minLeft =
    leftOccupiedEnd > 0
      ? leftOccupiedEnd + CHAT_MARGIN_HEADER_CLEARANCE_PX
      : legacyLeftInset > 0
        ? legacyLeftInset
        : CHAT_MARGIN_HEADER_CLEARANCE_PX
  const preferredLeft =
    leftOccupiedEnd > 0
      ? leftOccupiedEnd + CHAT_MARGIN_HEADER_COMFORT_GAP_PX
      : legacyLeftInset > 0
        ? legacyLeftInset
        : CHAT_MARGIN_HEADER_LEFT_DEFAULT_INSET_PX

  const hasMeasuredRightStart =
    typeof input.headerRightOccupiedStartPx === 'number' &&
    Number.isFinite(input.headerRightOccupiedStartPx) &&
    input.headerRightOccupiedStartPx >= 0 &&
    input.headerRightOccupiedStartPx < containerWidth
  const legacyRightInset =
    typeof input.headerRightInsetPx === 'number' &&
    Number.isFinite(input.headerRightInsetPx) &&
    input.headerRightInsetPx > 0
      ? Math.ceil(input.headerRightInsetPx)
      : 0
  const maxRight = hasMeasuredRightStart
    ? Math.max(0, Math.floor(input.headerRightOccupiedStartPx!) - CHAT_MARGIN_HEADER_CLEARANCE_PX)
    : legacyRightInset > 0
      ? Math.max(0, containerWidth - legacyRightInset)
      : Math.max(0, containerWidth - CHAT_MARGIN_HEADER_RIGHT_DEFAULT_RESERVE_PX)
  const preferredRight = hasMeasuredRightStart
    ? Math.max(0, Math.floor(input.headerRightOccupiedStartPx!) - CHAT_MARGIN_HEADER_COMFORT_GAP_PX)
    : maxRight

  const rawBanner = input.headerCenterBannerBounds
  const banner =
    rawBanner &&
    Number.isFinite(rawBanner.left) &&
    Number.isFinite(rawBanner.right) &&
    rawBanner.right > rawBanner.left
      ? {
          left: Math.floor(rawBanner.left) - CHAT_MARGIN_HEADER_CLEARANCE_PX,
          right: Math.ceil(rawBanner.right) + CHAT_MARGIN_HEADER_CLEARANCE_PX
        }
      : null

  const slots: ChatMarginHeaderSpan[] = []
  if (!banner || banner.right <= minLeft || banner.left >= maxRight) {
    if (maxRight > minLeft) {
      slots.push({ left: minLeft, right: maxRight })
    }
  } else {
    const leftSlotEnd = Math.min(maxRight, banner.left)
    if (leftSlotEnd > minLeft) {
      slots.push({ left: minLeft, right: leftSlotEnd })
    }
    const rightSlotStart = Math.max(minLeft, banner.right)
    if (maxRight > rightSlotStart) {
      slots.push({ left: rightSlotStart, right: maxRight })
    }
  }
  return { slots, banner, preferredLeft, preferredRight }
}

export function resolveRetreatedPills(args: {
  input: ChatMarginGeometryInput
  containerWidth: number
  containerHeight: number
  topInsetPx: number
  inFlowTopPx: number
  treeDockedTopPx: number
  memoDockedTopPx: number
  rightRailOffsetPx: number
  leftInMargin: boolean
  rightInMargin: boolean
}): ResolvedRetreatedPills {
  const {
    input,
    containerWidth,
    containerHeight,
    topInsetPx,
    inFlowTopPx,
    treeDockedTopPx,
    memoDockedTopPx,
    rightRailOffsetPx,
    leftInMargin,
    rightInMargin
  } = args
  const marginLeft = {
    leftPillPlacement: 'margin' as const,
    leftPillCompact: false,
    leftPillWidthPx: CHAT_MARGIN_LEFT_PILL_WIDTH_PX,
    leftPillLeftPx: CHAT_MARGIN_PILL_EDGE_OFFSET_PX,
    leftPillTopPx: treeDockedTopPx
  }
  const marginRight = {
    rightPillPlacement: 'margin' as const,
    rightPillCompact: false,
    rightPillWidthPx: CHAT_MARGIN_RIGHT_PILL_WIDTH_PX,
    rightPillRightPx: rightRailOffsetPx,
    rightPillTopPx: memoDockedTopPx
  }
  if (leftInMargin && rightInMargin) {
    return { ...marginLeft, ...marginRight }
  }

  // A full-width in-flow top banner spans the top=6..30 header pill row, so header placement must yield to footer.
  const { slots, banner, preferredLeft, preferredRight } =
    inFlowTopPx > CHAT_MARGIN_HEADER_PILL_TOP_PX
      ? { slots: [], banner: null, preferredLeft: 0, preferredRight: 0 }
      : computeFreeHeaderSlots(input, containerWidth)
  const footerTop = Math.max(topInsetPx, Math.floor(containerHeight - 30))
  const toRightOffset = (endX: number): number => Math.max(0, Math.round(containerWidth - endX))
  const compactW = CHAT_MARGIN_COMPACT_PILL_WIDTH_PX
  const headerPill = (
    leftX: number,
    rightEndX: number,
    compact: boolean,
    placement: ChatMarginPillPlacement = 'header',
    top = CHAT_MARGIN_HEADER_PILL_TOP_PX
  ): ResolvedRetreatedPills => ({
    leftPillPlacement: placement,
    leftPillCompact: compact,
    leftPillWidthPx: compact ? compactW : CHAT_MARGIN_LEFT_PILL_WIDTH_PX,
    leftPillLeftPx: leftX,
    leftPillTopPx: top,
    rightPillPlacement: placement,
    rightPillCompact: compact,
    rightPillWidthPx: compact ? compactW : CHAT_MARGIN_RIGHT_PILL_WIDTH_PX,
    rightPillRightPx: toRightOffset(rightEndX),
    rightPillTopPx: top
  })

  if (!leftInMargin && !rightInMargin) {
    const firstSlot = slots.at(0)
    const lastSlot = slots.at(-1)
    // Tier 1: both full text pills in collision-free header slot(s).
    if (
      slots.length >= 2 &&
      firstSlot &&
      lastSlot &&
      slotWidth(firstSlot) >= CHAT_MARGIN_LEFT_PILL_WIDTH_PX &&
      slotWidth(lastSlot) >= CHAT_MARGIN_RIGHT_PILL_WIDTH_PX
    ) {
      return headerPill(
        pickLeftInSlot(firstSlot, CHAT_MARGIN_LEFT_PILL_WIDTH_PX, preferredLeft),
        pickRightEndInSlot(lastSlot, CHAT_MARGIN_RIGHT_PILL_WIDTH_PX, preferredRight),
        false
      )
    }
    if (slots.length === 1 && firstSlot) {
      const comfortLeft = Math.max(firstSlot.left, preferredLeft)
      const comfortRight = Math.min(firstSlot.right, preferredRight)
      const fullNeeded =
        CHAT_MARGIN_LEFT_PILL_WIDTH_PX +
        CHAT_MARGIN_HEADER_PILL_GAP_PX +
        CHAT_MARGIN_RIGHT_PILL_WIDTH_PX
      if (comfortRight - comfortLeft >= fullNeeded) {
        return headerPill(Math.round(comfortLeft), comfortRight, false)
      }
    }

    // Tier 2: both compact 24x24 icon triggers in collision-free header slot(s).
    const compactPairW = compactW * 2 + CHAT_MARGIN_HEADER_COMPACT_GAP_PX
    if (
      slots.length >= 2 &&
      firstSlot &&
      lastSlot &&
      slotWidth(firstSlot) >= compactW &&
      slotWidth(lastSlot) >= compactW
    ) {
      return headerPill(
        pickLeftInSlot(firstSlot, compactW, preferredLeft),
        pickRightEndInSlot(lastSlot, compactW, preferredRight),
        true
      )
    }
    const widest = slots.reduce<ChatMarginHeaderSpan | null>(
      (best, candidate) => (!best || slotWidth(candidate) > slotWidth(best) ? candidate : best),
      null
    )
    if (widest && slotWidth(widest) >= compactPairW) {
      let leftX: number
      let rightEndX: number
      if (slots.length === 1 && !banner) {
        leftX = pickLeftInSlot(widest, compactW, preferredLeft)
        rightEndX = pickRightEndInSlot(widest, compactW, preferredRight)
        if (leftX + compactW + CHAT_MARGIN_HEADER_COMPACT_GAP_PX > rightEndX - compactW) {
          leftX = Math.round(widest.left)
          rightEndX = Math.round(widest.right)
        }
      } else if (banner && widest.right <= banner.left) {
        leftX = pickLeftInSlot(widest, compactPairW, Math.max(widest.left, 8))
        rightEndX = leftX + compactPairW
      } else {
        rightEndX = pickRightEndInSlot(widest, compactPairW, preferredRight)
        leftX = rightEndX - compactPairW
      }
      return headerPill(leftX, rightEndX, true)
    }

    // Tier 3: header cannot fit two 24x24 icons without colliding; fall back to bottom-left corner.
    const fallbackLeftX = Math.max(4, Math.round(Math.min(containerWidth - compactPairW - 4, 8)))
    return headerPill(fallbackLeftX, fallbackLeftX + compactPairW, true, 'footer', footerTop)
  }

  if (!leftInMargin) {
    const fullSlot = slots.find((slot) => slotWidth(slot) >= CHAT_MARGIN_LEFT_PILL_WIDTH_PX)
    const compactSlot = fullSlot ?? slots.find((slot) => slotWidth(slot) >= compactW)
    const compact = !fullSlot
    const width = compact ? compactW : CHAT_MARGIN_LEFT_PILL_WIDTH_PX
    return {
      leftPillPlacement: compactSlot ? 'header' : 'footer',
      leftPillCompact: compact,
      leftPillWidthPx: width,
      leftPillLeftPx: compactSlot ? pickLeftInSlot(compactSlot, width, preferredLeft) : 8,
      leftPillTopPx: compactSlot ? CHAT_MARGIN_HEADER_PILL_TOP_PX : footerTop,
      ...marginRight
    }
  }

  const fullRightSlot = slots.findLast((slot) => slotWidth(slot) >= CHAT_MARGIN_RIGHT_PILL_WIDTH_PX)
  const compactRightSlot = fullRightSlot ?? slots.findLast((slot) => slotWidth(slot) >= compactW)
  const compact = !fullRightSlot
  const width = compact ? compactW : CHAT_MARGIN_RIGHT_PILL_WIDTH_PX
  return {
    ...marginLeft,
    rightPillPlacement: compactRightSlot ? 'header' : 'footer',
    rightPillCompact: compact,
    rightPillWidthPx: width,
    rightPillRightPx: toRightOffset(
      compactRightSlot
        ? pickRightEndInSlot(compactRightSlot, width, preferredRight)
        : Math.min(containerWidth - 4, 8 + compactW)
    ),
    rightPillTopPx: compactRightSlot ? CHAT_MARGIN_HEADER_PILL_TOP_PX : footerTop
  }
}
