// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatMarginTreeModel, ChatMarginTreeNode } from './chat-margins-contracts'
import { computeChatMarginLayout } from './chat-margins-geometry'
import { getChatMarginsCopy } from './chat-margins-i18n'
import { openChatMarginTreeNode } from './chat-margins-navigation'
import {
  CHAT_MARGINS_PREFS_STORAGE_KEY,
  readChatMarginsPrefs,
  resetChatMarginTreePanelRect,
  resetChatMarginsPrefsForTest,
  setChatMarginTreeLayoutDir,
  setChatMarginTreePanelOpen,
  setChatMarginTreePanelRect,
  setChatMarginTreePinned,
  useChatMarginsPrefs
} from './chat-margins-prefs'
import {
  TREE_CAMERA_MIN_SCALE,
  TREE_FIT_MIN_SCALE,
  computeFitTreeCamera,
  computeSessionTreeLayout,
  computeSideBranchCollapseIds,
  zoomTreeCameraAtPoint
} from './chat-margins-tree-layout'
import {
  TREE_PANEL_MIN_HEIGHT_PX,
  TREE_PANEL_MIN_WIDTH_PX,
  clampTreePanelRect,
  computeTreeTooltipPosition
} from './chat-margins-tree-panel-geometry'
import { buildCurrentLineageAnchor, resolveTreeAnchorPillBudget } from './SessionTreeAnchor'
import { SessionTreePanel } from './SessionTreePanel'

const copy = getChatMarginsCopy('zh')

function createFiveNodeTree(): ChatMarginTreeModel {
  return {
    rootId: 'root',
    currentNodeId: 'w-cm',
    clearedFromSessionId: null,
    truncated: false,
    nodes: [
      {
        id: 'root',
        parentId: null,
        kind: 'root',
        sessionId: 's-root',
        dispatchId: null,
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: 'Orca Dev CTO · 主聊天',
        meta: '根会话',
        status: 'idle',
        createdAt: 100,
        isCurrent: false
      },
      {
        id: 'g-v32',
        parentId: 'root',
        kind: 'item',
        sessionId: null,
        dispatchId: null,
        botItemId: 'item-32',
        workspaceId: 'wt-1',
        environmentId: null,
        label: 'v3.2 交付',
        meta: '任务组',
        status: 'settled',
        createdAt: 200,
        isCurrent: false
      },
      {
        id: 'w-cm',
        parentId: 'root',
        kind: 'worker',
        sessionId: 's-cm',
        dispatchId: 'disp-cm',
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: '留白调研',
        meta: '进行中 · Gemini',
        status: 'working',
        createdAt: 300,
        isCurrent: true
      },
      {
        id: 'v32-1a',
        parentId: 'g-v32',
        kind: 'worker',
        sessionId: 's-1a',
        dispatchId: 'disp-1a',
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: '1A 后端契约',
        meta: '待收尾',
        status: 'done',
        createdAt: 400,
        isCurrent: false
      },
      {
        id: 'cm-fork',
        parentId: 'w-cm',
        kind: 'fork',
        sessionId: 's-fork',
        dispatchId: null,
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: '布局方案对比',
        meta: '等你处理',
        status: 'needs',
        createdAt: 500,
        isCurrent: false
      }
    ]
  }
}

function createSingleNodeTree(): ChatMarginTreeModel {
  return {
    rootId: 'solo',
    currentNodeId: 'solo',
    clearedFromSessionId: null,
    truncated: false,
    nodes: [
      {
        id: 'solo',
        parentId: null,
        kind: 'root',
        sessionId: 's-solo',
        dispatchId: null,
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: '独立单会话',
        meta: '',
        status: 'idle',
        createdAt: 100,
        isCurrent: true
      }
    ]
  }
}

function PrefsHarness({
  tree,
  containerWidth,
  containerHeight = 760,
  sessionKey = 'local:s-1',
  contentMaxWidthCss = '46rem',
  isVisible = true,
  onSelectNode
}: {
  tree: ChatMarginTreeModel
  containerWidth: number
  containerHeight?: number
  sessionKey?: string
  contentMaxWidthCss?: string
  isVisible?: boolean
  onSelectNode?: (nodeId: string, hasToggleBranch: boolean) => void
}) {
  const prefs = useChatMarginsPrefs()
  const geometry = computeChatMarginLayout({
    containerWidth,
    containerHeight,
    contentMaxWidthCss
  })
  return (
    <div data-chat-outside="true">
      <SessionTreePanel
        sessionKey={sessionKey}
        isVisible={isVisible}
        tree={tree}
        geometry={geometry}
        panelOpen={prefs.treePanelOpen}
        pinned={prefs.treePinned}
        layoutDir={prefs.treeLayoutDir}
        panelRect={prefs.treePanelRect}
        copy={copy}
        onChangePanelOpen={setChatMarginTreePanelOpen}
        onChangePinned={setChatMarginTreePinned}
        onChangeLayoutDir={setChatMarginTreeLayoutDir}
        onCommitPanelRect={setChatMarginTreePanelRect}
        onResetPanelRect={resetChatMarginTreePanelRect}
        onSelectNode={(item, toggleBranch) => onSelectNode?.(item.node.id, Boolean(toggleBranch))}
      />
    </div>
  )
}

