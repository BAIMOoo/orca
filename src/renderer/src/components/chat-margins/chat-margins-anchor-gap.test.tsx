// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatMarginTreeModel } from './chat-margins-contracts'
import {
  CHAT_MARGIN_DOCKED_GAP_PX,
  CHAT_MARGIN_DOCKED_TOP_MIN_PX,
  CHAT_MARGIN_HEADER_PILL_TOP_PX,
  computeChatMarginLayout,
  EMPTY_CHAT_MARGIN_GEOMETRY,
  resolveFloatingMemoBox,
  type ChatMarginGeometry
} from './chat-margins-geometry'
import { getChatMarginsCopy } from './chat-margins-i18n'
import {
  clampTreePanelRect,
  getDefaultTreePanelRect,
  getMaximizedTreePanelRect
} from './chat-margins-tree-panel-geometry'
import { SessionMemoPanel } from './SessionMemoPanel'
import { SessionTreeAnchor } from './SessionTreeAnchor'
import { readMeasuredChatMarginGeometry, useChatMarginGeometry } from './use-chat-margin-geometry'

const copy = getChatMarginsCopy('zh')

function makeRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({ left, top, width, height })
  }
}

const sampleTree: ChatMarginTreeModel = {
  rootId: 'root-1',
  currentNodeId: 'child-1',
  clearedFromSessionId: null,
  truncated: false,
  nodes: [
    {
      id: 'root-1',
      parentId: null,
      kind: 'root',
      sessionId: 's-root',
      dispatchId: null,
      botItemId: null,
      workspaceId: null,
      environmentId: null,
      label: '父会话',
      meta: '',
      status: 'done',
      createdAt: null,
      isCurrent: false
    },
    {
      id: 'child-1',
      parentId: 'root-1',
      kind: 'worker',
      sessionId: 's-child',
      dispatchId: null,
      botItemId: null,
      workspaceId: null,
      environmentId: null,
      label: '当前派生会话',
      meta: '',
      status: 'working',
      createdAt: null,
      isCurrent: true
    }
  ]
}

function GeometryProbe({
  rootElement,
  onGeometry
}: {
  rootElement: HTMLElement
  onGeometry: (geometry: ChatMarginGeometry) => void
}): React.JSX.Element {
  const rootRef = useRef<HTMLElement | null>(rootElement)
  rootRef.current = rootElement
  const { geometry } = useChatMarginGeometry({
    rootRef,
    groupId: undefined,
    tabId: 'tab-1',
    isVisible: true,
    contentMaxWidthToken: '46rem'
  })
  onGeometry(geometry)
  return (
    <output
      data-probe-tree-top={geometry.treeDockedTopPx}
      data-probe-memo-top={geometry.memoDockedTopPx}
      data-probe-top-inset={geometry.topInsetPx}
    />
  )
}

function renderDockedMemo(geometry: ChatMarginGeometry) {
  return render(
    <SessionMemoPanel
      rootRef={{ current: null }}
      sessionKey="local:s-child"
      geometry={geometry}
      isVisible
      collapsed={false}
      lifted={false}
      floatingPosition={null}
      preferredModelId={null}
      brief={null}
      notes={[]}
      preClearMemo={null}
      preClearCarried={false}
      generating={false}
      errorMessage={null}
      models={[
        {
          id: 'm1',
          agentId: 'codex',
          model: 'gpt-5-mini',
          label: 'GPT-5 Mini',
          isDefault: true,
          leavesCliHistory: false
        },
        {
          id: 'm2',
          agentId: 'claude',
          model: 'haiku',
          label: 'Claude Haiku',
          isDefault: false,
          leavesCliHistory: false
        }
      ]}
      copy={copy}
      onLoadModels={() => undefined}
      onSelectModelId={() => undefined}
      onChangeCollapsed={() => undefined}
      onCommitFloatingPosition={() => undefined}
      onResetDock={() => undefined}
      onTriggerBrief={() => undefined}
      onAddNote={() => true}
      onUpdateNote={() => true}
      onDeleteNote={() => true}
      onCarryOverPreClear={() => true}
    />
  )
}

