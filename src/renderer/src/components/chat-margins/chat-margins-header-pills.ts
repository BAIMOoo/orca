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
const pickLeft = (s: ChatMarginHeaderSpan, w: number, pref: number): number =>
  Math.round(Math.max(s.left, Math.min(s.right - w, pref)))
const pickRightEnd = (s: ChatMarginHeaderSpan, w: number, pref: number): number =>
  Math.round(Math.min(s.right, Math.max(s.left + w, pref)))
const isFiniteNum = (v: number | undefined): v is number =>
  typeof v === 'number' && Number.isFinite(v)
const positivePx = (v: number | undefined): number => (isFiniteNum(v) && v > 0 ? v : 0)

export type ResolveRetreatedPillsArgs = {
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
  leftMarginEndPx?: number
  rightDockedWidthPx?: number
}

function parseBannerSpan(raw: ChatMarginHeaderSpan | null | undefined) {
  return raw && Number.isFinite(raw.left) && Number.isFinite(raw.right) && raw.right > raw.left
    ? {
        left: Math.floor(raw.left) - CHAT_MARGIN_HEADER_CLEARANCE_PX,
        right: Math.ceil(raw.right) + CHAT_MARGIN_HEADER_CLEARANCE_PX
      }
    : null
}

function splitSlotsByBanner(
  minLeft: number,
  maxRight: number,
  banner: ChatMarginHeaderSpan | null
) {
  if (!banner || banner.right <= minLeft || banner.left >= maxRight) {
    return maxRight > minLeft ? [{ left: minLeft, right: maxRight }] : []
  }
  const slots: ChatMarginHeaderSpan[] = []
  if (Math.min(maxRight, banner.left) > minLeft) {
    slots.push({ left: minLeft, right: Math.min(maxRight, banner.left) })
  }
  if (maxRight > Math.max(minLeft, banner.right)) {
    slots.push({ left: Math.max(minLeft, banner.right), right: maxRight })
  }
  return slots
}

function computeSlots(args: ResolveRetreatedPillsArgs, top: number, below: boolean) {
  const { input, containerWidth: cw, rightRailOffsetPx, leftInMargin, rightInMargin } = args
  const rightStart = input.headerRightOccupiedStartPx
  const hasRightStart = isFiniteNum(rightStart) && rightStart >= 0 && rightStart < cw
  const clear = CHAT_MARGIN_HEADER_CLEARANCE_PX
  const gap = CHAT_MARGIN_HEADER_COMFORT_GAP_PX
  let minLeft = gap
  let preferredLeft = CHAT_MARGIN_HEADER_LEFT_DEFAULT_INSET_PX
  let maxRight = Math.max(0, cw - gap)
  let preferredRight = Math.max(0, cw - CHAT_MARGIN_HEADER_LEFT_DEFAULT_INSET_PX)
  let banner: ChatMarginHeaderSpan | null
  let findBlockedBottom = 0

  if (!below) {
    const leftEnd = Math.min(cw, Math.ceil(positivePx(input.headerLeftOccupiedEndPx)))
    const legacyLeft = Math.min(cw, Math.ceil(positivePx(input.headerLeftInsetPx)))
    minLeft = leftEnd > 0 ? leftEnd + clear : legacyLeft || clear
    preferredLeft =
      leftEnd > 0 ? leftEnd + gap : legacyLeft || CHAT_MARGIN_HEADER_LEFT_DEFAULT_INSET_PX
    const legacyRight = Math.ceil(positivePx(input.headerRightInsetPx))
    maxRight = hasRightStart
      ? Math.max(0, Math.floor(rightStart) - clear)
      : Math.max(0, cw - (legacyRight || CHAT_MARGIN_HEADER_RIGHT_DEFAULT_RESERVE_PX))
    preferredRight = hasRightStart ? Math.max(0, Math.floor(rightStart) - gap) : maxRight
    banner = parseBannerSpan(input.headerCenterBannerBounds)
  } else {
    const clampLeft = (x: number): void => {
      const c = Math.ceil(x)
      minLeft = Math.max(minLeft, c + clear)
      preferredLeft = Math.max(preferredLeft, c + gap)
    }
    const clampRight = (x: number): void => {
      const f = Math.floor(x)
      maxRight = Math.min(maxRight, Math.max(0, f - clear))
      preferredRight = Math.min(preferredRight, Math.max(0, f - gap))
    }
    if (leftInMargin) {
      const end =
        positivePx(args.leftMarginEndPx) ||
        CHAT_MARGIN_PILL_EDGE_OFFSET_PX + CHAT_MARGIN_LEFT_PILL_WIDTH_PX
      clampLeft(Math.min(cw, end))
    } else if (positivePx(input.headerLeftBadgeBottomPx) > top) {
      const badgeEnd = Math.min(cw, Math.ceil(positivePx(input.headerLeftOccupiedEndPx)))
      if (badgeEnd > 0) {
        clampLeft(badgeEnd)
      }
    }
    const headerHeightPx = positivePx(input.headerHeightPx)
    if (rightInMargin) {
      const rightW = positivePx(args.rightDockedWidthPx) || CHAT_MARGIN_RIGHT_PILL_WIDTH_PX
      clampRight(Math.max(0, cw - rightRailOffsetPx - rightW))
    } else if (headerHeightPx > top && hasRightStart) {
      clampRight(rightStart)
    }
    const legacyFind = positivePx(input.findBarHeightPx)
    const findBottom =
      positivePx(input.findBarBottomPx) || (legacyFind > 0 ? headerHeightPx + legacyFind : 0)
    if (findBottom > top && isFiniteNum(input.findBarLeftPx) && input.findBarLeftPx < cw) {
      clampRight(input.findBarLeftPx)
      findBlockedBottom = findBottom
    }
    banner =
      positivePx(input.headerCenterBannerBottomPx) > top
        ? parseBannerSpan(input.headerCenterBannerBounds)
        : null
  }
  const slots = splitSlotsByBanner(minLeft, maxRight, banner)
  return { slots, banner, preferredLeft, preferredRight, findBlockedBottom }
}

