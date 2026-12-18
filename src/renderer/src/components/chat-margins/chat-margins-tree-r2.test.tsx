// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { useRef } from 'react'
import { waitFor, cleanup, fireEvent, render } from '@testing-library/react'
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
import { computeSessionTreeLayout, computeSideBranchCollapseIds } from './chat-margins-tree-layout'
import {
  TREE_PANEL_MIN_HEIGHT_PX,
  TREE_PANEL_MIN_WIDTH_PX,
  clampTreePanelRect,
  computeTreeTooltipPosition
} from './chat-margins-tree-panel-geometry'
import { buildCurrentLineageAnchor, resolveTreeAnchorPillBudget } from './SessionTreeAnchor'
import { SessionTreePanel } from './SessionTreePanel'

const copy = getChatMarginsCopy('zh')

function mkNode(
  id: string,
  parentId: string | null,
  kind: ChatMarginTreeNode['kind'],
  label: string,
  status: ChatMarginTreeNode['status'],
  extra?: Partial<ChatMarginTreeNode>
): ChatMarginTreeNode {
  return {
    id,
    parentId,
    kind,
    sessionId: kind === 'item' ? null : `s-${id}`,
    dispatchId: null,
    botItemId: null,
    workspaceId: 'wt-1',
    environmentId: null,
    label,
    meta: '',
    createdAt: 100,
    isCurrent: false,
    status,
    ...extra
  }
}

function createFiveNodeTree(): ChatMarginTreeModel {
  return {
    rootId: 'root',
    currentNodeId: 'w-cm',
    clearedFromSessionId: null,
    truncated: false,
    nodes: [
      mkNode('root', null, 'root', 'Orca Dev CTO · 主聊天', 'idle', { meta: '根会话' }),
      mkNode('g-v32', 'root', 'item', 'v3.2 交付', 'settled', {
        botItemId: 'item-32',
        meta: '任务组'
      }),
      mkNode('w-cm', 'root', 'worker', '留白调研', 'working', {
        dispatchId: 'disp-cm',
        meta: '进行中 · Gemini',
        isCurrent: true
      }),
      mkNode('v32-1a', 'g-v32', 'worker', '1A 后端契约', 'done', {
        dispatchId: 'disp-1a',
        meta: '待收尾'
      }),
      mkNode('cm-fork', 'w-cm', 'fork', '布局方案对比', 'needs', { meta: '等你处理' })
    ]
  }
}

