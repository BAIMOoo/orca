// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useFloatingTerminalTriggerKeepClearRects } from '@/components/floating-terminal/trigger/floating-terminal-trigger-keep-clear'
import {
  keepFloatingTerminalTriggerClear,
  type FloatingTerminalTriggerKeepClearRect
} from '@/components/floating-terminal/trigger/floating-terminal-trigger-position'
import type { ChatMarginBriefState } from './chat-margins-contracts'
import {
  computeChatMarginLayout,
  EMPTY_CHAT_MARGIN_GEOMETRY,
  resolveFloatingMemoBox,
  type ChatMarginGeometry
} from './chat-margins-geometry'
import {
  clampTreePanelRect,
  getDefaultTreePanelRect,
  getMaximizedTreePanelRect
} from './chat-margins-tree-panel-geometry'
import {
  createMockResizeObserver,
  createWorkerBannerDom,
  GeometryProbe,
  makeRect,
  MemoPanelFixture,
  renderDockedMemo,
  TreeAnchorFixture
} from './chat-margins-anchor-gap.test-fixture'
import { readMeasuredChatMarginGeometry } from './use-chat-margin-geometry'

describe('chat-margins anchor top gap (Scheme B)', () => {
  afterEach(() => {
    cleanup()
    document.body.innerHTML = ''
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('measures real 24px header and Bot Topic badge bottom so treeDockedTopPx hugs badge while memoDockedTopPx stays 12px', () => {
    expect(EMPTY_CHAT_MARGIN_GEOMETRY.topInsetPx).toBe(12)
    expect(EMPTY_CHAT_MARGIN_GEOMETRY.treeDockedTopPx).toBe(12)
    expect(EMPTY_CHAT_MARGIN_GEOMETRY.memoDockedTopPx).toBe(12)

    const root = document.createElement('div')
    root.style.setProperty('--chat-content-max-width', '46rem')
    const header = document.createElement('div')
    header.className = 'pane-title-bar'
    const badge = document.createElement('div')
    badge.setAttribute('data-bot-topic-badge', '')
    header.append(badge)
    root.append(header)
    document.body.append(root)

    root.getBoundingClientRect = () => makeRect(10, 40, 1440, 900)
    header.getBoundingClientRect = () => makeRect(10, 40, 1440, 24)
    // Badge bottom relative to root top: (44 + 16) - 40 = 20px -> 20 + 8 = 28px.
    badge.getBoundingClientRect = () => makeRect(16, 44, 118, 16)

    const topicCompactBadge = readMeasuredChatMarginGeometry(root)
    expect(topicCompactBadge.topInsetPx).toBe(24)
    expect(topicCompactBadge.treeDockedTopPx).toBe(28)
    expect(topicCompactBadge.memoDockedTopPx).toBe(12)

    // Badge bottom relative to root top: (44 + 20) - 40 = 24px -> 24 + 8 = 32px.
    badge.getBoundingClientRect = () => makeRect(16, 44, 118, 20)
    const topicTallBadge = readMeasuredChatMarginGeometry(root)
    expect(topicTallBadge.topInsetPx).toBe(24)
    expect(topicTallBadge.treeDockedTopPx).toBe(32)
    expect(topicTallBadge.memoDockedTopPx).toBe(12)

    // Hidden badge (0x0 rect) contributes 0 so both sides sit at 12px.
    badge.getBoundingClientRect = () => makeRect(16, 44, 0, 0)
    const hiddenBadge = readMeasuredChatMarginGeometry(root)
    expect(hiddenBadge.topInsetPx).toBe(24)
    expect(hiddenBadge.treeDockedTopPx).toBe(12)
    expect(hiddenBadge.memoDockedTopPx).toBe(12)
  })

  it('keeps docked anchors at 12px without a left topic badge while protecting centered Bot Home banner and narrow header pills', () => {
    const root = document.createElement('div')
    root.style.setProperty('--chat-content-max-width', '46rem')
    const header = document.createElement('div')
    header.className = 'pane-title-bar'
    const homeBanner = document.createElement('button')
    homeBanner.setAttribute('data-bot-home-banner', '')
    const actions = document.createElement('div')
    actions.className = 'pane-title-actions'
    header.append(homeBanner, actions)
    root.append(header)
    document.body.append(root)

    root.getBoundingClientRect = () => makeRect(0, 30, 1440, 900)
    header.getBoundingClientRect = () => makeRect(0, 30, 1440, 24)
    homeBanner.getBoundingClientRect = () => makeRect(640, 38, 160, 32)
    actions.getBoundingClientRect = () => makeRect(1344, 30, 96, 24)

    const botHome = readMeasuredChatMarginGeometry(root)
    expect(botHome.canDockLeft).toBe(true)
    expect(botHome.canDockRight).toBe(true)
    expect(botHome.treeDockedTopPx).toBe(12)
    expect(botHome.memoDockedTopPx).toBe(12)
    expect(botHome.topInsetPx).toBe(40)

    // Floating memo and tree panel clamping respect the 40px centered Bot Home banner.
    const floatingMemo = resolveFloatingMemoBox({
      position: { left: 600, top: 0 },
      cardWidth: 220,
      measuredHeight: 200,
      collapsed: false,
      containerWidth: 1440,
      containerHeight: 900,
      topInsetPx: botHome.topInsetPx
    })
    expect(floatingMemo.top).toBe(40)
    expect(getDefaultTreePanelRect(botHome, true).top).toBeGreaterThanOrEqual(40)
    expect(getMaximizedTreePanelRect(botHome).top).toBeGreaterThanOrEqual(40)
    expect(
      clampTreePanelRect(
        { left: 100, top: 0, width: 420, height: 320 },
        1440,
        900,
        botHome.topInsetPx
      ).top
    ).toBe(40)

    // Narrow Bot Home pane retreats to header pills at top=6px and avoids the centered banner horizontally.
    root.getBoundingClientRect = () => makeRect(0, 30, 600, 760)
    header.getBoundingClientRect = () => makeRect(0, 30, 600, 24)
    homeBanner.getBoundingClientRect = () => makeRect(220, 38, 160, 32)
    actions.getBoundingClientRect = () => makeRect(504, 30, 96, 24)

    const narrowHome = readMeasuredChatMarginGeometry(root)
    expect(narrowHome.leftPillPlacement).toBe('header')
    expect(narrowHome.rightPillPlacement).toBe('header')
    expect(narrowHome.leftPillTopPx).toBe(6)
    expect(narrowHome.rightPillTopPx).toBe(6)
    expect(narrowHome.leftPillLeftPx + narrowHome.leftPillWidthPx).toBeLessThanOrEqual(220 - 4)
    expect(600 - narrowHome.rightPillRightPx - narrowHome.rightPillWidthPx).toBeGreaterThanOrEqual(
      380 + 4
    )

    // Plain session (no badge, no banner) sits at 12px on both sides with 24px topInsetPx.
    homeBanner.remove()
    root.getBoundingClientRect = () => makeRect(0, 30, 1440, 900)
    header.getBoundingClientRect = () => makeRect(0, 30, 1440, 24)
    actions.getBoundingClientRect = () => makeRect(1344, 30, 96, 24)

    const plain = readMeasuredChatMarginGeometry(root)
    expect(plain.treeDockedTopPx).toBe(12)
    expect(plain.memoDockedTopPx).toBe(12)
    expect(plain.topInsetPx).toBe(24)
    expect(getDefaultTreePanelRect(plain, true).top).toBeGreaterThanOrEqual(24)
    expect(getDefaultTreePanelRect(plain, false).top).toBeGreaterThanOrEqual(24)
    expect(
      clampTreePanelRect(
        { left: 100, top: 0, width: 420, height: 320 },
        1440,
        900,
        plain.topInsetPx
      ).top
    ).toBe(24)
  })

  it('clears NativeChatFindBar vertically without pushing left anchor unless overlapping, ignores unrelated [role=search], and updates live via useChatMarginGeometry', async () => {
    const root = document.createElement('div')
    root.style.setProperty('--chat-content-max-width', '46rem')
    const header = document.createElement('div')
    header.className = 'pane-title-bar'
    const badge = document.createElement('div')
    badge.setAttribute('data-bot-topic-badge', '')
    header.append(badge)
    const overlayHost = document.createElement('div')
    const scrollHost = document.createElement('div')
    scrollHost.setAttribute('data-native-chat-scroll', '')
    const marginsLayer = document.createElement('div')
    marginsLayer.setAttribute('data-chat-margins-layer', 'true')
    const unrelatedSearch = document.createElement('div')
    unrelatedSearch.setAttribute('role', 'search')
    scrollHost.append(unrelatedSearch)
    root.append(header, overlayHost, scrollHost, marginsLayer)
    document.body.append(root)

    root.getBoundingClientRect = () => makeRect(0, 40, 1440, 900)
    header.getBoundingClientRect = () => makeRect(0, 40, 1440, 24)
    badge.getBoundingClientRect = () => makeRect(6, 44, 118, 20)
    unrelatedSearch.getBoundingClientRect = () => makeRect(400, 100, 340, 44)

    // Unrelated [role="search"] must never trigger find-bar clearance.
    const withUnrelatedRoleSearch = readMeasuredChatMarginGeometry(root)
    expect(withUnrelatedRoleSearch.memoDockedTopPx).toBe(12)
    expect(withUnrelatedRoleSearch.treeDockedTopPx).toBe(32)
    expect(withUnrelatedRoleSearch.topInsetPx).toBe(24)

    // Real NativeChatFindBar in Bot Topic (top=32, height=36 => bottom=68, right-side left=1084).
    const findBar = document.createElement('div')
    findBar.setAttribute('data-native-chat-find-bar', 'true')
    findBar.getBoundingClientRect = () => makeRect(1084, 72, 340, 36)
    overlayHost.append(findBar)

    const topicWithFind = readMeasuredChatMarginGeometry(root)
    expect(topicWithFind.memoDockedTopPx).toBe(76)
    expect(topicWithFind.treeDockedTopPx).toBe(32)
    expect(topicWithFind.topInsetPx).toBe(68)

    // Bot Home with FindBar (top=48, height=36 => bottom=84, right-side left=1084).
    badge.remove()
    const homeBanner = document.createElement('button')
    homeBanner.setAttribute('data-bot-home-banner', '')
    homeBanner.getBoundingClientRect = () => makeRect(640, 48, 160, 32)
    header.append(homeBanner)
    findBar.getBoundingClientRect = () => makeRect(1084, 88, 340, 36)

    const homeWithFind = readMeasuredChatMarginGeometry(root)
    expect(homeWithFind.memoDockedTopPx).toBe(92)
    expect(homeWithFind.treeDockedTopPx).toBe(12)
    expect(homeWithFind.topInsetPx).toBe(84)

    // Extreme narrow horizontal overlap: findBarLeftPx intrudes into left anchor zone -> left clears too.
    const narrowOverlap = computeChatMarginLayout({
      containerWidth: 520,
      containerHeight: 700,
      contentMaxWidthCss: '100px',
      headerHeightPx: 24,
      headerLeftBadgeBottomPx: 24,
      findBarBottomPx: 68,
      findBarLeftPx: 164
    })
    expect(narrowOverlap.canDockLeft).toBe(true)
    expect(narrowOverlap.memoDockedTopPx).toBe(76)
    expect(narrowOverlap.treeDockedTopPx).toBe(76)

    // Reset DOM for live useChatMarginGeometry mount/unmount reaction + streaming noise isolation.
    findBar.remove()
    homeBanner.remove()

    let latestGeometry: ChatMarginGeometry = EMPTY_CHAT_MARGIN_GEOMETRY
    const { container } = render(
      <GeometryProbe
        rootElement={root}
        onGeometry={(geo) => {
          latestGeometry = geo
        }}
      />
    )
    const probe = container.querySelector('output')!
    expect(probe.getAttribute('data-probe-memo-top')).toBe('12')
    expect(probe.getAttribute('data-probe-tree-top')).toBe('12')

    // Mutations inside [data-native-chat-scroll] and [data-chat-margins-layer] keep geometry state stable.
    const geometryBeforeNoise = latestGeometry
    await act(async () => {
      const msg = document.createElement('div')
      msg.textContent = 'streaming chunk'
      scrollHost.append(msg)
      const memoNote = document.createElement('div')
      marginsLayer.append(memoNote)
      await Promise.resolve()
    })
    expect(latestGeometry).toBe(geometryBeforeNoise)
    expect(probe.getAttribute('data-probe-memo-top')).toBe('12')
    expect(probe.getAttribute('data-probe-tree-top')).toBe('12')
    expect(probe.getAttribute('data-probe-top-inset')).toBe('24')

    // Dynamically mount NativeChatFindBar into overlayHost -> memoDockedTopPx jumps 12 -> 76 while tree stays 12.
    const liveFindBar = document.createElement('div')
    liveFindBar.setAttribute('data-native-chat-find-bar', 'true')
    liveFindBar.getBoundingClientRect = () => makeRect(1084, 72, 340, 36)
    await act(async () => {
      overlayHost.append(liveFindBar)
    })
    await waitFor(() => {
      expect(latestGeometry.memoDockedTopPx).toBe(76)
    })
    expect(latestGeometry.treeDockedTopPx).toBe(12)
    expect(latestGeometry.topInsetPx).toBe(68)

    // Unmount NativeChatFindBar -> memoDockedTopPx returns to 12.
    await act(async () => {
      liveFindBar.remove()
    })
    await waitFor(() => {
      expect(latestGeometry.memoDockedTopPx).toBe(12)
    })
    expect(latestGeometry.treeDockedTopPx).toBe(12)
    expect(latestGeometry.topInsetPx).toBe(24)

    // Late-mount Bot Topic badge into .pane-title-bar -> treeDockedTopPx jumps 12 -> 32 while memo stays 12.
    const lateBadge = document.createElement('div')
    lateBadge.setAttribute('data-bot-topic-badge', '')
    lateBadge.getBoundingClientRect = () => makeRect(6, 44, 118, 20)
    await act(async () => {
      header.append(lateBadge)
    })
    await waitFor(() => {
      expect(latestGeometry.treeDockedTopPx).toBe(32)
    })
    expect(latestGeometry.memoDockedTopPx).toBe(12)
  })

  it('renders SessionTreeAnchor mini-anchor, SessionMemoPanel docked card, and margin/header pills with treeDockedTopPx and memoDockedTopPx', () => {
    const topicGeo = computeChatMarginLayout({
      containerWidth: 1440,
      containerHeight: 900,
      contentMaxWidthCss: '46rem',
      headerHeightPx: 24,
      headerLeftOccupiedEndPx: 124,
      headerLeftBadgeBottomPx: 24
    })
    expect(topicGeo.treeDockedTopPx).toBe(32)
    expect(topicGeo.memoDockedTopPx).toBe(12)

    const { container: treeTopicContainer, rerender: rerenderTree } = render(
      <TreeAnchorFixture geometry={topicGeo} />
    )
    const miniTopic = treeTopicContainer.querySelector<HTMLElement>(
      '[data-session-tree-anchor="mini"]'
    )!
    expect(miniTopic.style.top).toBe('32px')

    const plainGeo = computeChatMarginLayout({
      containerWidth: 1440,
      containerHeight: 900,
      contentMaxWidthCss: '46rem',
      headerHeightPx: 24
    })
    rerenderTree(<TreeAnchorFixture geometry={plainGeo} />)
    const miniPlain = treeTopicContainer.querySelector<HTMLElement>(
      '[data-session-tree-anchor="mini"]'
    )!
    expect(miniPlain.style.top).toBe('12px')

    // Docked SessionMemoPanel consumes memoDockedTopPx (12px without find bar; 76px with find bar)
    // and never flips model picker upward when cardTop (12) < topInsetPx (24) even in compact height.
    const compactDockedGeo = computeChatMarginLayout({
      containerWidth: 1440,
      containerHeight: 200,
      contentMaxWidthCss: '46rem',
      headerHeightPx: 24
    })
    const { container: memoContainer, unmount: unmountMemo } = renderDockedMemo(compactDockedGeo)
    const dockedMemo = memoContainer.querySelector<HTMLElement>(
      '[data-session-memo-panel="docked"]'
    )!
    expect(dockedMemo.style.top).toBe('12px')
    fireEvent.click(
      memoContainer.querySelector<HTMLButtonElement>('[data-memo-model-picker-btn="true"]')!
    )
    const modelMenu = memoContainer.querySelector<HTMLElement>('[data-memo-model-menu="true"]')!
    expect(modelMenu.dataset.menuAlignY).toBe('down')
    unmountMemo()

    const findGeo = computeChatMarginLayout({
      containerWidth: 1440,
      containerHeight: 900,
      contentMaxWidthCss: '46rem',
      headerHeightPx: 24,
      headerLeftBadgeBottomPx: 24,
      findBarBottomPx: 68,
      findBarLeftPx: 1084
    })
    const { container: memoFindContainer, unmount: unmountMemoFind } = renderDockedMemo(findGeo)
    const dockedFindMemo = memoFindContainer.querySelector<HTMLElement>(
      '[data-session-memo-panel="docked"]'
    )!
    expect(dockedFindMemo.style.top).toBe('76px')
    unmountMemoFind()

    // Retreated margin-pill (side margin 122px: canDock=false, leftInMargin=true, rightInMargin=true).
    const marginPillGeo = computeChatMarginLayout({
      containerWidth: 980,
      containerHeight: 800,
      contentMaxWidthCss: '46rem',
      headerHeightPx: 24,
      headerLeftBadgeBottomPx: 24,
      findBarBottomPx: 68,
      findBarLeftPx: 624,
      hasMessageRail: true
    })
    expect(marginPillGeo.canDockLeft).toBe(false)
    expect(marginPillGeo.canDockRight).toBe(false)
    expect(marginPillGeo.leftPillPlacement).toBe('margin')
    expect(marginPillGeo.rightPillPlacement).toBe('margin')
    expect(marginPillGeo.leftPillTopPx).toBe(marginPillGeo.treeDockedTopPx)
    expect(marginPillGeo.leftPillTopPx).toBe(32)
    expect(marginPillGeo.rightPillTopPx).toBe(marginPillGeo.memoDockedTopPx)
    expect(marginPillGeo.rightPillTopPx).toBe(76)

    rerenderTree(<TreeAnchorFixture geometry={marginPillGeo} />)
    const leftMarginPill = treeTopicContainer.querySelector<HTMLButtonElement>(
      '[data-session-tree-trigger="true"]'
    )!
    expect(leftMarginPill.dataset.pillPlacement).toBe('margin')
    expect(leftMarginPill.style.top).toBe('32px')

    const { container: rightPillContainer, unmount: unmountRightPill } =
      renderDockedMemo(marginPillGeo)
    const rightMarginPill = rightPillContainer.querySelector<HTMLButtonElement>(
      '[data-session-memo-trigger="true"]'
    )!
    expect(rightMarginPill.dataset.pillPlacement).toBe('margin')
    expect(rightMarginPill.style.top).toBe('76px')
    unmountRightPill()

    // Retreated header-pill stays at top=6px.
    const headerPillGeo = computeChatMarginLayout({
      containerWidth: 600,
      containerHeight: 760,
      contentMaxWidthCss: '46rem',
      headerHeightPx: 24,
      headerLeftOccupiedEndPx: 110,
      headerLeftBadgeBottomPx: 24,
      findBarBottomPx: 68,
      findBarLeftPx: 244
    })
    expect(headerPillGeo.leftPillPlacement).toBe('header')
    expect(headerPillGeo.rightPillPlacement).toBe('header')
    expect(headerPillGeo.leftPillTopPx).toBe(6)
    expect(headerPillGeo.rightPillTopPx).toBe(6)

    rerenderTree(<TreeAnchorFixture geometry={headerPillGeo} />)
    const leftHeaderPill = treeTopicContainer.querySelector<HTMLButtonElement>(
      '[data-session-tree-trigger="true"]'
    )!
    expect(leftHeaderPill.dataset.pillPlacement).toBe('header')
    expect(leftHeaderPill.style.top).toBe('6px')
  })

  it('clears 2/3/4-button .pane-title-actions horizontally across 1424px, 1200px, and 984px without overlapping actions or transcript (B1)', () => {
    type Box = { left: number; right: number; top: number; bottom: number }
    const intersects = (a: Box, b: Box): boolean =>
      a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

    // 1424px plain session (46rem = 736px -> rightMargin = 344px) across 2, 3, and 4 header action buttons.
    for (const [buttonCount, actionsSpan, expectedRightOffset] of [
      [2, 38, 46],
      [3, 56, 64],
      [4, 74, 82]
    ] as const) {
      const actionsLeft = 1424 - actionsSpan
      const geo = computeChatMarginLayout({
        containerWidth: 1424,
        containerHeight: 835,
        contentMaxWidthCss: '46rem',
        headerHeightPx: 24,
        headerRightOccupiedStartPx: actionsLeft,
        hasMessageRail: true
      })
      expect(geo.canDockRight, `${buttonCount} buttons dock`).toBe(true)
      expect(geo.memoDockedTopPx, `${buttonCount} buttons top=12`).toBe(12)
      expect(geo.rightRailOffsetPx, `${buttonCount} buttons right offset`).toBe(expectedRightOffset)
      expect(
        geo.rightRailOffsetPx,
        `${buttonCount} buttons >= actionsSpan + 8`
      ).toBeGreaterThanOrEqual(actionsSpan + 8)
      expect(geo.rightMemoWidth, `${buttonCount} buttons memo width`).toBe(236)
    }

    // Opposite: omitting headerRightOccupiedStartPx preserves baseline 44px (with rail) / 20px (without rail);
    // small measured actions span preserves the 44px rail floor.
    const noActionsWithRail = computeChatMarginLayout({
      containerWidth: 1424,
      containerHeight: 835,
      contentMaxWidthCss: '46rem',
      headerHeightPx: 24,
      hasMessageRail: true
    })
    expect(noActionsWithRail.rightRailOffsetPx).toBe(44)
    expect(noActionsWithRail.memoDockedTopPx).toBe(12)

    const noActionsWithoutRail = computeChatMarginLayout({
      containerWidth: 1424,
      containerHeight: 835,
      contentMaxWidthCss: '46rem',
      headerHeightPx: 24,
      hasMessageRail: false
    })
    expect(noActionsWithoutRail.rightRailOffsetPx).toBe(20)
    expect(noActionsWithoutRail.memoDockedTopPx).toBe(12)

    const tinyActionsFloor = computeChatMarginLayout({
      containerWidth: 1424,
      containerHeight: 835,
      contentMaxWidthCss: '46rem',
      headerHeightPx: 24,
      headerRightOccupiedStartPx: 1400,
      hasMessageRail: true
    })
    expect(tinyActionsFloor.rightRailOffsetPx).toBe(44)
    expect(tinyActionsFloor.memoDockedTopPx).toBe(12)

    // Real DOM measurement at 1424px with 4-button .pane-title-actions: expanded & collapsed SessionMemoPanel have zero overlap.
    const root = document.createElement('div')
    root.style.setProperty('--chat-content-max-width', '46rem')
    const header = document.createElement('div')
    header.className = 'pane-title-bar'
    const actions = document.createElement('div')
    actions.className = 'pane-title-actions'
    header.append(actions)
    root.append(header)
    document.body.append(root)

    root.getBoundingClientRect = () => makeRect(0, 40, 1424, 835)
    header.getBoundingClientRect = () => makeRect(0, 40, 1424, 24)
    actions.getBoundingClientRect = () => makeRect(1350, 40, 72, 24)

    const wide4 = readMeasuredChatMarginGeometry(root)
    expect(wide4.canDockRight).toBe(true)
    expect(wide4.rightRailOffsetPx).toBe(82)
    expect(wide4.rightMemoWidth).toBe(236)
    expect(wide4.memoDockedTopPx).toBe(12)

    const actionsBox1424: Box = { left: 1350, right: 1422, top: 0, bottom: 24 }
    const actionsHaloBox1424: Box = { left: 1347.5, right: 1424.5, top: 0, bottom: 24 }
    const transcriptBox1424: Box = { left: 344, right: 1080, top: 0, bottom: 835 }

    const { container: expandedContainer, unmount: unmountExpanded } = renderDockedMemo(
      wide4,
      false
    )
    const expandedPanel = expandedContainer.querySelector<HTMLElement>(
      '[data-session-memo-panel="docked"]'
    )!
    expect(expandedPanel.style.top).toBe('12px')
    expect(expandedPanel.style.right).toBe('82px')
    expect(expandedPanel.style.width).toBe('236px')
    const expandedRight = 1424 - Number.parseFloat(expandedPanel.style.right)
    const expandedBox: Box = {
      left: expandedRight - Number.parseFloat(expandedPanel.style.width),
      right: expandedRight,
      top: Number.parseFloat(expandedPanel.style.top),
      bottom: Number.parseFloat(expandedPanel.style.top) + 136
    }
    expect(intersects(expandedBox, actionsBox1424)).toBe(false)
    expect(intersects(expandedBox, actionsHaloBox1424)).toBe(false)
    expect(intersects(expandedBox, transcriptBox1424)).toBe(false)
    unmountExpanded()

    const { container: collapsedContainer, unmount: unmountCollapsed } = renderDockedMemo(
      wide4,
      true
    )
    const collapsedPanel = collapsedContainer.querySelector<HTMLElement>(
      '[data-session-memo-panel="docked"]'
    )!
    expect(collapsedPanel.style.top).toBe('12px')
    expect(collapsedPanel.style.right).toBe('82px')
    const collapsedRight = 1424 - Number.parseFloat(collapsedPanel.style.right)
    const collapsedBox: Box = {
      left: collapsedRight - 84,
      right: collapsedRight,
      top: Number.parseFloat(collapsedPanel.style.top),
      bottom: Number.parseFloat(collapsedPanel.style.top) + 28
    }
    expect(intersects(collapsedBox, actionsBox1424)).toBe(false)
    expect(intersects(collapsedBox, actionsHaloBox1424)).toBe(false)
    expect(intersects(collapsedBox, transcriptBox1424)).toBe(false)
    unmountCollapsed()

    // 1200px critical width with 4 buttons (rightMargin=232, availableRightWidth=138 < 152, 232 >= 158):
    // retreats to margin-pill so a 152px docked card never intrudes into transcript.
    root.getBoundingClientRect = () => makeRect(0, 40, 1200, 835)
    header.getBoundingClientRect = () => makeRect(0, 40, 1200, 24)
    actions.getBoundingClientRect = () => makeRect(1126, 40, 72, 24)

    const critical1200 = readMeasuredChatMarginGeometry(root)
    expect(critical1200.canDockRight).toBe(false)
    expect(critical1200.rightRailOffsetPx).toBe(82)
    expect(critical1200.rightPillPlacement).toBe('margin')
    expect(critical1200.rightPillRightPx).toBe(82)
    expect(critical1200.rightPillTopPx).toBe(12)
    expect(critical1200.memoDockedTopPx).toBe(12)

    const { container: pill1200Container, unmount: unmountPill1200 } =
      renderDockedMemo(critical1200)
    const pill1200 = pill1200Container.querySelector<HTMLButtonElement>(
      '[data-session-memo-trigger="true"]'
    )!
    expect(pill1200.dataset.pillPlacement).toBe('margin')
    expect(pill1200.style.right).toBe('82px')
    expect(pill1200.style.top).toBe('12px')
    const pill1200Right = 1200 - Number.parseFloat(pill1200.style.right)
    const pill1200Box: Box = {
      left: pill1200Right - critical1200.rightPillWidthPx,
      right: pill1200Right,
      top: Number.parseFloat(pill1200.style.top),
      bottom: Number.parseFloat(pill1200.style.top) + 26
    }
    expect(intersects(pill1200Box, { left: 1126, right: 1198, top: 0, bottom: 24 })).toBe(false)
    expect(intersects(pill1200Box, { left: 232, right: 968, top: 0, bottom: 835 })).toBe(false)
    unmountPill1200()

    // 984px split pane with 4 buttons (rightMargin=124 < 82 + 64 + 12 = 158):
    // rightInMargin=false -> retreats to header-pill at top=6px strictly left of actionsLeft - 4 (906px).
    root.getBoundingClientRect = () => makeRect(0, 40, 984, 835)
    header.getBoundingClientRect = () => makeRect(0, 40, 984, 24)
    actions.getBoundingClientRect = () => makeRect(910, 40, 72, 24)

    const split984 = readMeasuredChatMarginGeometry(root)
    expect(split984.canDockRight).toBe(false)
    expect(split984.rightRailOffsetPx).toBe(82)
    expect(split984.rightPillPlacement).toBe('header')
    expect(split984.rightPillTopPx).toBe(6)
    expect(split984.rightPillRightPx).toBe(82)

    const { container: pill984Container, unmount: unmountPill984 } = renderDockedMemo(split984)
    const pill984 = pill984Container.querySelector<HTMLButtonElement>(
      '[data-session-memo-trigger="true"]'
    )!
    expect(pill984.dataset.pillPlacement).toBe('header')
    expect(pill984.style.top).toBe('6px')
    expect(pill984.style.right).toBe('82px')
    const pill984Right = 984 - Number.parseFloat(pill984.style.right)
    expect(pill984Right).toBeLessThanOrEqual(906)
    const pill984Box: Box = {
      left: pill984Right - split984.rightPillWidthPx,
      right: pill984Right,
      top: Number.parseFloat(pill984.style.top),
      bottom: Number.parseFloat(pill984.style.top) + 24
    }
    expect(intersects(pill984Box, { left: 910, right: 982, top: 0, bottom: 24 })).toBe(false)
    unmountPill984()
  })

  it('updates floating terminal keep-clear rect live when FindBar shifts docked memo style.top without resizing (B2)', async () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1500)
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(900)

    const rootTop = 72
    const memoLeft = 1106
    const memoWidth = 236
    const memoHeight = 136
    const paneBottom = 832

    const origGetRect = HTMLElement.prototype.getBoundingClientRect
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      if (this.dataset.sessionMemoPanel === 'docked') {
        const topPx = Number.parseFloat(this.style.top || '0')
        return makeRect(memoLeft, rootTop + topPx, memoWidth, memoHeight)
      }
      if (this.dataset.memoColumn === 'true') {
        return makeRect(0, rootTop, 1424, paneBottom - rootTop)
      }
      return origGetRect.call(this)
    })

    let latestRects: readonly FloatingTerminalTriggerKeepClearRect[] = []
    const shortBrief: ChatMarginBriefState = {
      text: '简短摘要',
      generatedAt: 1,
      agentId: 'codex',
      model: 'gpt-5-mini',
      sourceMessageCount: 2
    }
    function KeepClearHarness({ geometry }: { geometry: ChatMarginGeometry }): React.JSX.Element {
      latestRects = useFloatingTerminalTriggerKeepClearRects()
      return (
        <div data-memo-column="true">
          <MemoPanelFixture geometry={geometry} brief={shortBrief} />
        </div>
      )
    }

    const baseGeo = computeChatMarginLayout({
      containerWidth: 1424,
      containerHeight: 760,
      contentMaxWidthCss: '46rem',
      headerHeightPx: 24,
      headerRightOccupiedStartPx: 1350,
      hasMessageRail: true
    })
    expect(baseGeo.memoDockedTopPx).toBe(12)

    const findOpenGeo = computeChatMarginLayout({
      containerWidth: 1424,
      containerHeight: 760,
      contentMaxWidthCss: '46rem',
      headerHeightPx: 24,
      headerRightOccupiedStartPx: 1350,
      findBarBottomPx: 64,
      findBarLeftPx: 1068,
      hasMessageRail: true
    })
    expect(findOpenGeo.memoDockedTopPx).toBe(72)

    // Floating terminal trigger parked 10px below initial docked memo (bottom=220 -> button top=230).
    const parkedTrigger = { left: 1164, top: 230 }

    const { container, rerender } = render(<KeepClearHarness geometry={baseGeo} />)
    const aside = container.querySelector<HTMLElement>('[data-session-memo-panel="docked"]')!
    expect(aside.style.top).toBe('12px')

    await waitFor(() => {
      expect(latestRects).toEqual([
        { left: 1106, top: 84, right: 1342, bottom: 220, paneBottom: 832 }
      ])
    })
    expect(keepFloatingTerminalTriggerClear(parkedTrigger, latestRects)).toEqual({
      left: 1164,
      top: 230
    })

    // FindBar opens: only style.top shifts 12px -> 72px while card size stays constant (236x136).
    rerender(<KeepClearHarness geometry={findOpenGeo} />)
    expect(aside.style.top).toBe('72px')
    await waitFor(() => {
      expect(latestRects).toEqual([
        { left: 1106, top: 144, right: 1342, bottom: 280, paneBottom: 832 }
      ])
    })
    // Trigger moves clear below the shifted memo (280 + 8 = 288) instead of staying inside [144, 280].
    expect(keepFloatingTerminalTriggerClear(parkedTrigger, latestRects)).toEqual({
      left: 1164,
      top: 288
    })

    // Opposite: FindBar closes -> style.top returns 72px -> 12px and keep-clear rect + trigger restore.
    rerender(<KeepClearHarness geometry={baseGeo} />)
    expect(aside.style.top).toBe('12px')
    await waitFor(() => {
      expect(latestRects).toEqual([
        { left: 1106, top: 84, right: 1342, bottom: 220, paneBottom: 832 }
      ])
    })
    expect(keepFloatingTerminalTriggerClear(parkedTrigger, latestRects)).toEqual({
      left: 1164,
      top: 230
    })

    // In-flow 32px top banner shifts docked memo 12 -> 40 -> 12 and updates floating terminal keep-clear live.
    const bannerOpenGeo = computeChatMarginLayout({
      containerWidth: 1424,
      containerHeight: 760,
      contentMaxWidthCss: '46rem',
      headerHeightPx: 24,
      headerRightOccupiedStartPx: 1350,
      inFlowTopPx: 32,
      hasMessageRail: true
    })
    expect(bannerOpenGeo.memoDockedTopPx).toBe(40)
    rerender(<KeepClearHarness geometry={bannerOpenGeo} />)
    expect(aside.style.top).toBe('40px')
    await waitFor(() => {
      expect(latestRects).toEqual([
        { left: 1106, top: 112, right: 1342, bottom: 248, paneBottom: 832 }
      ])
    })
    expect(keepFloatingTerminalTriggerClear(parkedTrigger, latestRects)).toEqual({
      left: 1164,
      top: 256
    })
    rerender(<KeepClearHarness geometry={baseGeo} />)
    expect(aside.style.top).toBe('12px')
    await waitFor(() => {
      expect(latestRects).toEqual([
        { left: 1106, top: 84, right: 1342, bottom: 220, paneBottom: 832 }
      ])
    })
  })

  it('tracks in-flow worker top banner mount/unmount live with zero remeasures on countdown ticks and parks narrow pills below banner', async () => {
    const { MockResizeObserver, observed, triggerAll } = createMockResizeObserver()
    vi.stubGlobal('ResizeObserver', MockResizeObserver)
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame')

    const root = document.createElement('div')
    root.style.setProperty('--chat-content-max-width', '46rem')
    const header = document.createElement('div')
    header.className = 'pane-title-bar'
    const scrollHost = document.createElement('div')
    scrollHost.setAttribute('data-native-chat-scroll', '')
    const marginsLayer = document.createElement('div')
    marginsLayer.setAttribute('data-chat-margins-layer', 'true')
    root.append(header, scrollHost, marginsLayer)
    document.body.append(root)

    let scrollerOffsetPx = 0
    let scrollerRectReads = 0
    root.getBoundingClientRect = () => makeRect(0, 40, 1440, 900)
    header.getBoundingClientRect = () => makeRect(0, 40, 1440, 24)
    scrollHost.getBoundingClientRect = () => {
      scrollerRectReads += 1
      return makeRect(0, 40 + scrollerOffsetPx, 1440, 900 - scrollerOffsetPx)
    }

    let latestGeometry: ChatMarginGeometry = EMPTY_CHAT_MARGIN_GEOMETRY
    let renderCount = 0
    const { unmount } = render(
      <GeometryProbe
        rootElement={root}
        onGeometry={(geo) => {
          renderCount += 1
          latestGeometry = geo
        }}
      />
    )
    expect([
      latestGeometry.treeDockedTopPx,
      latestGeometry.memoDockedTopPx,
      latestGeometry.topInsetPx
    ]).toEqual([12, 12, 24])
    expect(observed.has(scrollHost)).toBe(true)

    // Mount worker auto-close banner -> both sides clear 32px banner (40/40) and banner is observed.
    const { banner, liveStatus, titleEl, progressEl } = createWorkerBannerDom()

    scrollerOffsetPx = 32
    await act(async () => {
      root.insertBefore(banner, scrollHost)
    })
    await waitFor(() => {
      expect(latestGeometry.treeDockedTopPx).toBe(40)
      expect(latestGeometry.memoDockedTopPx).toBe(40)
    })
    expect(latestGeometry.topInsetPx).toBe(32)
    expect(observed.has(banner)).toBe(true)

    // Countdown ticks (text node edit, textContent child replacement, live region update, progress scaleX)
    // must trigger ZERO scheduled rAFs, ZERO scroller rect remeasures, and ZERO React re-renders.
    const geometryBeforeTicks = latestGeometry
    const rendersBeforeTicks = renderCount
    const rafCallsBeforeTicks = rafSpy.mock.calls.length
    const scrollerReadsBeforeTicks = scrollerRectReads

    await act(async () => {
      if (titleEl.firstChild) {
        titleEl.firstChild.nodeValue = '已完成 · 1:25后关闭'
      }
      progressEl.style.transform = 'scaleX(0.71)'
      titleEl.textContent = '已完成 · 1:24后关闭'
      liveStatus.textContent = 'Worker finished · closes soon'
      progressEl.style.transform = 'scaleX(0.70)'
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(rafSpy.mock.calls.length).toBe(rafCallsBeforeTicks)
    expect(scrollerRectReads).toBe(scrollerReadsBeforeTicks)
    expect(renderCount).toBe(rendersBeforeTicks)
    expect(latestGeometry).toBe(geometryBeforeTicks)

    // Rendered wide docked tree anchor & memo panel apply 40px top.
    const topStyle = (el: HTMLElement, sel: string) => el.querySelector<HTMLElement>(sel)?.style.top
    const treeView = render(<TreeAnchorFixture geometry={latestGeometry} />)
    const memoView = renderDockedMemo(latestGeometry)
    expect(topStyle(treeView.container, '[data-session-tree-anchor="mini"]')).toBe('40px')
    expect(topStyle(memoView.container, '[data-session-memo-panel="docked"]')).toBe('40px')
    treeView.unmount()
    memoView.unmount()

    // Narrow 429x938 pane with 32px in-flow banner parks pills at top=40 (never top=6 or footer) and avoids FindBar;
    // removing the banner restores top=6 header pills clearing .pane-title-actions.
    const pills = (g: ChatMarginGeometry) => [
      g.leftPillPlacement,
      g.rightPillPlacement,
      g.leftPillTopPx,
      g.rightPillTopPx
    ]
    const expectPill = (v: { container: HTMLElement; unmount: () => void }, sel: string) => {
      const btn = v.container.querySelector<HTMLButtonElement>(sel)!
      expect([btn.dataset.pillPlacement, btn.style.top]).toEqual(['header', '40px'])
      v.unmount()
    }
    const actions = document.createElement('div')
    actions.className = 'pane-title-actions'
    header.append(actions)
    root.getBoundingClientRect = () => makeRect(0, 40, 429, 938)
    header.getBoundingClientRect = () => makeRect(0, 40, 429, 24)
    actions.getBoundingClientRect = () => makeRect(354, 40, 75, 24)
    const narrowWithBanner = readMeasuredChatMarginGeometry(root)
    expect(pills(narrowWithBanner)).toEqual(['header', 'header', 40, 40])
    expect(narrowWithBanner.leftPillLeftPx + narrowWithBanner.leftPillWidthPx).toBeLessThan(
      429 - narrowWithBanner.rightPillRightPx - narrowWithBanner.rightPillWidthPx
    )
    expectPill(
      render(<TreeAnchorFixture geometry={narrowWithBanner} />),
      '[data-session-tree-trigger="true"]'
    )
    expectPill(renderDockedMemo(narrowWithBanner), '[data-session-memo-trigger="true"]')

    const narrowFindBar = document.createElement('div')
    narrowFindBar.setAttribute('data-native-chat-find-bar', 'true')
    narrowFindBar.getBoundingClientRect = () => makeRect(73, 80, 340, 36)
    root.append(narrowFindBar)
    const narrowBannerFind = readMeasuredChatMarginGeometry(root)
    expect(pills(narrowBannerFind)).toEqual(['header', 'header', 40, 40])
    expect(429 - narrowBannerFind.rightPillRightPx).toBeLessThanOrEqual(69)
    // B2: 409px narrow pane + FindBar parks below FindBar (top=84) instead of dropping to footer@908.
    root.getBoundingClientRect = () => makeRect(0, 40, 409, 938)
    narrowFindBar.getBoundingClientRect = () => makeRect(53, 80, 340, 36)
    expect(pills(readMeasuredChatMarginGeometry(root))).toEqual(['header', 'header', 84, 84])
    root.getBoundingClientRect = () => makeRect(0, 40, 429, 938)
    narrowFindBar.remove()

    scrollerOffsetPx = 0
    const narrowNoBanner = readMeasuredChatMarginGeometry(root)
    expect(pills(narrowNoBanner)).toEqual(['header', 'header', 6, 6])
    expect(429 - narrowNoBanner.rightPillRightPx).toBeLessThanOrEqual(350)
    actions.remove()
    scrollerOffsetPx = 32

    // Restore wide rect and unmount banner ("保持打开") -> returns live to 12/12/24.
    root.getBoundingClientRect = () => makeRect(0, 40, 1440, 900)
    header.getBoundingClientRect = () => makeRect(0, 40, 1440, 24)
    scrollerOffsetPx = 0
    act(() => banner.remove())
    await waitFor(() => {
      expect(latestGeometry.treeDockedTopPx).toBe(12)
      expect(latestGeometry.memoDockedTopPx).toBe(12)
    })
    expect(latestGeometry.topInsetPx).toBe(24)

    // Generic fallback channel: unknown future in-flow banner resizes [data-native-chat-scroll].
    scrollerOffsetPx = 36
    act(() => triggerAll())
    await waitFor(() => {
      expect(latestGeometry.treeDockedTopPx).toBe(44)
      expect(latestGeometry.memoDockedTopPx).toBe(44)
    })
    expect(latestGeometry.topInsetPx).toBe(36)
    unmount()
  })
})