describe('chat-margins anchor top gap (Scheme B)', () => {
  afterEach(() => {
    cleanup()
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  it('measures real 24px header and Bot Topic badge bottom so treeDockedTopPx hugs badge while memoDockedTopPx stays 12px', () => {
    expect(EMPTY_CHAT_MARGIN_GEOMETRY.topInsetPx).toBe(CHAT_MARGIN_DOCKED_TOP_MIN_PX)
    expect(EMPTY_CHAT_MARGIN_GEOMETRY.treeDockedTopPx).toBe(CHAT_MARGIN_DOCKED_TOP_MIN_PX)
    expect(EMPTY_CHAT_MARGIN_GEOMETRY.memoDockedTopPx).toBe(CHAT_MARGIN_DOCKED_TOP_MIN_PX)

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
    expect(topicCompactBadge.treeDockedTopPx).toBe(20 + CHAT_MARGIN_DOCKED_GAP_PX)
    expect(topicCompactBadge.memoDockedTopPx).toBe(CHAT_MARGIN_DOCKED_TOP_MIN_PX)

    // Badge bottom relative to root top: (44 + 20) - 40 = 24px -> 24 + 8 = 32px.
    badge.getBoundingClientRect = () => makeRect(16, 44, 118, 20)
    const topicTallBadge = readMeasuredChatMarginGeometry(root)
    expect(topicTallBadge.topInsetPx).toBe(24)
    expect(topicTallBadge.treeDockedTopPx).toBe(24 + CHAT_MARGIN_DOCKED_GAP_PX)
    expect(topicTallBadge.memoDockedTopPx).toBe(CHAT_MARGIN_DOCKED_TOP_MIN_PX)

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
    expect(narrowHome.leftPillTopPx).toBe(CHAT_MARGIN_HEADER_PILL_TOP_PX)
    expect(narrowHome.rightPillTopPx).toBe(CHAT_MARGIN_HEADER_PILL_TOP_PX)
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

    const rootRectSpy = vi.spyOn(root, 'getBoundingClientRect')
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

    // Mutations inside [data-native-chat-scroll] and [data-chat-margins-layer] must not trigger re-measure.
    const callsBeforeNoise = rootRectSpy.mock.calls.length
    await act(async () => {
      const msg = document.createElement('div')
      msg.textContent = 'streaming chunk'
      scrollHost.append(msg)
      const memoNote = document.createElement('div')
      marginsLayer.append(memoNote)
      await Promise.resolve()
    })
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)))
    expect(rootRectSpy.mock.calls.length).toBe(callsBeforeNoise)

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
      <SessionTreeAnchor
        tree={sampleTree}
        geometry={topicGeo}
        panelOpen={false}
        copy={copy}
        anchorRef={{ current: null }}
        triggerRef={{ current: null }}
        onOpenPanel={() => undefined}
        onJumpNode={() => undefined}
      />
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
    rerenderTree(
      <SessionTreeAnchor
        tree={sampleTree}
        geometry={plainGeo}
        panelOpen={false}
        copy={copy}
        anchorRef={{ current: null }}
        triggerRef={{ current: null }}
        onOpenPanel={() => undefined}
        onJumpNode={() => undefined}
      />
    )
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

    rerenderTree(
      <SessionTreeAnchor
        tree={sampleTree}
        geometry={marginPillGeo}
        panelOpen={false}
        copy={copy}
        anchorRef={{ current: null }}
        triggerRef={{ current: null }}
        onOpenPanel={() => undefined}
        onJumpNode={() => undefined}
      />
    )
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

    rerenderTree(
      <SessionTreeAnchor
        tree={sampleTree}
        geometry={headerPillGeo}
        panelOpen={false}
        copy={copy}
        anchorRef={{ current: null }}
        triggerRef={{ current: null }}
        onOpenPanel={() => undefined}
        onJumpNode={() => undefined}
      />
    )
    const leftHeaderPill = treeTopicContainer.querySelector<HTMLButtonElement>(
      '[data-session-tree-trigger="true"]'
    )!
    expect(leftHeaderPill.dataset.pillPlacement).toBe('header')
    expect(leftHeaderPill.style.top).toBe('6px')
  })
})