function createSingleNodeTree(): ChatMarginTreeModel {
  return {
    rootId: 'solo',
    currentNodeId: 'solo',
    clearedFromSessionId: null,
    truncated: false,
    nodes: [mkNode('solo', null, 'root', '独立单会话', 'idle', { isCurrent: true })]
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
    const chainNodes: ChatMarginTreeNode[] = Array.from({ length: 5 }, (_, idx) =>
      mkNode(
        `n${idx}`,
        idx === 0 ? null : `n${idx - 1}`,
        idx === 0 ? 'root' : 'fork',
        `链节点 ${idx}`,
        idx === 4 ? 'working' : 'idle',
        { createdAt: idx + 1, isCurrent: idx === 4 }
      )
    )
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

  it('constrains 200-char detail tooltip within canvas clearance (B4), caps degraded pills within budget (B5), and compacts narrow toolbars (B6)', async () => {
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
    await waitFor(() => expect(Number(worldSplit.dataset.treeScale)).toBeGreaterThan(beforeZoom))

    // B5 & B13: degraded pills obey 960px margin / 76px header budget while keeping compact total count & aria/title summary.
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
    expect(budget960.showNodeCount).toBe(true)
    expect(budget960.compactCount).toBe(true)
    expect(budget960.showActiveText).toBe(false)

    rerender(<PrefsHarness tree={createFiveNodeTree()} containerWidth={960} />)
    const pill960 = container.querySelector<HTMLButtonElement>(
      '[data-session-tree-trigger="true"]'
    )!
    expect(Number(pill960.dataset.pillMaxWidth)).toBe(budget960.maxWidthPx)
    expect(pill960.querySelector('.orca-cm-pill-meta')).toBeNull()
    expect(pill960.textContent).toBe(`${copy.treeBadgeLabel}·5`)
    expect(pill960.getAttribute('aria-label')).toContain('共 5 个关联节点')
    expect(pill960.title).toContain('共 5 个关联节点')

    rerender(<PrefsHarness tree={createFiveNodeTree()} containerWidth={600} />)
    const pillHeader = container.querySelector<HTMLButtonElement>(
      '[data-session-tree-trigger="true"]'
    )!
    expect(pillHeader.dataset.pillPlacement).toBe('header')
    expect(Number(pillHeader.dataset.pillMaxWidth)).toBe(76)
    expect(pillHeader.classList.contains('is-tight-count')).toBe(true)
    expect(pillHeader.querySelector('.orca-cm-pill-meta')).toBeNull()
    expect(pillHeader.textContent).toBe(`${copy.treeBadgeLabel}·5`)
    expect(pillHeader.getAttribute('aria-label')).toContain('共 5 个关联节点')
    expect(pillHeader.getAttribute('aria-label')).toContain('1 等你')
    expect(pillHeader.title).toContain('共 5 个关联节点')

    // 290px full-width all-idle multi-node pill & compact 24px icon pill still expose total node count in aria/title.
    const idleFive: ChatMarginTreeModel = {
      ...createFiveNodeTree(),
      nodes: createFiveNodeTree().nodes.map((n) => ({ ...n, status: 'idle' as const }))
    }
    rerender(<PrefsHarness tree={idleFive} containerWidth={290} contentMaxWidthCss="none" />)
    const pill290 = container.querySelector<HTMLButtonElement>(
      '[data-session-tree-trigger="true"]'
    )!
    expect(Number(pill290.dataset.pillMaxWidth)).toBeLessThanOrEqual(76)
    expect(pill290.textContent).toBe(`${copy.treeBadgeLabel}·5`)
    expect(pill290.getAttribute('aria-label')).toContain('共 5 个关联节点')
    expect(pill290.title).toContain('共 5 个关联节点')

    const compactGeo = computeChatMarginLayout({
      containerWidth: 260,
      containerHeight: 700,
      contentMaxWidthCss: 'none',
      headerLeftOccupiedEndPx: 120,
      headerRightOccupiedStartPx: 190
    })
    expect(compactGeo.leftPillCompact).toBe(true)
    const enCopy = getChatMarginsCopy('en')
    const { container: compactBox } = render(
      <SessionTreePanel
        tree={createFiveNodeTree()}
        geometry={compactGeo}
        panelOpen={false}
        pinned
        layoutDir="horizontal"
        panelRect={null}
        copy={enCopy}
        onChangePanelOpen={() => undefined}
        onChangePinned={() => undefined}
        onChangeLayoutDir={() => undefined}
        onCommitPanelRect={() => undefined}
        onResetPanelRect={() => undefined}
        onSelectNode={() => undefined}
      />
    )
    const compactTrigger = compactBox.querySelector<HTMLButtonElement>(
      '[data-session-tree-trigger="true"]'
    )!
    expect(compactTrigger.getAttribute('aria-label')).toContain('5 related nodes')
    expect(compactTrigger.title).toContain('5 related nodes')
    expect(compactTrigger.querySelector('[data-status-indicator="needs"]')).not.toBeNull()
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

    // Wide->narrow unmount mid-drag (pointer released while section unmounted) must not revive stale liveRect or is-interacting.
    const wideRect2 = { left: 250, top: 250, width: 504, height: 412 }
    setChatMarginTreePanelRect(wideRect2)
    rerender(
      <PrefsHarness
        tree={createFiveNodeTree()}
        containerWidth={1440}
        containerHeight={820}
        sessionKey="local:b7-unmount"
      />
    )
    const wideHead = container.querySelector<HTMLDivElement>('[data-session-tree-head="true"]')!
    fireEvent.pointerDown(wideHead, { button: 0, pointerId: 19, clientX: 300, clientY: 265 })
    fireEvent.pointerMove(wideHead, { pointerId: 19, clientX: 380, clientY: 305 })
    const draggedWide = container.querySelector<HTMLElement>(
      '[data-session-tree-panel="floating"]'
    )!
    expect(draggedWide.style.left).toBe('330px')
    expect(draggedWide.classList.contains('is-interacting')).toBe(true)

    rerender(
      <PrefsHarness
        tree={createFiveNodeTree()}
        containerWidth={680}
        containerHeight={820}
        sessionKey="local:b7-unmount"
      />
    )
    expect(container.querySelector('[data-session-tree-panel="floating"]')).toBeNull()

    rerender(
      <PrefsHarness
        tree={createFiveNodeTree()}
        containerWidth={1440}
        containerHeight={820}
        sessionKey="local:b7-unmount"
      />
    )
    const restoredWide = container.querySelector<HTMLElement>(
      '[data-session-tree-panel="floating"]'
    )!
    expect(restoredWide.style.left).toBe('250px')
    expect(restoredWide.style.top).toBe('250px')
    expect(restoredWide.classList.contains('is-interacting')).toBe(false)
    expect(readChatMarginsPrefs().treePanelRect).toEqual(wideRect2)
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

    // Default pinned Escape from trigger AND ordinary chat body closes panel and restores focus to trigger (B8).
    setChatMarginTreePanelOpen(false)
    setChatMarginTreePinned(true)
    rerender(
      <div>
        <PrefsHarness tree={createFiveNodeTree()} containerWidth={1440} />
      </div>
    )
    const pinnedTrigger = container.querySelector<HTMLButtonElement>(
      '[data-session-tree-trigger="true"]'
    )!
    pinnedTrigger.focus()
    fireEvent.click(pinnedTrigger)
    expect(container.querySelector('[data-session-tree-panel="floating"]')).not.toBeNull()
    fireEvent.keyDown(pinnedTrigger, { key: 'Escape', bubbles: true, cancelable: true })
    expect(container.querySelector('[data-session-tree-panel="floating"]')).toBeNull()
    expect(document.activeElement).toBe(pinnedTrigger)

    fireEvent.click(pinnedTrigger)
    const bodyEl = container.querySelector<HTMLElement>('[data-chat-outside="true"]')!
    bodyEl.tabIndex = -1
    bodyEl.focus()
    fireEvent.keyDown(bodyEl, { key: 'Escape', bubbles: true, cancelable: true })
    expect(container.querySelector('[data-session-tree-panel="floating"]')).toBeNull()
    expect(document.activeElement).toBe(pinnedTrigger)

    // Hidden pane (isVisible=false) never responds to Escape.
    setChatMarginTreePanelOpen(true)
    setChatMarginTreePinned(false)
    rerender(<PrefsHarness tree={createFiveNodeTree()} containerWidth={1440} isVisible={false} />)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(readChatMarginsPrefs().treePanelOpen).toBe(true)
  })

  it('scopes unpinned outside-click dismissal per pane so split wide panes never close each other (B14)', () => {
    setChatMarginTreePanelOpen(true)
    setChatMarginTreePinned(false)
    const onSelectA = vi.fn()

    function SplitPane({ paneId, onSelect }: { paneId: string; onSelect?: (id: string) => void }) {
      const rootRef = useRef<HTMLDivElement | null>(null)
      const prefs = useChatMarginsPrefs()
      const geometry = computeChatMarginLayout({
        containerWidth: 1200,
        containerHeight: 760,
        contentMaxWidthCss: '46rem'
      })
      return (
        <div ref={rootRef} data-native-chat-root="true" data-pane-id={paneId}>
          <div data-pane-body={paneId}>Chat transcript {paneId}</div>
          <SessionTreePanel
            rootRef={rootRef}
            sessionKey={`local:${paneId}`}
            isVisible
            tree={createFiveNodeTree()}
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
            onSelectNode={(item) => onSelect?.(item.node.id)}
          />
        </div>
      )
    }

    const { container } = render(
      <div>
        <SplitPane paneId="a" onSelect={onSelectA} />
        <SplitPane paneId="b" />
      </div>
    )
    const paneA = container.querySelector<HTMLElement>('[data-pane-id="a"]')!
    expect(container.querySelectorAll('[data-session-tree-panel="floating"]').length).toBe(2)

    // Clicking a card or Pin button inside Pane A must NOT be misclassified as outside click by Pane B.
    const cardA = paneA.querySelector<HTMLElement>('[data-tree-node-id="root"]')!
    fireEvent.pointerDown(cardA)
    fireEvent.click(cardA)
    expect(onSelectA).toHaveBeenCalledWith('root')
    expect(readChatMarginsPrefs().treePanelOpen).toBe(true)
    expect(container.querySelectorAll('[data-session-tree-panel="floating"]').length).toBe(2)

    const anchorA = paneA.querySelector<HTMLElement>('[data-session-tree-anchor="mini"]')!
    fireEvent.pointerDown(anchorA)
    expect(readChatMarginsPrefs().treePanelOpen).toBe(true)

    // Opposite path: clicking ordinary chat body inside Pane A closes the unpinned panel cleanly.
    fireEvent.pointerDown(paneA.querySelector<HTMLElement>('[data-pane-body="a"]')!)
    expect(readChatMarginsPrefs().treePanelOpen).toBe(false)
    expect(container.querySelectorAll('[data-session-tree-panel="floating"]').length).toBe(0)
  })

  it('skips non-navigable item group parents in mini anchor and never falls back to collapsing hidden branches (B11)', () => {
    const itemGroupTree: ChatMarginTreeModel = {
      rootId: 'root',
      currentNodeId: 'worker-cur',
      clearedFromSessionId: null,
      truncated: false,
      nodes: [
        mkNode('root', null, 'root', '主控会话', 'idle'),
        mkNode('item-108', 'root', 'item', '#108 派生树任务组', 'working', { botItemId: '108' }),
        mkNode('worker-cur', 'item-108', 'worker', '当前 Worker', 'working', {
          dispatchId: 'd-worker',
          botItemId: '108',
          isCurrent: true
        })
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
