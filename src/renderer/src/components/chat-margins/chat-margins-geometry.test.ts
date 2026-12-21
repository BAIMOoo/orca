// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CHAT_MARGIN_COMPACT_PILL_WIDTH_PX,
  CHAT_MARGIN_HEADER_CLEARANCE_PX,
  CHAT_MARGIN_HEADER_PILL_HEIGHT_PX,
  CHAT_MARGIN_LEFT_PILL_WIDTH_PX,
  CHAT_MARGIN_MIN_SIDE_WIDTH_PX,
  CHAT_MARGIN_RIGHT_PILL_WIDTH_PX,
  CHAT_MARGIN_RIGHT_RAIL_CLEARANCE_PX,
  clampFloatingMemoPosition,
  computeChatMarginLayout,
  measureActiveTabAnchorX,
  parseChatContentMaxWidthPx,
  resolveFloatingMemoBox
} from './chat-margins-geometry'
import { makeRect } from './chat-margins-anchor-gap.test-fixture'
import { getChatMarginsCopy } from './chat-margins-i18n'
import { SessionMemoPanel } from './SessionMemoPanel'
import { SessionTreePanel } from './SessionTreePanel'
import { readMeasuredChatMarginGeometry } from './use-chat-margin-geometry'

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

    root.getBoundingClientRect = () => makeRect(200, 40, 1200, 800)
    tab.getBoundingClientRect = () => makeRect(260, 0, 120, 38)

    // Tab center is 260 + 60 = 320; relative to root.left (200) -> 120.
    expect(measureActiveTabAnchorX(root, 'group-1', 'tab-active', 74)).toBe(120)
    expect(measureActiveTabAnchorX(root, 'group-1', 'missing-tab', 74)).toBe(74)
  })

  it('clamps floating memo to measured height and computes dynamic maxHeight without clipping bottom input (B4)', () => {
    // Repro: 1160x700 stage, short memo dragged to y=490, then grows into long memo.
    const shortAtBottom = resolveFloatingMemoBox({
      position: { left: 600, top: 490 },
      cardWidth: 212,
      measuredHeight: 150,
      collapsed: false,
      containerWidth: 1160,
      containerHeight: 700,
      topInsetPx: 46
    })
    expect(shortAtBottom.top).toBe(490)
    expect(shortAtBottom.maxHeight).toBe(194)
    expect(shortAtBottom.top + (shortAtBottom.maxHeight ?? 0)).toBeLessThanOrEqual(700 - 16)

    // Tall card dragged down is clamped upward using its real measured height.
    const tallCard = resolveFloatingMemoBox({
      position: { left: 600, top: 490 },
      cardWidth: 212,
      measuredHeight: 360,
      collapsed: false,
      containerWidth: 1160,
      containerHeight: 700,
      topInsetPx: 46
    })
    expect(tallCard.top).toBe(324)
    expect(tallCard.maxHeight).toBe(360)
    expect(tallCard.top + (tallCard.maxHeight ?? 0)).toBeLessThanOrEqual(700 - 16)

    // Narrow / short split pane clamps to real stage bounds rather than a hardcoded minimum.
    const narrowStage = resolveFloatingMemoBox({
      position: { left: 500, top: 500 },
      cardWidth: 236,
      measuredHeight: 210,
      collapsed: false,
      containerWidth: 220,
      containerHeight: 240,
      topInsetPx: 38
    })
    expect(narrowStage.left + narrowStage.width).toBeLessThanOrEqual(220 - 8)
    expect(narrowStage.top + (narrowStage.maxHeight ?? 0)).toBeLessThanOrEqual(240 - 16)
  })

  it('meets WCAG AA (>= 4.5:1) contrast in dark and light tokens and wraps /clear and overview headers (B5/B6/B7)', () => {
    const css = readFileSync(resolve(__dirname, 'chat-margins.css'), 'utf8')
    const darkBlock = css.match(/\.orca-cm-layer\s*\{([\s\S]*?)\n\}/)?.[1] ?? ''
    const lightBlock = css.match(/\.orca-cm-layer\.is-light\s*\{([\s\S]*?)\n\}/)?.[1] ?? ''

    const readHex = (block: string, token: string): string => {
      const match = block.match(new RegExp(`${token}:\\s*(#[0-9a-fA-F]{6})`))
      expect(match?.[1], `expected hex token ${token}`).toBeTruthy()
      return match![1]!
    }
    const linear = (channel: number): number => {
      const c = channel / 255
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    }
    const luminance = (hex: string): number => {
      const value = Number.parseInt(hex.slice(1), 16)
      return (
        0.2126 * linear((value >> 16) & 255) +
        0.7152 * linear((value >> 8) & 255) +
        0.0722 * linear(value & 255)
      )
    }
    const contrast = (fg: string, bg: string): number => {
      const l1 = luminance(fg)
      const l2 = luminance(bg)
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
    }

    const darkTokens = ['--k-ink', '--k-ink-2', '--k-ink-3', '--k-accent', '--k-amber', '--k-red']
    for (const token of darkTokens) {
      const fg = readHex(darkBlock, token)
      for (const bg of ['#161616', '#18181b', '#222227']) {
        expect(contrast(fg, bg), `dark ${token} (${fg}) on ${bg}`).toBeGreaterThanOrEqual(4.5)
      }
    }

    const lightTokens = ['--k-ink', '--k-ink-2', '--k-ink-3', '--k-accent', '--k-amber', '--k-red']
    for (const token of lightTokens) {
      const fg = readHex(lightBlock, token)
      for (const bg of ['#ffffff', '#fcfbf8', '#efece4']) {
        expect(contrast(fg, bg), `light ${token} (${fg}) on ${bg}`).toBeGreaterThanOrEqual(4.5)
      }
    }

    const darkTreeTokens = [
      '--k-tree-needs',
      '--k-tree-failed',
      '--k-tree-working',
      '--k-tree-done',
      '--k-tree-settled',
      '--k-tree-idle'
    ]
    for (const token of darkTreeTokens) {
      const fg = readHex(darkBlock, token)
      for (const bg of ['#25262d', '#262830', '#2c2d36']) {
        expect(contrast(fg, bg), `dark ${token} (${fg}) on ${bg}`).toBeGreaterThanOrEqual(4.5)
      }
    }

    const lightTreeTokens = [
      '--k-tree-needs',
      '--k-tree-failed',
      '--k-tree-working',
      '--k-tree-done',
      '--k-tree-settled',
      '--k-tree-idle'
    ]
    for (const token of lightTreeTokens) {
      const fg = readHex(lightBlock, token)
      for (const bg of ['#ffffff', '#f3f8f8', '#f7f5ef']) {
        expect(contrast(fg, bg), `light ${token} (${fg}) on ${bg}`).toBeGreaterThanOrEqual(4.5)
      }
    }

    // B9: open-panel left mini-anchor keeps full text opacity (no 0.56 dilution) and >= 4.5:1 contrast.
    expect(css).toMatch(/\.orca-cm-mini-anchor\.is-open\s*\{[^}]*opacity:\s*1;/)
    expect(css).not.toMatch(/\.orca-cm-mini-anchor\.is-open\s*\{[^}]*opacity:\s*0\./)
    for (const token of ['--k-ink', '--k-ink-2', '--k-accent']) {
      expect(
        contrast(readHex(darkBlock, token), '#0c0c0c'),
        `dark open-anchor ${token}`
      ).toBeGreaterThanOrEqual(4.5)
      expect(
        contrast(readHex(lightBlock, token), '#ffffff'),
        `light open-anchor ${token}`
      ).toBeGreaterThanOrEqual(4.5)
    }

    // B1: all tree frosted-glass rules declare -webkit-backdrop-filter before standard backdrop-filter so LightningCSS preserves standard blur.
    for (const selector of [
      '\\.orca-cm-mini-anchor:hover,[\\s\\S]*?\\.orca-cm-mini-anchor:focus-within',
      '\\.orca-cm-edge-pill',
      '\\.orca-cm-tree-float',
      '\\.orca-cm-tree-tip',
      '\\.orca-cm-tree-bar-group'
    ]) {
      const block = css.match(new RegExp(`^${selector}\\s*\\{([^}]*)\\}`, 'm'))?.[1] ?? ''
      const webkitIdx = block.indexOf('-webkit-backdrop-filter:')
      const standardMatch = /(?:^|[;\s])backdrop-filter:/.exec(block)
      expect(standardMatch, `standard backdrop-filter present for ${selector}`).not.toBeNull()
      if (webkitIdx !== -1 && standardMatch) {
        expect(
          webkitIdx,
          `-webkit-backdrop-filter precedes backdrop-filter in ${selector}`
        ).toBeLessThan(standardMatch.index)
      }
    }

    // No resting sub-1.0 opacity dilution on readable text chrome.
    expect(css).toMatch(/\.orca-cm-card-title\s*\{[^}]*opacity:\s*1;/)
    expect(css).toMatch(/\.orca-cm-tree-head-btn\s*\{[^}]*opacity:\s*1;/)
    expect(css).toMatch(/\.orca-cm-tree-bar-btn\s*\{[^}]*opacity:\s*1;/)
    expect(css).toMatch(/\.orca-cm-memo-ops\s*\{[^}]*opacity:\s*1;/)
    expect(css).toMatch(/\.orca-cm-add-input\s*\{[^}]*opacity:\s*1;/)
    expect(css).toMatch(/\.orca-cm-add-input::placeholder\s*\{[^}]*opacity:\s*1;/)

    // B7 & v2 header: /clear strip and floating tree header wrap cleanly on narrow widths.
    expect(css).toMatch(/\.orca-cm-preclear-row\s*\{[^}]*flex-wrap:\s*wrap;/)
    expect(css).toMatch(/\.orca-cm-preclear-row\s+\.orca-cm-op-btn\s*\{[^}]*white-space:\s*normal;/)
    expect(css).toMatch(/\.orca-cm-tree-head\s*\{[^}]*flex-wrap:\s*wrap;/)
  })

  it('moves retreated pills into header band with zero overlap against transcript, header icons, or centered Bot banner across 850, 600, 900, and full widths (Wave2 B3)', () => {
    type Rect = { left: number; right: number; top: number; bottom: number }
    const intersects = (a: Rect, b: Rect): boolean =>
      a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

    const scenarios: {
      name: string
      containerWidth: number
      containerHeight: number
      contentMaxWidthCss: string
    }[] = [
      {
        name: '850x760 card-inset',
        containerWidth: 836,
        containerHeight: 760,
        contentMaxWidthCss: '46rem'
      },
      {
        name: '850x760 raw',
        containerWidth: 850,
        containerHeight: 760,
        contentMaxWidthCss: '46rem'
      },
      {
        name: '600x760 split',
        containerWidth: 600,
        containerHeight: 760,
        contentMaxWidthCss: '46rem'
      },
      {
        name: '900x760 card-inset',
        containerWidth: 886,
        containerHeight: 760,
        contentMaxWidthCss: '46rem'
      },
      {
        name: '1440x900 full',
        containerWidth: 1440,
        containerHeight: 900,
        contentMaxWidthCss: 'none'
      }
    ]

    for (const scenario of scenarios) {
      const geo = computeChatMarginLayout({
        containerWidth: scenario.containerWidth,
        containerHeight: scenario.containerHeight,
        contentMaxWidthCss: scenario.contentMaxWidthCss,
        headerHeightPx: 36,
        hasMessageRail: true
      })

      expect(geo.canDockLeft, scenario.name).toBe(false)
      expect(geo.canDockRight, scenario.name).toBe(false)
      expect(geo.leftPillPlacement, scenario.name).toBe('header')
      expect(geo.rightPillPlacement, scenario.name).toBe('header')

      const leftPillRect: Rect = {
        left: geo.leftPillLeftPx,
        right: geo.leftPillLeftPx + CHAT_MARGIN_LEFT_PILL_WIDTH_PX,
        top: geo.leftPillTopPx,
        bottom: geo.leftPillTopPx + CHAT_MARGIN_HEADER_PILL_HEIGHT_PX
      }
      const rightPillRect: Rect = {
        left: scenario.containerWidth - geo.rightPillRightPx - CHAT_MARGIN_RIGHT_PILL_WIDTH_PX,
        right: scenario.containerWidth - geo.rightPillRightPx,
        top: geo.rightPillTopPx,
        bottom: geo.rightPillTopPx + CHAT_MARGIN_HEADER_PILL_HEIGHT_PX
      }
      // First chat message row starts at pt-10 (40px) >= paneHeaderHeight (36px).
      const transcriptRect: Rect = {
        left: geo.leftMarginPx,
        right: scenario.containerWidth - geo.rightMarginPx,
        top: 36,
        bottom: scenario.containerHeight
      }
      // NativeChatPaneHeader right action icons (~3-4 icons, <= 96px from right edge).
      const rightHeaderIconsRect: Rect = {
        left: scenario.containerWidth - 96,
        right: scenario.containerWidth,
        top: 0,
        bottom: 24
      }
      // Centered BotHomeBanner (e.g. AlphaBot ~160px wide centered at top=8..40).
      const alphaBotBannerRect: Rect = {
        left: Math.round(scenario.containerWidth / 2 - 80),
        right: Math.round(scenario.containerWidth / 2 + 80),
        top: 8,
        bottom: 40
      }

      expect(leftPillRect.bottom, `${scenario.name} left pill above header floor`).toBeLessThan(36)
      expect(rightPillRect.bottom, `${scenario.name} right pill above header floor`).toBeLessThan(
        36
      )
      expect(intersects(leftPillRect, transcriptRect), `${scenario.name} left vs transcript`).toBe(
        false
      )
      expect(
        intersects(rightPillRect, transcriptRect),
        `${scenario.name} right vs transcript`
      ).toBe(false)
      expect(
        intersects(rightPillRect, rightHeaderIconsRect),
        `${scenario.name} right vs icons`
      ).toBe(false)
      expect(intersects(leftPillRect, alphaBotBannerRect), `${scenario.name} left vs banner`).toBe(
        false
      )
      expect(
        intersects(rightPillRect, alphaBotBannerRect),
        `${scenario.name} right vs banner`
      ).toBe(false)
      expect(intersects(leftPillRect, rightPillRect), `${scenario.name} left vs right`).toBe(false)
    }

    // Opposite path: wide screen (1440px, 46rem) docks both margins and keeps collapsed pills cleanly in side margins.
    const wide = computeChatMarginLayout({
      containerWidth: 1440,
      containerHeight: 900,
      contentMaxWidthCss: '46rem',
      headerHeightPx: 36,
      hasMessageRail: true
    })
    expect(wide.canDockLeft).toBe(true)
    expect(wide.canDockRight).toBe(true)
    expect(wide.leftPillPlacement).toBe('margin')
    expect(wide.rightPillPlacement).toBe('margin')
    expect(wide.leftPillLeftPx + CHAT_MARGIN_LEFT_PILL_WIDTH_PX).toBeLessThan(wide.leftMarginPx)
  })

  it('keeps zero overlap with Topic badge, centered Home banner, right icons, and transcript at 290px split, 600px, 850px, 900px, and full widths (Wave2 R2 B3)', () => {
    type Rect = { left: number; right: number; top: number; bottom: number }
    const intersects = (a: Rect, b: Rect): boolean =>
      a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

    const pillRects = (
      containerWidth: number,
      geo: ReturnType<typeof computeChatMarginLayout>
    ): { left: Rect; right: Rect } => ({
      left: {
        left: geo.leftPillLeftPx,
        right: geo.leftPillLeftPx + geo.leftPillWidthPx,
        top: geo.leftPillTopPx,
        bottom: geo.leftPillTopPx + CHAT_MARGIN_HEADER_PILL_HEIGHT_PX
      },
      right: {
        left: containerWidth - geo.rightPillRightPx - geo.rightPillWidthPx,
        right: containerWidth - geo.rightPillRightPx,
        top: geo.rightPillTopPx,
        bottom: geo.rightPillTopPx + CHAT_MARGIN_HEADER_PILL_HEIGHT_PX
      }
    })

    const cases: {
      name: string
      width: number
      height: number
      contentMaxWidthCss: string
      topicBadgeEndPx: number
      homeBanner: { left: number; right: number } | null
      rightActionsStartPx: number
      expectCompact: boolean
    }[] = [
      {
        name: '290px real horizontal split (Topic badge x=0..78 + 4 right icons)',
        width: 290,
        height: 760,
        contentMaxWidthCss: '46rem',
        topicBadgeEndPx: 78,
        homeBanner: null,
        rightActionsStartPx: 194,
        expectCompact: true
      },
      {
        name: '290px real horizontal split (Topic badge x=0..78 + 2 right icons)',
        width: 290,
        height: 760,
        contentMaxWidthCss: '46rem',
        topicBadgeEndPx: 78,
        homeBanner: null,
        rightActionsStartPx: 237,
        expectCompact: true
      },
      {
        name: '290px real horizontal split (Home centered banner width > 264, 130px wide)',
        width: 290,
        height: 760,
        contentMaxWidthCss: '46rem',
        topicBadgeEndPx: 0,
        homeBanner: { left: 80, right: 210 },
        rightActionsStartPx: 194,
        expectCompact: true
      },
      {
        name: '290px real horizontal split (Home centered banner 100px wide + 2 right icons)',
        width: 290,
        height: 760,
        contentMaxWidthCss: '46rem',
        topicBadgeEndPx: 0,
        homeBanner: { left: 95, right: 195 },
        rightActionsStartPx: 237,
        expectCompact: true
      },
      {
        name: '600px single pane with Topic badge',
        width: 600,
        height: 760,
        contentMaxWidthCss: '46rem',
        topicBadgeEndPx: 78,
        homeBanner: null,
        rightActionsStartPx: 504,
        expectCompact: false
      },
      {
        name: '600px single pane with Home centered banner',
        width: 600,
        height: 760,
        contentMaxWidthCss: '46rem',
        topicBadgeEndPx: 0,
        homeBanner: { left: 220, right: 380 },
        rightActionsStartPx: 504,
        expectCompact: false
      },
      {
        name: '850px pane with Topic badge',
        width: 850,
        height: 760,
        contentMaxWidthCss: '46rem',
        topicBadgeEndPx: 78,
        homeBanner: null,
        rightActionsStartPx: 754,
        expectCompact: false
      },
      {
        name: '900px pane with Home centered banner',
        width: 900,
        height: 760,
        contentMaxWidthCss: '46rem',
        topicBadgeEndPx: 0,
        homeBanner: { left: 370, right: 530 },
        rightActionsStartPx: 804,
        expectCompact: false
      },
      {
        name: '1440px full width with Topic badge',
        width: 1440,
        height: 900,
        contentMaxWidthCss: 'none',
        topicBadgeEndPx: 78,
        homeBanner: null,
        rightActionsStartPx: 1344,
        expectCompact: false
      }
    ]

    for (const c of cases) {
      const geo = computeChatMarginLayout({
        containerWidth: c.width,
        containerHeight: c.height,
        contentMaxWidthCss: c.contentMaxWidthCss,
        headerHeightPx: 36,
        headerLeftOccupiedEndPx: c.topicBadgeEndPx,
        headerCenterBannerBounds: c.homeBanner,
        headerRightOccupiedStartPx: c.rightActionsStartPx,
        hasMessageRail: c.width >= 512
      })
      expect(geo.leftPillPlacement, c.name).toBe('header')
      expect(geo.rightPillPlacement, c.name).toBe('header')
      expect(geo.leftPillCompact, c.name).toBe(c.expectCompact)
      expect(geo.rightPillCompact, c.name).toBe(c.expectCompact)
      if (c.expectCompact) {
        expect(geo.leftPillWidthPx, c.name).toBe(CHAT_MARGIN_COMPACT_PILL_WIDTH_PX)
        expect(geo.rightPillWidthPx, c.name).toBe(CHAT_MARGIN_COMPACT_PILL_WIDTH_PX)
      }

      const { left, right } = pillRects(c.width, geo)
      const transcriptRect: Rect = {
        left: geo.leftMarginPx,
        right: c.width - geo.rightMarginPx,
        top: 36,
        bottom: c.height
      }
      const rightIconsRect: Rect = {
        left: c.rightActionsStartPx,
        right: c.width,
        top: 0,
        bottom: 24
      }
      expect(left.left, `${c.name} left >= leftOccupied + 4`).toBeGreaterThanOrEqual(
        c.topicBadgeEndPx + CHAT_MARGIN_HEADER_CLEARANCE_PX
      )
      expect(right.right, `${c.name} right <= rightOccupied - 4`).toBeLessThanOrEqual(
        c.rightActionsStartPx - CHAT_MARGIN_HEADER_CLEARANCE_PX
      )
      expect(intersects(left, right), `${c.name} left vs right`).toBe(false)
      expect(intersects(left, transcriptRect), `${c.name} left vs transcript`).toBe(false)
      expect(intersects(right, transcriptRect), `${c.name} right vs transcript`).toBe(false)
      expect(intersects(left, rightIconsRect), `${c.name} left vs right icons`).toBe(false)
      expect(intersects(right, rightIconsRect), `${c.name} right vs right icons`).toBe(false)
      if (c.topicBadgeEndPx > 0) {
        const badgeRect: Rect = { left: 0, right: c.topicBadgeEndPx, top: 6, bottom: 30 }
        expect(intersects(left, badgeRect), `${c.name} left vs Topic badge`).toBe(false)
        expect(intersects(right, badgeRect), `${c.name} right vs Topic badge`).toBe(false)
      }
      if (c.homeBanner) {
        const bannerRect: Rect = {
          left: c.homeBanner.left,
          right: c.homeBanner.right,
          top: 8,
          bottom: 40
        }
        expect(intersects(left, bannerRect), `${c.name} left vs Home banner`).toBe(false)
        expect(intersects(right, bannerRect), `${c.name} right vs Home banner`).toBe(false)
      }
    }

    // Verify real DOM measurement reads Topic badge, Home banner, and right actions simultaneously.
    const root = document.createElement('div')
    root.style.setProperty('--chat-content-max-width', '46rem')
    const header = document.createElement('div')
    header.className = 'pane-title-bar'
    const homeBannerEl = document.createElement('button')
    homeBannerEl.setAttribute('data-bot-home-banner', '')
    const actionsEl = document.createElement('div')
    actionsEl.className = 'pane-title-actions'
    header.append(homeBannerEl, actionsEl)
    root.append(header)
    document.body.append(root)

    root.getBoundingClientRect = () => makeRect(10, 40, 290, 760)
    header.getBoundingClientRect = () => makeRect(10, 40, 290, 36)
    homeBannerEl.getBoundingClientRect = () => makeRect(90, 48, 130, 32)
    actionsEl.getBoundingClientRect = () => makeRect(247, 44, 53, 24)

    const measuredHome = readMeasuredChatMarginGeometry(root)
    expect(measuredHome.leftPillPlacement).toBe('header')
    expect(measuredHome.rightPillPlacement).toBe('header')
    expect(measuredHome.leftPillCompact).toBe(true)
    expect(measuredHome.rightPillCompact).toBe(true)
    expect(measuredHome.leftPillLeftPx + measuredHome.leftPillWidthPx).toBeLessThanOrEqual(80 - 4)
    expect(290 - measuredHome.rightPillRightPx).toBeLessThanOrEqual(80 - 4)

    // Verify SSR markup of SessionTreePanel and SessionMemoPanel in compact 290px split state.
    const copy = getChatMarginsCopy('zh')
    const treeHtml = renderToStaticMarkup(
      createElement(SessionTreePanel, {
        tree: {
          rootId: 'r1',
          currentNodeId: 'r1',
          clearedFromSessionId: null,
          truncated: false,
          nodes: [
            {
              id: 'r1',
              parentId: null,
              kind: 'root',
              sessionId: 's1',
              dispatchId: null,
              botItemId: null,
              workspaceId: null,
              environmentId: null,
              label: '当前对话',
              meta: '',
              status: 'idle',
              createdAt: null,
              isCurrent: true
            }
          ]
        },
        geometry: measuredHome,
        panelOpen: false,
        pinned: true,
        layoutDir: 'horizontal',
        panelRect: null,
        copy,
        onChangePanelOpen: () => undefined,
        onChangePinned: () => undefined,
        onChangeLayoutDir: () => undefined,
        onCommitPanelRect: () => undefined,
        onResetPanelRect: () => undefined,
        onSelectNode: () => undefined
      })
    )
    const memoHtml = renderToStaticMarkup(
      createElement(SessionMemoPanel, {
        rootRef: { current: null },
        sessionKey: 'local:s1',
        geometry: measuredHome,
        isVisible: true,
        collapsed: false,
        lifted: false,
        floatingPosition: null,
        preferredModelId: null,
        brief: null,
        notes: [],
        preClearMemo: null,
        preClearCarried: false,
        generating: false,
        errorMessage: null,
        models: [],
        copy,
        onLoadModels: () => undefined,
        onSelectModelId: () => undefined,
        onChangeCollapsed: () => undefined,
        onCommitFloatingPosition: () => undefined,
        onResetDock: () => undefined,
        onTriggerBrief: () => undefined,
        onAddNote: () => true,
        onUpdateNote: () => true,
        onDeleteNote: () => true,
        onCarryOverPreClear: () => true
      })
    )
    expect(treeHtml).toContain('data-pill-compact="true"')
    expect(treeHtml).toContain('is-compact')
    expect(treeHtml).not.toContain('data-tree-anchor-line')
    expect(treeHtml).toContain(
      `left:${measuredHome.leftPillLeftPx}px;top:${measuredHome.leftPillTopPx}px`
    )
    expect(memoHtml).toContain('data-pill-compact="true"')
    expect(memoHtml).toContain('is-compact')
    expect(memoHtml).toContain(
      `right:${measuredHome.rightPillRightPx}px;top:${measuredHome.rightPillTopPx}px`
    )
  })

  it('clears in-flow top banners symmetrically, preserves Home banner asymmetry, parks narrow pills below banner, and falls back to zero on invalid primary scroller', () => {
    const layout = (extra: Partial<Parameters<typeof computeChatMarginLayout>[0]> = {}) =>
      computeChatMarginLayout({
        containerWidth: 1440,
        containerHeight: 900,
        contentMaxWidthCss: '46rem',
        headerHeightPx: 24,
        ...extra
      })
    const plain = layout({ inFlowTopPx: 0 })
    const withBanner = layout({ inFlowTopPx: 32 })
    expect([
      withBanner.treeDockedTopPx,
      withBanner.memoDockedTopPx,
      withBanner.topInsetPx,
      withBanner.memoMaxDockedHeightPx
    ]).toEqual([40, 40, 32, plain.memoMaxDockedHeightPx - 28])
    expect(
      resolveFloatingMemoBox({
        position: { left: 600, top: 0 },
        cardWidth: 220,
        measuredHeight: 200,
        collapsed: false,
        containerWidth: 1440,
        containerHeight: 900,
        topInsetPx: withBanner.topInsetPx
      }).top
    ).toBe(32)

    // Bot Topic badge + 32px in-flow banner takes max(badge+8, banner+8) on left and banner+8 on right.
    const topicBanner = layout({ headerLeftBadgeBottomPx: 20, inFlowTopPx: 32 })
    const tallBadgeBanner = layout({ headerLeftBadgeBottomPx: 36, inFlowTopPx: 32 })
    expect([topicBanner.treeDockedTopPx, topicBanner.memoDockedTopPx]).toEqual([40, 40])
    expect([tallBadgeBanner.treeDockedTopPx, tallBadgeBanner.memoDockedTopPx]).toEqual([44, 40])

    // FindBar + 32px in-flow banner: findBarBottomPx already includes the banner offset and leads right side.
    const findBanner = layout({ findBarBottomPx: 100, findBarLeftPx: 1084, inFlowTopPx: 32 })
    expect([findBanner.memoDockedTopPx, findBanner.treeDockedTopPx, findBanner.topInsetPx]).toEqual(
      [108, 40, 100]
    )

    // Counterexample: Bot Home centered pill (40px) without in-flow banner must NOT push docked anchors.
    const homeOnly = layout({ headerCenterBannerBottomPx: 40, inFlowTopPx: 0 })
    expect([homeOnly.treeDockedTopPx, homeOnly.memoDockedTopPx, homeOnly.topInsetPx]).toEqual([
      12, 12, 40
    ])

    const pills = (g: ReturnType<typeof computeChatMarginLayout>) => [
      g.leftPillPlacement,
      g.rightPillPlacement,
      g.leftPillTopPx,
      g.rightPillTopPx
    ]
    const pane = (
      containerWidth: number,
      containerHeight: number,
      extra: Partial<Parameters<typeof computeChatMarginLayout>[0]> = {}
    ) =>
      layout({ containerWidth, containerHeight, hasMessageRail: containerWidth >= 512, ...extra })

    // Margin-pill width keeps margin placement at 40px when in-flow banner is present.
    expect(pills(pane(980, 800, { inFlowTopPx: 32 }))).toEqual(['margin', 'margin', 40, 40])

    // Narrow / full-width retreated pills park in the below-banner safe band (top=40, never top=6 or footer).
    for (const [w, h, contentMaxWidthCss, headerHeightPx] of [
      [429, 938, '46rem', 24],
      [600, 760, '46rem', 36],
      [290, 760, '46rem', 24],
      [1440, 900, 'none', 24]
    ] as const) {
      const g = pane(w, h, {
        contentMaxWidthCss,
        headerHeightPx,
        headerRightOccupiedStartPx: w - 75,
        inFlowTopPx: 32
      })
      const rightEnd = w - g.rightPillRightPx
      expect(pills(g)).toEqual(['header', 'header', 40, 40])
      expect(g.leftPillLeftPx).toBeGreaterThanOrEqual(8)
      expect(rightEnd).toBeLessThanOrEqual(w - 8)
      expect(g.leftPillLeftPx + g.leftPillWidthPx).toBeLessThan(rightEnd - g.rightPillWidthPx)
    }

    // Opposite: same 429x938 viewport without an in-flow banner keeps top=6 header pills clearing right actions.
    const noBanner = pane(429, 938, { headerRightOccupiedStartPx: 354, inFlowTopPx: 0 })
    expect(pills(noBanner)).toEqual(['header', 'header', 6, 6])
    expect(429 - noBanner.rightPillRightPx).toBeLessThanOrEqual(350)

    // Below-banner safe row avoids FindBar horizontally; extreme micro-widths still fall back to footer.
    const narrowFind = pane(429, 938, { findBarBottomPx: 76, findBarLeftPx: 73, inFlowTopPx: 32 })
    const findRightEnd = 429 - narrowFind.rightPillRightPx
    expect(pills(narrowFind)).toEqual(['header', 'header', 40, 40])
    expect(findRightEnd).toBeLessThanOrEqual(69)
    expect(narrowFind.leftPillLeftPx + narrowFind.leftPillWidthPx).toBeLessThan(
      findRightEnd - narrowFind.rightPillWidthPx
    )
    expect(pills(pane(60, 760, { inFlowTopPx: 32 }))).toEqual(['footer', 'footer', 730, 730])

    // Asymmetric single-side margin keeps docked side in margin@40 and parks retreated side below banner without overlap.
    const asymLeft = pane(1200, 760, {
      measuredColumnBounds: { left: 260, right: 1120 },
      inFlowTopPx: 32
    })
    expect(pills(asymLeft)).toEqual(['margin', 'header', 40, 40])
    expect(1200 - asymLeft.rightPillRightPx - asymLeft.rightPillWidthPx).toBeGreaterThan(188)
    const asymRight = pane(1200, 760, {
      measuredColumnBounds: { left: 80, right: 940 },
      inFlowTopPx: 32
    })
    expect(pills(asymRight)).toEqual(['header', 'margin', 40, 40])
    expect(asymRight.leftPillLeftPx + asymRight.leftPillWidthPx).toBeLessThan(
      1200 - asymRight.rightRailOffsetPx - asymRight.rightMemoWidth
    )

    // B2: 400-419px banner+FindBar parks below FindBar (84/108, never footer@908) with 2D zero overlap; no-banner stays top=6; short pane falls back to footer; single-side margin+FindBar clears margin.
    const f = { findBarLeftPx: 53, findBarBottomPx: 76 }
    for (const [w, fb] of [400, 409, 419, 409].map((w, i) => [w, i < 3 ? 76 : 100] as const)) {
      const g = pane(w, 938, { findBarLeftPx: w - 356, findBarBottomPx: fb, inFlowTopPx: 32 })
      const s = g.leftPillLeftPx + g.leftPillWidthPx + g.rightPillWidthPx + g.rightPillRightPx
      expect(pills(g)).toEqual(['header', 'header', fb + 8, fb + 8])
      expect([s < w, g.leftPillTopPx + 24 < 900]).toEqual([true, true])
    }
    expect(pills(pane(409, 938, { ...f, inFlowTopPx: 0 }))).toEqual(['header', 'header', 6, 6])
    expect(pills(pane(409, 160, { ...f, inFlowTopPx: 32 }))).toEqual(['footer', 'footer', 130, 130])
    const mCol = { measuredColumnBounds: { left: 260, right: 1120 }, inFlowTopPx: 32 }
    const af = pane(1200, 760, { ...mCol, findBarLeftPx: 200, findBarBottomPx: 76 })
    expect([...pills(af), af.rightPillRightPx]).toEqual(['margin', 'header', 40, 84, 12])

    // DOM measurement edge cases: missing scroller (history placeholder), zero-rect stub, multi-scroller & scrolled column.
    const root = document.createElement('div')
    root.style.setProperty('--chat-content-max-width', '46rem')
    root.getBoundingClientRect = () => makeRect(0, 40, 1440, 900)
    document.body.append(root)
    expect(readMeasuredChatMarginGeometry(root).treeDockedTopPx).toBe(12)

    const mainScroll = document.createElement('div')
    mainScroll.setAttribute('data-native-chat-scroll', '')
    const column = document.createElement('div')
    column.setAttribute('data-native-chat-transcript-column', '')
    mainScroll.append(column)
    const subagentScroll = document.createElement('div')
    subagentScroll.setAttribute('data-native-chat-scroll', '')
    root.append(mainScroll, subagentScroll)

    mainScroll.getBoundingClientRect = () => makeRect(0, 72, 0, 0)
    subagentScroll.getBoundingClientRect = () => makeRect(0, 240, 1440, 600)
    expect(readMeasuredChatMarginGeometry(root).treeDockedTopPx).toBe(12)

    mainScroll.getBoundingClientRect = () => makeRect(0, 72, 1440, 828)
    column.getBoundingClientRect = () => makeRect(352, -500, 736, 4000)
    const measuredBanner = readMeasuredChatMarginGeometry(root)
    expect([
      measuredBanner.treeDockedTopPx,
      measuredBanner.memoDockedTopPx,
      measuredBanner.topInsetPx
    ]).toEqual([40, 40, 32])
  })
})