export function resolveRetreatedPills(args: ResolveRetreatedPillsArgs): ResolvedRetreatedPills {
  const { containerWidth, containerHeight, topInsetPx, inFlowTopPx, rightRailOffsetPx } = args
  const { leftInMargin, rightInMargin } = args
  const leftW = CHAT_MARGIN_LEFT_PILL_WIDTH_PX
  const rightW = CHAT_MARGIN_RIGHT_PILL_WIDTH_PX
  const compactW = CHAT_MARGIN_COMPACT_PILL_WIDTH_PX
  const marginLeft = {
    leftPillPlacement: 'margin' as const,
    leftPillCompact: false,
    leftPillWidthPx: leftW,
    leftPillLeftPx: CHAT_MARGIN_PILL_EDGE_OFFSET_PX,
    leftPillTopPx: args.treeDockedTopPx
  }
  const marginRight = {
    rightPillPlacement: 'margin' as const,
    rightPillCompact: false,
    rightPillWidthPx: rightW,
    rightPillRightPx: rightRailOffsetPx,
    rightPillTopPx: args.memoDockedTopPx
  }
  if (leftInMargin && rightInMargin) {
    return { ...marginLeft, ...marginRight }
  }

  // When an in-flow top banner intersects top=6, park pills below it (or below FindBar if squeezed; footer only as last resort).
  const hasBanner = inFlowTopPx > CHAT_MARGIN_HEADER_PILL_TOP_PX
  const gap = CHAT_MARGIN_HEADER_COMFORT_GAP_PX
  const compactPairW = compactW * 2 + CHAT_MARGIN_HEADER_COMPACT_GAP_PX
  let pillRowTopPx = hasBanner ? Math.ceil(inFlowTopPx) + gap : CHAT_MARGIN_HEADER_PILL_TOP_PX
  let row = computeSlots(args, pillRowTopPx, hasBanner)
  const fits = (s: ChatMarginHeaderSpan[]): boolean =>
    leftInMargin || rightInMargin
      ? s.some((x) => slotWidth(x) >= compactW)
      : (s.length >= 2 && slotWidth(s[0]!) >= compactW && slotWidth(s.at(-1)!) >= compactW) ||
        s.some((x) => slotWidth(x) >= compactPairW)
  // Keep below-FindBar pills above the ~80px bottom composer/workspace strip.
  if (row.findBlockedBottom > 0 && !fits(row.slots)) {
    const belowTop = Math.max(pillRowTopPx, Math.ceil(row.findBlockedBottom) + gap)
    if (belowTop + CHAT_MARGIN_HEADER_PILL_HEIGHT_PX <= containerHeight - 80) {
      const nextRow = computeSlots(args, belowTop, true)
      if (fits(nextRow.slots)) {
        pillRowTopPx = belowTop
        row = nextRow
      }
    }
  }
  const { slots, banner, preferredLeft, preferredRight } = row
  const footerTop = Math.max(topInsetPx, Math.floor(containerHeight - 30))
  const toRightOffset = (endX: number): number => Math.max(0, Math.round(containerWidth - endX))
  const headerPill = (
    leftX: number,
    rightEndX: number,
    compact: boolean,
    placement: ChatMarginPillPlacement = 'header',
    top = pillRowTopPx
  ): ResolvedRetreatedPills => ({
    leftPillPlacement: placement,
    leftPillCompact: compact,
    leftPillWidthPx: compact ? compactW : leftW,
    leftPillLeftPx: leftX,
    leftPillTopPx: top,
    rightPillPlacement: placement,
    rightPillCompact: compact,
    rightPillWidthPx: compact ? compactW : rightW,
    rightPillRightPx: toRightOffset(rightEndX),
    rightPillTopPx: top
  })

  if (!leftInMargin && !rightInMargin) {
    const firstSlot = slots.at(0)
    const lastSlot = slots.at(-1)
    const hasPair = slots.length >= 2 && firstSlot !== undefined && lastSlot !== undefined
    // Tier 1: both full text pills in collision-free header slot(s).
    if (hasPair && slotWidth(firstSlot) >= leftW && slotWidth(lastSlot) >= rightW) {
      return headerPill(
        pickLeft(firstSlot, leftW, preferredLeft),
        pickRightEnd(lastSlot, rightW, preferredRight),
        false
      )
    }
    if (slots.length === 1 && firstSlot) {
      const comfortLeft = Math.max(firstSlot.left, preferredLeft)
      const comfortRight = Math.min(firstSlot.right, preferredRight)
      if (comfortRight - comfortLeft >= leftW + CHAT_MARGIN_HEADER_PILL_GAP_PX + rightW) {
        return headerPill(Math.round(comfortLeft), comfortRight, false)
      }
    }

    // Tier 2: both compact 24x24 icon triggers in collision-free header slot(s).
    if (hasPair && slotWidth(firstSlot) >= compactW && slotWidth(lastSlot) >= compactW) {
      return headerPill(
        pickLeft(firstSlot, compactW, preferredLeft),
        pickRightEnd(lastSlot, compactW, preferredRight),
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
        leftX = pickLeft(widest, compactW, preferredLeft)
        rightEndX = pickRightEnd(widest, compactW, preferredRight)
        if (leftX + compactW + CHAT_MARGIN_HEADER_COMPACT_GAP_PX > rightEndX - compactW) {
          leftX = Math.round(widest.left)
          rightEndX = Math.round(widest.right)
        }
      } else if (banner && widest.right <= banner.left) {
        leftX = pickLeft(widest, compactPairW, Math.max(widest.left, 8))
        rightEndX = leftX + compactPairW
      } else {
        rightEndX = pickRightEnd(widest, compactPairW, preferredRight)
        leftX = rightEndX - compactPairW
      }
      return headerPill(leftX, rightEndX, true)
    }

    // Tier 3: cannot fit two 24x24 icons without colliding; fall back to bottom-left corner.
    const fallbackLeftX = Math.max(4, Math.round(Math.min(containerWidth - compactPairW - 4, 8)))
    return headerPill(fallbackLeftX, fallbackLeftX + compactPairW, true, 'footer', footerTop)
  }

  if (!leftInMargin) {
    const fullSlot = slots.find((slot) => slotWidth(slot) >= leftW)
    const compactSlot = fullSlot ?? slots.find((slot) => slotWidth(slot) >= compactW)
    const width = fullSlot ? leftW : compactW
    return {
      leftPillPlacement: compactSlot ? 'header' : 'footer',
      leftPillCompact: !fullSlot,
      leftPillWidthPx: width,
      leftPillLeftPx: compactSlot ? pickLeft(compactSlot, width, preferredLeft) : 8,
      leftPillTopPx: compactSlot ? pillRowTopPx : footerTop,
      ...marginRight
    }
  }

  const fullRight = slots.findLast((slot) => slotWidth(slot) >= rightW)
  const compactRight = fullRight ?? slots.findLast((slot) => slotWidth(slot) >= compactW)
  const width = fullRight ? rightW : compactW
  return {
    ...marginLeft,
    rightPillPlacement: compactRight ? 'header' : 'footer',
    rightPillCompact: !fullRight,
    rightPillWidthPx: width,
    rightPillRightPx: toRightOffset(
      compactRight
        ? pickRightEnd(compactRight, width, preferredRight)
        : Math.min(containerWidth - 4, 8 + compactW)
    ),
    rightPillTopPx: compactRight ? pillRowTopPx : footerTop
  }
}
