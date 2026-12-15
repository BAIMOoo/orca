// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import {
  CHAT_MARGIN_MIN_SIDE_WIDTH_PX,
  CHAT_MARGIN_RIGHT_RAIL_CLEARANCE_PX,
  clampFloatingMemoPosition,
  computeChatMarginLayout,
  measureActiveTabAnchorX,
  parseChatContentMaxWidthPx
} from './chat-margins-geometry'

describe('chat-margins-geometry', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('retreats panels when side margin falls below minimum threshold', () => {
    // Wide screen with normal 46rem (736px) column: (1440 - 736) / 2 = 352px >= 210px.
    const wide = computeChatMarginLayout({
      containerWidth: 1440,
      containerHeight: 900,
      contentMaxWidthCss: '46rem',
      rootFontSizePx: 16,
      headerHeightPx: 36,
      findBarHeightPx: 0,
      hasMessageRail: true
    })
    expect(wide.canDockLeft).toBe(true)
    expect(wide.canDockRight).toBe(true)
    expect(wide.leftMarginPx).toBe(352)
    expect(wide.rightMarginPx).toBe(352)
    expect(wide.rightRailOffsetPx).toBeGreaterThanOrEqual(40)
    expect(wide.rightRailOffsetPx).toBe(CHAT_MARGIN_RIGHT_RAIL_CLEARANCE_PX)
    expect(wide.rightRailOffsetPx + wide.rightMemoWidth).toBeLessThanOrEqual(
      wide.rightMarginPx - 10
    )
    expect(wide.leftZoneWidth).toBeLessThanOrEqual(wide.leftMarginPx - 12)

    // Narrow / split screen: (1080 - 736) / 2 = 172px < 210px -> both margins retreat.
    const narrow = computeChatMarginLayout({
      containerWidth: 1080,
      containerHeight: 900,
      contentMaxWidthCss: '46rem',
      rootFontSizePx: 16
    })
    expect(narrow.leftMarginPx).toBeLessThan(CHAT_MARGIN_MIN_SIDE_WIDTH_PX)
    expect(narrow.canDockLeft).toBe(false)
    expect(narrow.canDockRight).toBe(false)
    expect(narrow.leftZoneWidth).toBe(0)

    // Full width (`--chat-content-max-width: none`): retreats even on ultrawide screens.
    const fullWidth = computeChatMarginLayout({
      containerWidth: 2560,
      containerHeight: 1200,
      contentMaxWidthCss: 'none',
      rootFontSizePx: 16
    })
    expect(parseChatContentMaxWidthPx('none')).toBeNull()
    expect(fullWidth.leftMarginPx).toBe(0)
    expect(fullWidth.rightMarginPx).toBe(0)
    expect(fullWidth.canDockLeft).toBe(false)
    expect(fullWidth.canDockRight).toBe(false)

    // Asymmetric measured transcript column shrinks available side space without overlapping text.
    const squeezedRight = computeChatMarginLayout({
      containerWidth: 1440,
      containerHeight: 900,
      contentMaxWidthCss: '46rem',
      measuredColumnBounds: { left: 320, right: 1280 }
    })
    expect(squeezedRight.canDockLeft).toBe(true)
    expect(squeezedRight.canDockRight).toBe(false)
  })

  it('clears header bar, find bar, and clamps floating memo inside viewport bounds', () => {
    const withFind = computeChatMarginLayout({
      containerWidth: 1440,
      containerHeight: 800,
      contentMaxWidthCss: '46rem',
      headerHeightPx: 40,
      findBarHeightPx: 38
    })
    expect(withFind.topInsetPx).toBe(78)
    expect(withFind.memoDockedTopPx).toBe(86)

    const clampedLow = clampFloatingMemoPosition(
      { left: -200, top: -50 },
      { width: 220, height: 180 },
      { width: 1200, height: 700 },
      44
    )
    expect(clampedLow).toEqual({ left: 8, top: 44 })

    const clampedHigh = clampFloatingMemoPosition(
      { left: 9999, top: 9999 },
      { width: 220, height: 180 },
      { width: 1200, height: 700 },
      44
    )
    expect(clampedHigh).toEqual({ left: 972, top: 512 })
  })

  it('measures active tab anchor X from existing TabBar data attributes without modifying TabBar', () => {
    const strip = document.createElement('div')
    strip.dataset.tabGroupStripId = 'group-1'
    const tab = document.createElement('button')
    tab.dataset.tabId = 'tab-active'
    strip.appendChild(tab)
    const root = document.createElement('div')
    document.body.append(strip, root)

    const makeRect = (left: number, top: number, width: number, height: number): DOMRect => ({
      x: left,
      y: top,
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
      toJSON: () => ({ left, top, width, height })
    })

    root.getBoundingClientRect = () => makeRect(200, 40, 1200, 800)
    tab.getBoundingClientRect = () => makeRect(260, 0, 120, 38)

    // Tab center is 260 + 60 = 320; relative to root.left (200) -> 120.
    expect(measureActiveTabAnchorX(root, 'group-1', 'tab-active', 74)).toBe(120)
    expect(measureActiveTabAnchorX(root, 'group-1', 'missing-tab', 74)).toBe(74)
  })
})