describe('chat-margins-tree v2 isolation, frame geometry, and regressions', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetChatMarginsPrefsForTest()
  })

  afterEach(() => {
    cleanup()
    window.localStorage.clear()
    resetChatMarginsPrefsForTest()
  })

  it('degrades single-session and narrow viewports to compact pill and isolates narrow overlay from persisted wide prefs', () => {
    const savedWideRect = { left: 48, top: 72, width: 460, height: 360 }
    setChatMarginTreePanelRect(savedWideRect)
    setChatMarginTreePanelOpen(false)

    // Single-node session on wide screen degrades to quiet compact pill rather than mini anchor.
    const { container, rerender } = render(
      <PrefsHarness tree={createSingleNodeTree()} containerWidth={1440} sessionKey="local:solo" />
    )
    expect(container.querySelector('[data-session-tree-anchor="mini"]')).toBeNull()
    const soloTrigger = container.querySelector<HTMLButtonElement>(
      '[data-session-tree-trigger="true"]'
    )!
    expect(soloTrigger.dataset.treeSingle).toBe('true')
    expect(soloTrigger.classList.contains('is-quiet')).toBe(true)

    // Narrow viewport (560px) degrades multi-node tree to header/edge compact pill.
    rerender(
      <PrefsHarness tree={createFiveNodeTree()} containerWidth={560} sessionKey="local:narrow-a" />
    )
    expect(container.querySelector('[data-session-tree-anchor="pill"]')).not.toBeNull()
    expect(container.querySelector('[data-session-tree-panel="floating"]')).toBeNull()

    // Open, drag, and resize floating panel in narrow mode.
    fireEvent.click(container.querySelector('[data-session-tree-trigger="true"]')!)
    const narrowPanel = container.querySelector<HTMLElement>(
      '[data-session-tree-panel="floating"]'
    )!
    expect(narrowPanel.dataset.treeMode).toBe('narrow')

    const head = container.querySelector<HTMLDivElement>('[data-session-tree-head="true"]')!
    fireEvent.pointerDown(head, { button: 0, pointerId: 1, clientX: 100, clientY: 60 })
    fireEvent.pointerMove(head, { pointerId: 1, clientX: 180, clientY: 140 })
    fireEvent.pointerUp(head, { pointerId: 1 })

    const rzSe = container.querySelector<HTMLDivElement>('[data-tree-resize="se"]')!
    fireEvent.pointerDown(rzSe, { button: 0, pointerId: 2, clientX: 400, clientY: 400 })
    fireEvent.pointerMove(rzSe, { pointerId: 2, clientX: 330, clientY: 310 })
    fireEvent.pointerUp(rzSe, { pointerId: 2 })

    // Wide persisted prefs MUST remain completely unpolluted by narrow actions.
    expect(readChatMarginsPrefs().treePanelOpen).toBe(false)
    expect(readChatMarginsPrefs().treePanelRect).toEqual(savedWideRect)

    // Switching sessions while narrow isolates transient overlay per session.
    rerender(
      <PrefsHarness tree={createFiveNodeTree()} containerWidth={560} sessionKey="local:narrow-b" />
    )
    expect(container.querySelector('[data-session-tree-panel="floating"]')).toBeNull()

    // Returning to wide viewport keeps wide closed state and restores exact persisted wide rect on open.
    rerender(
      <PrefsHarness tree={createFiveNodeTree()} containerWidth={1440} sessionKey="local:narrow-a" />
    )
    expect(container.querySelector('[data-session-tree-panel="floating"]')).toBeNull()
    fireEvent.click(container.querySelector('[data-session-tree-trigger="true"]')!)
    const widePanel = container.querySelector<HTMLElement>('[data-session-tree-panel="floating"]')!
    expect(widePanel.dataset.treeMode).toBe('wide')
    expect(widePanel.style.left).toBe('48px')
    expect(widePanel.style.top).toBe('72px')
    expect(widePanel.style.width).toBe('460px')
    expect(widePanel.style.height).toBe('360px')
  })

  it('supports drag threshold, e/s/se resize clamping, maximize/restore, header double-click reset, pin outside-click, and Escape focus restore', () => {
    const { container } = render(
      <PrefsHarness tree={createFiveNodeTree()} containerWidth={1440} containerHeight={820} />
    )

    const trigger = container.querySelector<HTMLButtonElement>(
      '[data-session-tree-trigger="true"]'
    )!
    trigger.focus()
    fireEvent.click(trigger)

    const panel = container.querySelector<HTMLElement>('[data-session-tree-panel="floating"]')!
    const head = container.querySelector<HTMLDivElement>('[data-session-tree-head="true"]')!
    const initialLeft = Number.parseInt(panel.style.left, 10)
    const initialWidth = Number.parseInt(panel.style.width, 10)

    // Sub-threshold movement (< 4px) does not move or commit rect.
    fireEvent.pointerDown(head, { button: 0, pointerId: 1, clientX: 100, clientY: 60 })
    fireEvent.pointerMove(head, { pointerId: 1, clientX: 102, clientY: 61 })
    fireEvent.pointerUp(head, { pointerId: 1 })
    expect(readChatMarginsPrefs().treePanelRect).toBeNull()

    // Drag across chat body (> 4px) moves freely and persists clamped rect.
    fireEvent.pointerDown(head, { button: 0, pointerId: 2, clientX: 100, clientY: 60 })
    fireEvent.pointerMove(head, { pointerId: 2, clientX: 420, clientY: 180 })
    fireEvent.pointerUp(head, { pointerId: 2 })
    expect(readChatMarginsPrefs().treePanelRect?.left).toBe(initialLeft + 320)

    // Resize below minimum clamps strictly to >= 300x240.
    const rzSe = container.querySelector<HTMLDivElement>('[data-tree-resize="se"]')!
    fireEvent.pointerDown(rzSe, { button: 0, pointerId: 3, clientX: 800, clientY: 500 })
    fireEvent.pointerMove(rzSe, { pointerId: 3, clientX: 100, clientY: 100 })
    fireEvent.pointerUp(rzSe, { pointerId: 3 })
    expect(readChatMarginsPrefs().treePanelRect?.width).toBe(TREE_PANEL_MIN_WIDTH_PX)
    expect(readChatMarginsPrefs().treePanelRect?.height).toBe(TREE_PANEL_MIN_HEIGHT_PX)

    // Resize e and s handles expand cleanly within pane bounds.
    const rzE = container.querySelector<HTMLDivElement>('[data-tree-resize="e"]')!
    fireEvent.pointerDown(rzE, { button: 0, pointerId: 4, clientX: 500, clientY: 200 })
    fireEvent.pointerMove(rzE, { pointerId: 4, clientX: 620, clientY: 200 })
    fireEvent.pointerUp(rzE, { pointerId: 4 })
    expect(readChatMarginsPrefs().treePanelRect?.width).toBe(TREE_PANEL_MIN_WIDTH_PX + 120)

    // Maximize expands to ~88% x 84% centered without erasing saved rect; Restore brings saved rect back.
    const maxBtn = container.querySelector<HTMLButtonElement>('[data-tree-maximize-btn="true"]')!
    fireEvent.click(maxBtn)
    expect(panel.dataset.treeMaximized).toBe('true')
    expect(Number.parseInt(panel.style.width, 10)).toBeGreaterThan(1200)
    fireEvent.click(maxBtn)
    expect(panel.dataset.treeMaximized).toBe('false')
    expect(Number.parseInt(panel.style.width, 10)).toBe(TREE_PANEL_MIN_WIDTH_PX + 120)

    // Double-click header resets position/size back to default rect.
    fireEvent.doubleClick(head)
    expect(readChatMarginsPrefs().treePanelRect).toBeNull()
    expect(Number.parseInt(panel.style.width, 10)).toBe(initialWidth)

    // Pinned (default true): clicking outside chat keeps panel open.
    const outside = container.querySelector<HTMLElement>('[data-chat-outside="true"]')!
    fireEvent.pointerDown(outside)
    expect(container.querySelector('[data-session-tree-panel="floating"]')).not.toBeNull()

    // Unpin: clicking outside chat auto-collapses floating panel.
    const pinBtn = container.querySelector<HTMLButtonElement>('[data-tree-pin-btn="true"]')!
    expect(pinBtn.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(pinBtn)
    expect(readChatMarginsPrefs().treePinned).toBe(false)
    fireEvent.pointerDown(outside)
    expect(container.querySelector('[data-session-tree-panel="floating"]')).toBeNull()

    // Reopen and press Escape: closes panel and restores focus to trigger.
    fireEvent.click(trigger)
    expect(container.querySelector('[data-session-tree-panel="floating"]')).not.toBeNull()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(container.querySelector('[data-session-tree-panel="floating"]')).toBeNull()
    expect(document.activeElement).toBe(trigger)

    // Extreme container shrink clamping keeps panel strictly inside pane safe bounds.
    const clampedTiny = clampTreePanelRect(
      { left: 900, top: 700, width: 600, height: 500 },
      280,
      240,
      38
    )
    expect(clampedTiny.left).toBeGreaterThanOrEqual(8)
    expect(clampedTiny.top).toBeGreaterThanOrEqual(38)
    expect(clampedTiny.left + clampedTiny.width).toBeLessThanOrEqual(280 - 8)
    expect(clampedTiny.top + clampedTiny.height).toBeLessThanOrEqual(240 - 8)
  })

  it('preserves existing v1 memo prefs across tree v2 upgrades and actions and keeps reduced-motion fallback in CSS', () => {
    window.localStorage.setItem(
      CHAT_MARGINS_PREFS_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        treeSpanPreset: 'compact',
        treePanelCollapsed: false,
        memoCollapsed: true,
        memoLifted: true,
        memoPosition: { left: 512, top: 128 },
        preferredBriefModelId: 'opt-mini'
      })
    )
    resetChatMarginsPrefsForTest()

    const loaded = readChatMarginsPrefs()
    expect(loaded.treePanelOpen).toBe(false)
    expect(loaded.memoCollapsed).toBe(true)
    expect(loaded.memoLifted).toBe(true)
    expect(loaded.memoPosition).toEqual({ left: 512, top: 128 })
    expect(loaded.preferredBriefModelId).toBe('opt-mini')

    // Operate all tree prefs setters and verify memo prefs stay bit-for-bit untouched.
    setChatMarginTreePanelOpen(true)
    setChatMarginTreeLayoutDir('vertical')
    setChatMarginTreePinned(false)
    setChatMarginTreePanelRect({ left: 60, top: 80, width: 420, height: 320 })
    setChatMarginTreePanelOpen(false)

    resetChatMarginsPrefsForTest()
    const reloaded = readChatMarginsPrefs()
    expect(reloaded.memoCollapsed).toBe(true)
    expect(reloaded.memoLifted).toBe(true)
    expect(reloaded.memoPosition).toEqual({ left: 512, top: 128 })
    expect(reloaded.preferredBriefModelId).toBe('opt-mini')
    expect(reloaded.treeLayoutDir).toBe('vertical')
    expect(reloaded.treePinned).toBe(false)
    expect(reloaded.treePanelRect).toEqual({ left: 60, top: 80, width: 420, height: 320 })

    // Verify reduced-motion fallback disables working spinner animation cleanly.
    const css = readFileSync(resolve(__dirname, 'chat-margins.css'), 'utf8')
    expect(css).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*\.orca-cm-sdot\.is-working\s*\{[^}]*animation:\s*none;/
    )
  })

  it('keeps pure ancestor chains intact on fold-siblings and auto-expands collapsed ancestors on focus-current (B2)', () => {
    const chainNodes: ChatMarginTreeNode[] = Array.from({ length: 5 }, (_, idx) => ({
      id: `n${idx}`,
      parentId: idx === 0 ? null : `n${idx - 1}`,
      kind: idx === 0 ? 'root' : 'fork',
      sessionId: `s-${idx}`,
      dispatchId: null,
      botItemId: null,
      workspaceId: 'wt-1',
      environmentId: null,
      label: `链节点 ${idx}`,
      meta: '',
      status: idx === 4 ? 'working' : 'idle',
      createdAt: idx + 1,
      isCurrent: idx === 4
    }))
    const chainTree: ChatMarginTreeModel = {
      rootId: 'n0',
      currentNodeId: 'n4',
      clearedFromSessionId: null,
      truncated: false,
      nodes: chainNodes
    }

    const chainLayout = computeSessionTreeLayout({
      nodes: chainNodes,
      rootId: 'n0',
      currentNodeId: 'n4',
      direction: 'horizontal',
      collapsedIds: new Set()
    })
    expect([...computeSideBranchCollapseIds(chainLayout, 'n4')]).toEqual([])

    setChatMarginTreePanelOpen(true)
    const { container } = render(<PrefsHarness tree={chainTree} containerWidth={1440} />)
    expect(container.querySelector('[data-tree-fold-siblings-btn="true"]')).toBeNull()

    // Manually fold ancestor n1 -> hides n4, then focus-current must auto-expand n1 and center n4.
    fireEvent.click(container.querySelector('[data-tree-fold-btn="n1"]')!)
    expect(container.querySelector('[data-tree-node-id="n4"]')).toBeNull()
    expect(container.querySelector('[data-tree-fold-siblings-btn="true"]')?.textContent).toBe(
      '展开全部'
    )

    fireEvent.click(container.querySelector('[data-tree-focus-btn="true"]')!)
    expect(container.querySelector('[data-tree-node-id="n4"]')).not.toBeNull()
    const world = container.querySelector<HTMLElement>('[data-tree-world="true"]')!
    expect(Number(world.dataset.treeScale)).toBeGreaterThanOrEqual(0.92)
  })

  it('anchors wheel zoom and pan to live DOMMatrix transform mid-smooth transition without drift (B3)', () => {
    setChatMarginTreePanelOpen(true)
    const { container } = render(<PrefsHarness tree={createFiveNodeTree()} containerWidth={1440} />)
    const canvas = container.querySelector<HTMLDivElement>('[data-session-tree-canvas="true"]')!
    const world = container.querySelector<HTMLElement>('[data-tree-world="true"]')!
    canvas.getBoundingClientRect = () => ({
      x: 20,
      y: 80,
      left: 20,
      top: 80,
      width: 480,
      height: 360,
      right: 500,
      bottom: 440,
      toJSON: () => ({})
    })

    // Trigger smooth Fit View transition so `.is-smooth` is active while target differs from live rendered matrix.
    fireEvent.click(container.querySelector('[data-tree-fit-btn="true"]')!)
    expect(world.classList.contains('is-smooth')).toBe(true)

    const origGetComputedStyle = window.getComputedStyle.bind(window)
    const styleSpy = vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      const style = origGetComputedStyle(el, pseudo)
      if (el === world) {
        return new Proxy(style, {
          get: (target, prop, receiver) =>
            prop === 'transform'
              ? 'matrix(0.75, 0, 0, 0.75, -240, 115)'
              : Reflect.get(target, prop, receiver)
        })
      }
      return style
    })

    const cursorX = 345
    const cursorY = 90
    const worldBeforeX = (cursorX - -240) / 0.75
    const worldBeforeY = (cursorY - 115) / 0.75

    const wheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120 })
    Object.defineProperties(wheel, {
      clientX: { value: 20 + cursorX },
      clientY: { value: 80 + cursorY }
    })
    fireEvent(canvas, wheel)

    expect(world.classList.contains('is-smooth')).toBe(false)
    const nextScale = Number(world.dataset.treeScale)
    const nextX = Number(world.dataset.treeCamX)
    const nextY = Number(world.dataset.treeCamY)
    expect(nextScale).toBeCloseTo(0.75 * 1.12, 3)
    expect(Math.abs((cursorX - nextX) / nextScale - worldBeforeX)).toBeLessThan(0.5)
    expect(Math.abs((cursorY - nextY) / nextScale - worldBeforeY)).toBeLessThan(0.5)

    // Panning mid-smooth transition also takes over live matrix scale/translation cleanly.
    fireEvent.click(container.querySelector('[data-tree-fit-btn="true"]')!)
    expect(world.classList.contains('is-smooth')).toBe(true)
    fireEvent.pointerDown(canvas, { button: 0, pointerId: 9, clientX: 100, clientY: 100 })
    fireEvent.pointerMove(canvas, { pointerId: 9, clientX: 140, clientY: 130 })
    fireEvent.pointerUp(canvas, { pointerId: 9 })
    expect(world.classList.contains('is-smooth')).toBe(false)
    expect(Number(world.dataset.treeScale)).toBeCloseTo(0.75, 3)
    expect(Number(world.dataset.treeCamX)).toBeCloseTo(-200, 1)
    expect(Number(world.dataset.treeCamY)).toBeCloseTo(145, 1)

    styleSpy.mockRestore()
  })

  it('constrains 200-char detail tooltip within canvas clearance (B4), caps degraded pills within budget (B5), and compacts narrow toolbars (B6)', () => {
    // B4: measured 200-char tooltip on 300x240 panel stays inside canvas and above bottom toolbar.
    const clampedTip = computeTreeTooltipPosition({
      anchorX: 250,
      anchorY: 165,
      viewportWidth: 298,
      viewportHeight: 180,
      tipWidth: 248,
      tipHeight: 185,
      bottomClearancePx: 48
    })
    expect(clampedTip.top).toBeGreaterThanOrEqual(8)
    expect(clampedTip.maxHeight).toBeLessThanOrEqual(180 - 48 - 8)
    expect(clampedTip.top + Math.min(185, clampedTip.maxHeight)).toBeLessThanOrEqual(180 - 48)
    expect(clampedTip.left + Math.min(248, clampedTip.maxWidth)).toBeLessThanOrEqual(298 - 8)

    // Rendered 200-char Chinese title node on 300x240 panel renders bounded scrollable tooltip.
    const longLabel = `${'超长标题测试'.repeat(33)}结尾`
    expect(longLabel.length).toBe(200)
    const longTree = createFiveNodeTree()
    longTree.nodes[2] = { ...longTree.nodes[2]!, label: longLabel }
    setChatMarginTreePanelOpen(true)
    setChatMarginTreePanelRect({ left: 20, top: 44, width: 300, height: 240 })
    const { container, rerender } = render(<PrefsHarness tree={longTree} containerWidth={1440} />)
    fireEvent.mouseEnter(container.querySelector('[data-tree-node-id="w-cm"]')!, {
      clientX: 260,
      clientY: 200
    })
    const tipEl = container.querySelector<HTMLElement>('[data-session-tree-tooltip="true"]')!
    expect(tipEl.textContent).toContain(longLabel)
    expect(Number.parseInt(tipEl.style.maxHeight, 10)).toBeGreaterThan(0)
    expect(
      Number.parseInt(tipEl.style.top, 10) + Number.parseInt(tipEl.style.maxHeight, 10)
    ).toBeLessThanOrEqual(240 - 38 - 48)

    // B6: 300x240 min panel (< 360px) and 290px split switch toolbar to compact icon mode with accessible '+' button.
    const minToolbar = container.querySelector<HTMLElement>('[data-session-tree-toolbar="true"]')!
    expect(minToolbar.dataset.toolbarCompact).toBe('true')
    expect(minToolbar.classList.contains('is-compact')).toBe(true)
    const zoomInMin = container.querySelector<HTMLButtonElement>('[data-tree-zoom-in-btn="true"]')!
    expect(zoomInMin.getAttribute('aria-label')).toBe(copy.treeZoomIn)
    expect(
      container.querySelector('[data-tree-focus-btn="true"]')?.getAttribute('aria-label')
    ).toBe(copy.treeFocusCurrent)

    rerender(<PrefsHarness tree={longTree} containerWidth={290} containerHeight={700} />)
    fireEvent.click(container.querySelector('[data-session-tree-trigger="true"]')!)
    const splitToolbar = container.querySelector<HTMLElement>('[data-session-tree-toolbar="true"]')!
    expect(splitToolbar.dataset.toolbarCompact).toBe('true')
    const worldSplit = container.querySelector<HTMLElement>('[data-tree-world="true"]')!
    const beforeZoom = Number(worldSplit.dataset.treeScale)
    fireEvent.click(container.querySelector('[data-tree-zoom-in-btn="true"]')!)
    expect(Number(worldSplit.dataset.treeScale)).toBeGreaterThan(beforeZoom)

    // B5: degraded pill obeys 960px margin budget and 76px header slot budget without intruding into transcript.
    const geo960 = computeChatMarginLayout({
      containerWidth: 960,
      containerHeight: 760,
      contentMaxWidthCss: '46rem'
    })
    const budget960 = resolveTreeAnchorPillBudget(geo960)
    expect(geo960.leftPillPlacement).toBe('margin')
    expect(geo960.leftPillLeftPx + budget960.maxWidthPx).toBeLessThanOrEqual(
      geo960.leftMarginPx - 12
    )
    expect(budget960.showActiveText).toBe(false)

    rerender(<PrefsHarness tree={createFiveNodeTree()} containerWidth={960} />)
    const pill960 = container.querySelector<HTMLButtonElement>(
      '[data-session-tree-trigger="true"]'
    )!
    expect(Number(pill960.dataset.pillMaxWidth)).toBe(budget960.maxWidthPx)
    expect(pill960.querySelector('.orca-cm-pill-meta')).toBeNull()

    rerender(<PrefsHarness tree={createFiveNodeTree()} containerWidth={600} />)
    const pillHeader = container.querySelector<HTMLButtonElement>(
      '[data-session-tree-trigger="true"]'
    )!
    expect(pillHeader.dataset.pillPlacement).toBe('header')
    expect(Number(pillHeader.dataset.pillMaxWidth)).toBe(76)
    expect(pillHeader.querySelector('.orca-cm-pill-meta')).toBeNull()
    expect(pillHeader.textContent).toBe(copy.treeBadgeLabel)
  })

  it('isolates narrow maximize and cross-mode drag from wide display and persisted prefs (B7)', () => {
    const savedWideRect = { left: 250, top: 250, width: 300, height: 240 }
    setChatMarginTreePanelRect(savedWideRect)
    setChatMarginTreePanelOpen(true)

    const { container, rerender } = render(
      <PrefsHarness tree={createFiveNodeTree()} containerWidth={1440} containerHeight={820} />
    )
    const widePanelBefore = container.querySelector<HTMLElement>(
      '[data-session-tree-panel="floating"]'
    )!
    expect(widePanelBefore.dataset.treeMaximized).toBe('false')
    expect(widePanelBefore.style.width).toBe('300px')

    // Shrink to 680px narrow, open overlay, maximize narrow panel.
    rerender(
      <PrefsHarness tree={createFiveNodeTree()} containerWidth={680} containerHeight={820} />
    )
    fireEvent.click(container.querySelector('[data-session-tree-trigger="true"]')!)
    fireEvent.click(container.querySelector('[data-tree-maximize-btn="true"]')!)
    expect(
      container.querySelector<HTMLElement>('[data-session-tree-panel="floating"]')?.dataset
        .treeMaximized
    ).toBe('true')

    // Return to 1440px wide: wide panel MUST NOT inherit narrow maximized state and restores exact 300x240 rect.
    rerender(
      <PrefsHarness tree={createFiveNodeTree()} containerWidth={1440} containerHeight={820} />
    )
    const widePanelAfter = container.querySelector<HTMLElement>(
      '[data-session-tree-panel="floating"]'
    )!
    expect(widePanelAfter.dataset.treeMode).toBe('wide')
    expect(widePanelAfter.dataset.treeMaximized).toBe('false')
    expect(widePanelAfter.style.left).toBe('250px')
    expect(widePanelAfter.style.top).toBe('250px')
    expect(widePanelAfter.style.width).toBe('300px')
    expect(widePanelAfter.style.height).toBe('240px')

    // Cross-mode drag started in narrow mode and released after switching to wide MUST NOT pollute wide savedRect.
    rerender(
      <PrefsHarness tree={createFiveNodeTree()} containerWidth={680} containerHeight={820} />
    )
    const narrowHead = container.querySelector<HTMLDivElement>('[data-session-tree-head="true"]')!
    fireEvent.pointerDown(narrowHead, { button: 0, pointerId: 12, clientX: 120, clientY: 70 })
    fireEvent.pointerMove(narrowHead, { pointerId: 12, clientX: 200, clientY: 160 })
    rerender(
      <PrefsHarness tree={createFiveNodeTree()} containerWidth={1440} containerHeight={820} />
    )
    fireEvent.pointerUp(
      container.querySelector<HTMLDivElement>('[data-session-tree-head="true"]')!,
      { pointerId: 12 }
    )
    expect(readChatMarginsPrefs().treePanelRect).toEqual(savedWideRect)
  })

  it('yields Escape to Subagent Sheet, Memo menu, and inputs while still closing when focused inside tree panel (B8)', () => {
    setChatMarginTreePanelOpen(true)
    setChatMarginTreePinned(true)
    const onSheetEscape = vi.fn((e: KeyboardEvent) => e.preventDefault())

    const { container, rerender } = render(
      <div>
        <PrefsHarness tree={createFiveNodeTree()} containerWidth={1440} />
        <div role="dialog" data-native-chat-subagent-sheet="" tabIndex={-1}>
          <button type="button" data-sheet-inner="true">
            Sheet Action
          </button>
        </div>
        <div data-session-memo-panel="docked">
          <div role="menu" data-memo-model-menu="true">
            <button type="button" data-menu-inner="true">
              Model Option
            </button>
          </div>
        </div>
        <textarea data-composer-input="true" />
      </div>
    )

    // Pinned tree + focus in Subagent Sheet: Escape reaches sheet, does NOT close tree or steal focus.
    const sheetBtn = container.querySelector<HTMLButtonElement>('[data-sheet-inner="true"]')!
    sheetBtn.addEventListener('keydown', onSheetEscape)
    sheetBtn.focus()
    fireEvent.keyDown(sheetBtn, { key: 'Escape', bubbles: true, cancelable: true })
    expect(onSheetEscape).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[data-session-tree-panel="floating"]')).not.toBeNull()
    expect(document.activeElement).toBe(sheetBtn)

    // Unpinned tree + focus in memo menu or textarea: Escape does NOT close tree.
    fireEvent.click(container.querySelector('[data-tree-pin-btn="true"]')!)
    const menuBtn = container.querySelector<HTMLButtonElement>('[data-menu-inner="true"]')!
    menuBtn.focus()
    fireEvent.keyDown(menuBtn, { key: 'Escape', bubbles: true, cancelable: true })
    expect(container.querySelector('[data-session-tree-panel="floating"]')).not.toBeNull()

    const textarea = container.querySelector<HTMLTextAreaElement>('[data-composer-input="true"]')!
    textarea.focus()
    fireEvent.keyDown(textarea, { key: 'Escape', bubbles: true, cancelable: true })
    expect(container.querySelector('[data-session-tree-panel="floating"]')).not.toBeNull()

    // Opposite path: pinned tree + focus INSIDE tree panel -> Escape closes panel and restores focus to trigger.
    fireEvent.click(container.querySelector('[data-tree-pin-btn="true"]')!)
    const trigger = container.querySelector<HTMLButtonElement>(
      '[data-session-tree-trigger="true"]'
    )!
    const card = container.querySelector<HTMLElement>('[data-tree-node-id="w-cm"]')!
    card.focus()
    fireEvent.keyDown(card, { key: 'Escape', bubbles: true, cancelable: true })
    expect(container.querySelector('[data-session-tree-panel="floating"]')).toBeNull()
    expect(document.activeElement).toBe(trigger)

    // Hidden pane (isVisible=false) never responds to Escape.
    setChatMarginTreePanelOpen(true)
    setChatMarginTreePinned(false)
    rerender(<PrefsHarness tree={createFiveNodeTree()} containerWidth={1440} isVisible={false} />)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(readChatMarginsPrefs().treePanelOpen).toBe(true)
  })

  it('fits 13+ node deep chains completely in explicit Fit View and never reverse-jumps on wheel zoom from < 0.25 (B10)', () => {
    const deep13: ChatMarginTreeNode[] = Array.from({ length: 13 }, (_, idx) => ({
      id: `n${idx}`,
      parentId: idx === 0 ? null : `n${idx - 1}`,
      kind: idx === 0 ? 'root' : 'fork',
      sessionId: `s-${idx}`,
      dispatchId: null,
      botItemId: null,
      workspaceId: 'wt-1',
      environmentId: null,
      label: `深链 ${idx}`,
      meta: '',
      status: 'done',
      createdAt: idx + 1,
      isCurrent: idx === 12
    }))
    const layout = computeSessionTreeLayout({
      nodes: deep13,
      rootId: 'n0',
      currentNodeId: 'n12',
      direction: 'horizontal',
      collapsedIds: new Set()
    })
    const fitCam = computeFitTreeCamera(layout, 502, 374, { smartInitial: false })
    expect(fitCam.scale).toBeLessThan(TREE_CAMERA_MIN_SCALE)
    expect(fitCam.scale).toBeGreaterThanOrEqual(TREE_FIT_MIN_SCALE)
    for (const item of layout.nodes) {
      const left = item.x * fitCam.scale + fitCam.x
      const right = (item.x + item.width) * fitCam.scale + fitCam.x
      const top = item.y * fitCam.scale + fitCam.y
      const bottom = (item.y + item.height) * fitCam.scale + fitCam.y
      expect(left).toBeGreaterThanOrEqual(0)
      expect(right).toBeLessThanOrEqual(502)
      expect(top).toBeGreaterThanOrEqual(0)
      expect(bottom).toBeLessThanOrEqual(374)
    }

    // Zooming out from < 0.25 Fit View stays put (never jumps upward to 0.25).
    const afterOut = zoomTreeCameraAtPoint(fitCam, 250, 180, 1 / 1.12)
    expect(afterOut).toEqual(fitCam)

    // Zooming in from < 0.25 advances smoothly without sudden jump to 0.25 and preserves cursor anchor.
    let cam = fitCam
    const cursorX = 320
    const cursorY = 140
    const worldX = (cursorX - cam.x) / cam.scale
    const worldY = (cursorY - cam.y) / cam.scale
    const step1 = zoomTreeCameraAtPoint(cam, cursorX, cursorY, 1.12)
    expect(step1.scale).toBeCloseTo(fitCam.scale * 1.12, 4)
    expect(step1.scale).toBeLessThan(TREE_CAMERA_MIN_SCALE)
    expect(Math.abs((cursorX - step1.x) / step1.scale - worldX)).toBeLessThan(0.5)
    expect(Math.abs((cursorY - step1.y) / step1.scale - worldY)).toBeLessThan(0.5)
    for (let i = 0; i < 10; i += 1) {
      cam = zoomTreeCameraAtPoint(cam, cursorX, cursorY, 1.12)
    }
    expect(cam.scale).toBeGreaterThanOrEqual(TREE_CAMERA_MIN_SCALE)
    expect(Math.abs((cursorX - cam.x) / cam.scale - worldX)).toBeLessThan(0.5)
  })

  it('skips non-navigable item group parents in mini anchor and never falls back to collapsing hidden branches (B11)', () => {
    const itemGroupTree: ChatMarginTreeModel = {
      rootId: 'root',
      currentNodeId: 'worker-cur',
      clearedFromSessionId: null,
      truncated: false,
      nodes: [
        {
          id: 'root',
          parentId: null,
          kind: 'root',
          sessionId: 's-root',
          dispatchId: null,
          botItemId: null,
          workspaceId: 'wt-1',
          environmentId: null,
          label: '主控会话',
          meta: '',
          status: 'idle',
          createdAt: 1,
          isCurrent: false
        },
        {
          id: 'item-108',
          parentId: 'root',
          kind: 'item',
          sessionId: null,
          dispatchId: null,
          botItemId: '108',
          workspaceId: 'wt-1',
          environmentId: null,
          label: '#108 派生树任务组',
          meta: '',
          status: 'working',
          createdAt: 2,
          isCurrent: false
        },
        {
          id: 'worker-cur',
          parentId: 'item-108',
          kind: 'worker',
          sessionId: 's-worker',
          dispatchId: 'd-worker',
          botItemId: '108',
          workspaceId: 'wt-1',
          environmentId: null,
          label: '当前 Worker',
          meta: '',
          status: 'working',
          createdAt: 3,
          isCurrent: true
        }
      ]
    }

    const anchorInfo = buildCurrentLineageAnchor(itemGroupTree)
    expect(anchorInfo.parentNode?.id).toBe('root')

    const onSelectNode = vi.fn()
    const { container, rerender } = render(
      <PrefsHarness tree={itemGroupTree} containerWidth={1440} onSelectNode={onSelectNode} />
    )
    const parentBtn = container.querySelector<HTMLButtonElement>(
      '[data-tree-anchor-parent="root"]'
    )!
    expect(parentBtn).not.toBeNull()
    expect(container.querySelector('[data-tree-anchor-parent="item-108"]')).toBeNull()
    fireEvent.click(parentBtn)
    expect(onSelectNode).toHaveBeenCalledWith('root', false)

    // Direct navigation call without toggleBranch returns noop rather than toggling a branch.
    expect(
      openChatMarginTreeNode({
        node: itemGroupTree.nodes[1]!,
        currentWorktreeId: 'wt-1',
        target: { kind: 'local' },
        paneKey: 'pane-1'
      })
    ).toBe('noop')

    // No navigable ancestor at all -> omits misleading parent jump button completely.
    const noNavParentTree: ChatMarginTreeModel = {
      rootId: 'item-only',
      currentNodeId: 'worker-cur',
      clearedFromSessionId: null,
      truncated: false,
      nodes: [
        { ...itemGroupTree.nodes[1]!, id: 'item-only', parentId: null },
        { ...itemGroupTree.nodes[2]!, parentId: 'item-only' }
      ]
    }
    expect(buildCurrentLineageAnchor(noNavParentTree).parentNode).toBeNull()
    rerender(<PrefsHarness tree={noNavParentTree} containerWidth={1440} />)
    expect(container.querySelector('[data-tree-anchor-parent]')).toBeNull()
  })
})
