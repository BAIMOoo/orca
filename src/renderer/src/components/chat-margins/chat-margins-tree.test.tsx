// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ChatMarginTreeLayoutDir,
  ChatMarginTreeModel,
  ChatMarginTreeNode
} from './chat-margins-contracts'
import { computeChatMarginLayout } from './chat-margins-geometry'
import { getChatMarginsCopy } from './chat-margins-i18n'
import {
  CHAT_MARGINS_PREFS_STORAGE_KEY,
  parseChatMarginsPrefs,
  resetChatMarginTreePanelRect,
  resetChatMarginsPrefsForTest,
  setChatMarginTreeLayoutDir,
  setChatMarginTreePanelOpen,
  setChatMarginTreePanelRect,
  setChatMarginTreePinned,
  useChatMarginsPrefs
} from './chat-margins-prefs'
import {
  TREE_CAMERA_MAX_SCALE,
  TREE_CAMERA_MIN_SCALE,
  TREE_FIT_MIN_SCALE,
  computeFitTreeCamera,
  computeSessionTreeLayout,
  zoomTreeCameraAtPoint,
  type PositionedTreeNode
} from './chat-margins-tree-layout'
import { computeTreeTooltipPosition } from './chat-margins-tree-panel-geometry'
import { SessionTreePanel } from './SessionTreePanel'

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
    sessionId: kind === 'item' || kind === 'subagent' ? null : `s-${id}`,
    dispatchId: null,
    botItemId: null,
    workspaceId: kind === 'subagent' ? null : 'wt-1',
    environmentId: null,
    label,
    meta: '',
    status,
    createdAt: 1_700_000_000_000,
    isCurrent: false,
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
      mkNode('g-v32', 'root', 'item', 'v3.2 交付专题任务组', 'settled', {
        botItemId: 'item-32',
        meta: '任务组'
      }),
      mkNode('w-cm', 'root', 'worker', '留白区悬浮画布调研实现', 'working', {
        dispatchId: 'disp-cm',
        meta: '进行中 · Gemini',
        isCurrent: true
      }),
      mkNode('v32-1a', 'g-v32', 'worker', '1A 后端契约与存储', 'done', {
        dispatchId: 'disp-1a',
        meta: '待收尾'
      }),
      mkNode('cm-fork', 'w-cm', 'fork', '布局方案对比与回滚验证', 'needs', {
        meta: '等你处理 · Fork'
      })
    ]
  }
}

function createThirteenNodeTruncatedTree(): ChatMarginTreeModel {
  return {
    rootId: 'c1',
    currentNodeId: 'c4',
    clearedFromSessionId: null,
    truncated: true,
    nodes: [
      mkNode('c1', null, 'root', 'Orca 侧边栏 v3.6 需求总控', 'idle', { meta: 'Bot Home' }),
      mkNode('c2', 'c1', 'item', '#100 派生树悬浮无限画布大改', 'working', {
        botItemId: '100',
        meta: '专题任务组'
      }),
      mkNode('c3', 'c2', 'worker', '只读源码与几何短板审计', 'settled', {
        dispatchId: 'd3',
        meta: '已收尾'
      }),
      mkNode('c4', 'c2', 'worker', '悬浮无限画布交互原型与实现', 'needs', {
        dispatchId: 'd4',
        meta: '等你拍板',
        isCurrent: true
      }),
      mkNode('c4a', 'c4', 'subagent', '子代理 · 核对深浅主题色板规范', 'done', {
        subagentId: 'sub-a',
        meta: '待收尾'
      }),
      mkNode('c4b', 'c4', 'subagent', '子代理 · 核验窄分屏避让规则', 'working', {
        subagentId: 'sub-b',
        meta: '进行中'
      }),
      mkNode('c5', 'c2', 'fork', 'Fork · 实验横向思维导图排布', 'working', { meta: '分支会话' }),
      mkNode('c6', 'c1', 'item', '#106 备忘栏常驻会话发起时间', 'needs', {
        botItemId: '106',
        meta: '任务组'
      }),
      mkNode('c7', 'c6', 'worker', '核查 RPC createdAt 与 /clear 边界', 'done', {
        dispatchId: 'd7',
        meta: '83/83 单测通过'
      }),
      mkNode('c8', 'c6', 'worker', '备忘栏 UI 预览打包冒烟', 'failed', {
        dispatchId: 'd8',
        meta: '异常失败'
      }),
      mkNode('c9', 'c1', 'item', '#104 侧边栏右侧元素纵向对齐', 'working', {
        botItemId: '104',
        meta: '任务组'
      }),
      mkNode('c10', 'c9', 'worker', '状态胶囊与计数像素对齐实现', 'working', {
        dispatchId: 'd10',
        meta: '进行中'
      }),
      mkNode('c11', 'c9', 'worker', '跨家族双主题视觉复核', 'idle', {
        dispatchId: 'd11',
        meta: '空闲'
      })
    ]
  }
}

function PrefsTreeHarness({
  tree,
  containerWidth = 1440,
  containerHeight = 820,
  sessionKey = 'local:s-cm',
  onSelect
}: {
  tree: ChatMarginTreeModel
  containerWidth?: number
  containerHeight?: number
  sessionKey?: string
  onSelect: (id: string) => void
}) {
  const prefs = useChatMarginsPrefs()
  const geometry = computeChatMarginLayout({
    containerWidth,
    containerHeight,
    contentMaxWidthCss: '46rem'
  })
  return (
    <SessionTreePanel
      sessionKey={sessionKey}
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
      onSelectNode={(item) => onSelect(item.node.id)}
    />
  )
}

function assertZeroCardOverlap(
  nodes: readonly PositionedTreeNode[],
  minGapPx: number,
  label: string
) {
  for (let i = 0; i < nodes.length; i += 1) {
    const a = nodes[i]!
    for (let j = i + 1; j < nodes.length; j += 1) {
      const b = nodes[j]!
      const sepX = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width))
      const sepY = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height))
      const gap = Math.max(sepX, sepY)
      expect(gap, `${label}: ${a.node.id} vs ${b.node.id} gap=${gap}`).toBeGreaterThanOrEqual(
        minGapPx
      )
    }
  }
}

describe('chat-margins-tree v2 floating infinite canvas', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetChatMarginsPrefsForTest()
  })

  afterEach(() => {
    cleanup()
    window.localStorage.clear()
    resetChatMarginsPrefsForTest()
  })

  it('defaults collapsed to Scheme B mini anchor with zero cross-body line and opens horizontal Morandi card canvas', () => {
    // Legacy v1 prefs without treePanelOpen must default to closed (false).
    window.localStorage.setItem(
      CHAT_MARGINS_PREFS_STORAGE_KEY,
      JSON.stringify({ version: 1, treeSpanPreset: 'airy', treePanelCollapsed: false })
    )
    const parsed = parseChatMarginsPrefs(
      window.localStorage.getItem(CHAT_MARGINS_PREFS_STORAGE_KEY)
    )
    expect(parsed.treePanelOpen).toBe(false)
    expect(parsed.treePinned).toBe(true)
    expect(parsed.treeLayoutDir).toBe('horizontal')
    expect(parsed.treePanelRect).toBeNull()

    const onSelect = vi.fn()
    const { container } = render(
      <PrefsTreeHarness tree={createFiveNodeTree()} onSelect={onSelect} />
    )

    // Default collapsed: no floating panel, no legacy overview modal, no cross-body anchor line.
    expect(container.querySelector('[data-session-tree-panel="floating"]')).toBeNull()
    expect(container.querySelector('[data-session-tree-overview]')).toBeNull()
    expect(container.querySelector('[data-tree-anchor-line]')).toBeNull()

    // Scheme B mini anchor strip: direct parent -> current -> summary + open trigger.
    const anchor = container.querySelector('[data-session-tree-anchor="mini"]')
    expect(anchor).not.toBeNull()
    const parentJump = container.querySelector<HTMLButtonElement>(
      '[data-tree-anchor-parent="root"]'
    )!
    expect(parentJump.textContent).toContain('↑ Orca Dev CTO · 主聊天')
    expect(container.querySelector('[data-tree-anchor-current="w-cm"]')?.textContent).toContain(
      '留白区悬浮画布调研实现'
    )

    // Clicking direct parent row navigates at 0ms without opening floating panel.
    fireEvent.click(parentJump)
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(onSelect).toHaveBeenCalledWith('root')
    expect(container.querySelector('[data-session-tree-panel="floating"]')).toBeNull()

    // Clicking canvas trigger opens floating panel in default horizontal Morandi card layout.
    const openBtn = container.querySelector<HTMLButtonElement>(
      '[data-session-tree-trigger="true"]'
    )!
    expect(openBtn.textContent).toContain('画布 ↗')
    fireEvent.click(openBtn)

    const panel = container.querySelector('[data-session-tree-panel="floating"]')
    expect(panel).not.toBeNull()
    expect(container.querySelector('[data-tree-anchor-line]')).toBeNull()

    const world = container.querySelector<HTMLElement>('[data-tree-world="true"]')!
    expect(world.dataset.treeDirection).toBe('horizontal')
    expect(container.querySelectorAll('[data-tree-node-id]').length).toBe(5)
    expect(container.querySelectorAll('path[data-tree-edge]').length).toBe(4)
    expect(container.querySelectorAll('path[data-tree-edge="active"]').length).toBe(1)

    // Decoupled kind badge + independent 6-state indicator (working spinner, settled Check SVG).
    const workingCard = container.querySelector('[data-tree-node-id="w-cm"]')!
    expect(workingCard.querySelector('[data-status-indicator="working"]')).not.toBeNull()
    expect(workingCard.textContent).toContain('Worker')
    expect(workingCard.textContent).toContain('进行中')

    const settledCard = container.querySelector('[data-tree-node-id="g-v32"]')!
    const settledIcon = settledCard.querySelector('svg[data-status-indicator="settled"]')
    expect(settledIcon).not.toBeNull()
    expect(settledCard.textContent).toContain('任务组')
    expect(settledCard.textContent).toContain('已收尾')
  })

  it('anchors wheel zoom at cursor (< 0.5px drift), folds via explicit button without navigating, navigates at 0ms, and shows truncated badge', () => {
    setChatMarginTreePanelOpen(true)
    const onSelect = vi.fn()
    const tree = createThirteenNodeTruncatedTree()
    const { container } = render(<PrefsTreeHarness tree={tree} onSelect={onSelect} />)

    // Truncated notice must be visible when tree.truncated === true.
    const truncBadge = container.querySelector('[data-tree-truncated-badge="true"]')
    expect(truncBadge).not.toBeNull()
    expect(truncBadge?.textContent).toBe(copy.treeTruncatedHint)

    // Smart initial view on huge 13-node tree stays readable (>= 0.88), never 0.35x ant-size.
    const world = container.querySelector<HTMLElement>('[data-tree-world="true"]')!
    const initialScale = Number(world.dataset.treeScale)
    expect(initialScale).toBeGreaterThanOrEqual(0.88)

    // Mock canvas viewport bounding rect and wheel-zoom around non-center cursor (310, 190).
    const canvas = container.querySelector<HTMLDivElement>('[data-session-tree-canvas="true"]')!
    canvas.getBoundingClientRect = () => makeRect(20, 80, 480, 360)

    const readCam = () => ({
      x: Number(world.dataset.treeCamX),
      y: Number(world.dataset.treeCamY),
      scale: Number(world.dataset.treeScale)
    })
    const before = readCam()
    const cursorX = 310
    const cursorY = 190
    const worldBeforeX = (cursorX - before.x) / before.scale
    const worldBeforeY = (cursorY - before.y) / before.scale

    const wheelIn = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120 })
    Object.defineProperties(wheelIn, {
      clientX: { value: 20 + cursorX },
      clientY: { value: 80 + cursorY }
    })
    fireEvent(canvas, wheelIn)
    const afterZoomIn = readCam()
    expect(afterZoomIn.scale).toBeGreaterThan(before.scale)
    const worldAfterX = (cursorX - afterZoomIn.x) / afterZoomIn.scale
    const worldAfterY = (cursorY - afterZoomIn.y) / afterZoomIn.scale
    expect(Math.abs(worldAfterX - worldBeforeX)).toBeLessThan(0.5)
    expect(Math.abs(worldAfterY - worldBeforeY)).toBeLessThan(0.5)

    // Zoom back out around a second non-center point and verify cursor world coordinate stays pinned.
    const cursorX2 = 95
    const cursorY2 = 285
    const worldBeforeOutX = (cursorX2 - afterZoomIn.x) / afterZoomIn.scale
    const worldBeforeOutY = (cursorY2 - afterZoomIn.y) / afterZoomIn.scale
    const wheelOut = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 120 })
    Object.defineProperties(wheelOut, {
      clientX: { value: 20 + cursorX2 },
      clientY: { value: 80 + cursorY2 }
    })
    fireEvent(canvas, wheelOut)
    const afterZoomOut = readCam()
    expect(afterZoomOut.scale).toBeLessThan(afterZoomIn.scale)
    expect(
      Math.abs((cursorX2 - afterZoomOut.x) / afterZoomOut.scale - worldBeforeOutX)
    ).toBeLessThan(0.5)
    expect(
      Math.abs((cursorY2 - afterZoomOut.y) / afterZoomOut.scale - worldBeforeOutY)
    ).toBeLessThan(0.5)

    // Pure camera helper strictly clamps to [0.25, 2.0] and preserves cursor world coordinate.
    let zoomed = { x: 45, y: -32, scale: 1 }
    for (let step = 0; step < 30; step += 1) {
      zoomed = zoomTreeCameraAtPoint(zoomed, 275, 165, 0.85)
    }
    expect(zoomed.scale).toBe(TREE_CAMERA_MIN_SCALE)
    for (let step = 0; step < 30; step += 1) {
      zoomed = zoomTreeCameraAtPoint(zoomed, 275, 165, 1.25)
    }
    expect(zoomed.scale).toBe(TREE_CAMERA_MAX_SCALE)

    // Explicit parent fold button collapses subtree in place to +N without triggering navigation.
    const foldBtn = container.querySelector<HTMLButtonElement>('[data-tree-fold-btn="c6"]')!
    expect(foldBtn.textContent).toBe('−')
    fireEvent.click(foldBtn)
    expect(onSelect).not.toHaveBeenCalled()
    expect(container.querySelector('[data-tree-node-id="c7"]')).toBeNull()
    expect(container.querySelector('[data-tree-collapsed-count="c6"]')?.textContent).toBe('+2')

    // Re-expand via +2 button without navigating.
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-tree-fold-btn="c6"]')!)
    expect(onSelect).not.toHaveBeenCalled()
    expect(container.querySelector('[data-tree-node-id="c7"]')).not.toBeNull()

    // Clicking collapsible parent card body AND leaf card body navigates immediately at 0ms.
    fireEvent.click(container.querySelector<HTMLElement>('[data-tree-node-id="c2"]')!)
    expect(onSelect).toHaveBeenCalledWith('c2')
    fireEvent.click(container.querySelector<HTMLElement>('[data-tree-node-id="c10"]')!)
    expect(onSelect).toHaveBeenCalledWith('c10')
    expect(onSelect).toHaveBeenCalledTimes(2)
  })

  it('guarantees zero card overlap (>= 8px gap) across horizontal/vertical directions, wide/deep trees, and cyclic/orphan inputs', () => {
    const directions: readonly ChatMarginTreeLayoutDir[] = ['horizontal', 'vertical']
    const thirteen = createThirteenNodeTruncatedTree()
    const deepChain: ChatMarginTreeModel['nodes'] = Array.from({ length: 16 }, (_, depth) => ({
      id: depth === 0 ? 'root' : `d-${depth}`,
      parentId: depth === 0 ? null : depth === 1 ? 'root' : `d-${depth - 1}`,
      kind: depth === 0 ? ('root' as const) : ('fork' as const),
      sessionId: `s-${depth}`,
      dispatchId: null,
      botItemId: null,
      workspaceId: 'wt-1',
      environmentId: null,
      label: `深链节点 ${depth}`,
      meta: '',
      status: 'done' as const,
      createdAt: depth + 1,
      isCurrent: depth === 15
    }))
    const wideSiblings: ChatMarginTreeModel['nodes'] = [
      deepChain[0]!,
      ...Array.from({ length: 15 }, (_, index) => ({
        id: `w-${index}`,
        parentId: 'root',
        kind: 'worker' as const,
        sessionId: `sw-${index}`,
        dispatchId: `dw-${index}`,
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: `并行 Worker ${index + 1}`,
        meta: '',
        status: 'working' as const,
        createdAt: index + 2,
        isCurrent: index === 7
      }))
    ]
    const cyclicAndOrphan: ChatMarginTreeModel['nodes'] = [
      ...createFiveNodeTree().nodes,
      {
        id: 'cyc-a',
        parentId: 'cyc-b',
        kind: 'worker',
        sessionId: null,
        dispatchId: null,
        botItemId: null,
        workspaceId: null,
        environmentId: null,
        label: 'Cycle A',
        meta: '',
        status: 'idle',
        createdAt: null,
        isCurrent: false
      },
      {
        id: 'cyc-b',
        parentId: 'cyc-a',
        kind: 'worker',
        sessionId: null,
        dispatchId: null,
        botItemId: null,
        workspaceId: null,
        environmentId: null,
        label: 'Cycle B',
        meta: '',
        status: 'idle',
        createdAt: null,
        isCurrent: false
      },
      {
        id: 'orphan-self',
        parentId: 'orphan-self',
        kind: 'fork',
        sessionId: null,
        dispatchId: null,
        botItemId: null,
        workspaceId: null,
        environmentId: null,
        label: 'Self Loop',
        meta: '',
        status: 'failed',
        createdAt: null,
        isCurrent: false
      }
    ]

    for (const direction of directions) {
      for (const [name, nodes, rootId, currentNodeId] of [
        ['single', [deepChain[0]!], 'root', 'root'],
        ['five', createFiveNodeTree().nodes, 'root', 'w-cm'],
        ['thirteen', thirteen.nodes, thirteen.rootId, thirteen.currentNodeId],
        ['deep16', deepChain, 'root', 'd-15'],
        ['wide15', wideSiblings, 'root', 'w-7'],
        ['cyclic-orphan', cyclicAndOrphan, 'root', 'w-cm']
      ] as const) {
        const layout = computeSessionTreeLayout({
          nodes,
          rootId,
          currentNodeId,
          direction,
          collapsedIds: new Set()
        })
        expect(layout.nodes).toHaveLength(nodes.length)
        assertZeroCardOverlap(layout.nodes, 8, `${direction}/${name}`)
      }
    }

    // Smart initial view uses readable focus (>= 0.88) when full fit would shrink below 0.72.
    const bigLayout = computeSessionTreeLayout({
      nodes: thirteen.nodes,
      rootId: thirteen.rootId,
      currentNodeId: thirteen.currentNodeId,
      direction: 'horizontal',
      collapsedIds: new Set()
    })
    const fullFit = computeFitTreeCamera(bigLayout, 460, 340, { smartInitial: false })
    const smartFit = computeFitTreeCamera(bigLayout, 460, 340, { smartInitial: true })
    expect(fullFit.scale).toBeLessThan(0.72)
    expect(smartFit.scale).toBeGreaterThanOrEqual(0.88)
  })

  it('supports canvas pan, direction switch, focus current, fold siblings, and edge-safe hover/focus detail popover', () => {
    setChatMarginTreePanelOpen(true)
    const { container } = render(
      <PrefsTreeHarness tree={createFiveNodeTree()} onSelect={() => undefined} />
    )

    const world = container.querySelector<HTMLElement>('[data-tree-world="true"]')!
    const canvas = container.querySelector<HTMLDivElement>('[data-session-tree-canvas="true"]')!
    canvas.getBoundingClientRect = () => makeRect(0, 0, 480, 360)

    // Pan blank canvas freely with pointer capture.
    const beforePanX = Number(world.dataset.treeCamX)
    fireEvent.pointerDown(canvas, { button: 0, pointerId: 1, clientX: 120, clientY: 120 })
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 210, clientY: 170 })
    fireEvent.pointerUp(canvas, { pointerId: 1 })
    expect(Number(world.dataset.treeCamX)).toBeCloseTo(beforePanX + 90, 1)

    // Focus current keeps readable scale >= 0.92.
    fireEvent.click(container.querySelector('[data-tree-focus-btn="true"]')!)
    expect(Number(world.dataset.treeScale)).toBeGreaterThanOrEqual(0.92)

    // Fold siblings collapses non-ancestor side branch (g-v32) while keeping active path visible.
    const foldSibsBtn = container.querySelector<HTMLButtonElement>(
      '[data-tree-fold-siblings-btn="true"]'
    )!
    expect(foldSibsBtn.textContent).toBe('收起旁支')
    fireEvent.click(foldSibsBtn)
    expect(container.querySelector('[data-tree-node-id="v32-1a"]')).toBeNull()
    expect(container.querySelector('[data-tree-node-id="w-cm"]')).not.toBeNull()
    expect(foldSibsBtn.textContent).toBe('展开全部')
    fireEvent.click(foldSibsBtn)
    expect(container.querySelector('[data-tree-node-id="v32-1a"]')).not.toBeNull()

    // Switch layout direction horizontal -> vertical.
    const dirBtn = container.querySelector<HTMLButtonElement>('[data-tree-dir-btn="true"]')!
    expect(world.dataset.treeDirection).toBe('horizontal')
    fireEvent.click(dirBtn)
    expect(world.dataset.treeDirection).toBe('vertical')

    // Edge-safe hover popover flips away from bottom-right corner and stays inside viewport.
    const tipPos = computeTreeTooltipPosition({
      anchorX: 465,
      anchorY: 345,
      viewportWidth: 480,
      viewportHeight: 360
    })
    expect(tipPos.left + tipPos.maxWidth).toBeLessThanOrEqual(480 - 8)
    expect(tipPos.top).toBeLessThan(345)
    expect(tipPos.top).toBeGreaterThanOrEqual(8)

    const forkCard = container.querySelector<HTMLElement>('[data-tree-node-id="cm-fork"]')!
    fireEvent.mouseEnter(forkCard, { clientX: 460, clientY: 340 })
    const tip = container.querySelector<HTMLElement>('[data-session-tree-tooltip="true"]')!
    expect(tip).not.toBeNull()
    expect(tip.textContent).toContain('布局方案对比与回滚验证')
    expect(tip.textContent).toContain('等你处理')
    expect(Number.parseInt(tip.style.left, 10)).toBeLessThan(460)

    // Keyboard focus also displays detail popover cleanly after hover grace delay hides mouse hover.
    vi.useFakeTimers()
    try {
      fireEvent.mouseLeave(forkCard)
      act(() => {
        vi.advanceTimersByTime(220)
      })
      expect(container.querySelector('[data-session-tree-tooltip="true"]')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
    fireEvent.focus(forkCard)
    expect(container.querySelector('[data-session-tree-tooltip="true"]')).not.toBeNull()
  })

  it('keeps zoomed scale on wheel mid-pan (B12) and makes overflowing long tooltips hoverable, wheel-scrollable without canvas zoom, and keyboard-scrollable (B4)', () => {
    const css = readFileSync(resolve(__dirname, 'chat-margins.css'), 'utf8')
    expect(css).toMatch(/\.orca-cm-tree-tip\s*\{[^}]*pointer-events:\s*none;/)
    expect(css).toMatch(/\.orca-cm-tree-tip\.is-scrollable\s*\{[^}]*pointer-events:\s*auto;/)

    const longLabel = `${'超长中文标题详情验证'.repeat(20)}`
    expect(longLabel.length).toBe(200)
    const tree = createFiveNodeTree()
    tree.nodes[2] = { ...tree.nodes[2]!, label: longLabel }
    setChatMarginTreePanelOpen(true)
    const { container } = render(<PrefsTreeHarness tree={tree} onSelect={() => undefined} />)

    const canvas = container.querySelector<HTMLDivElement>('[data-session-tree-canvas="true"]')!
    const world = container.querySelector<HTMLElement>('[data-tree-world="true"]')!
    canvas.getBoundingClientRect = () => makeRect(0, 0, 504, 412)

    // B12: pan 20px, wheel zoom in while still holding pointer, then pan another 15px -> scale stays zoomed.
    fireEvent.pointerDown(canvas, { button: 0, pointerId: 7, clientX: 100, clientY: 100 })
    fireEvent.pointerMove(canvas, { pointerId: 7, clientX: 120, clientY: 100 })
    const scaleBeforeWheel = Number(world.dataset.treeScale)
    const wheelMidPan = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120 })
    Object.defineProperties(wheelMidPan, {
      clientX: { value: 120 },
      clientY: { value: 100 }
    })
    fireEvent(canvas, wheelMidPan)
    const zoomedScale = Number(world.dataset.treeScale)
    const zoomedX = Number(world.dataset.treeCamX)
    const zoomedY = Number(world.dataset.treeCamY)
    expect(zoomedScale).toBeGreaterThan(scaleBeforeWheel)

    fireEvent.pointerMove(canvas, { pointerId: 7, clientX: 135, clientY: 108 })
    expect(Number(world.dataset.treeScale)).toBeCloseTo(zoomedScale, 4)
    expect(Number(world.dataset.treeCamX)).toBeCloseTo(zoomedX + 15, 1)
    expect(Number(world.dataset.treeCamY)).toBeCloseTo(zoomedY + 8, 1)
    fireEvent.pointerUp(canvas, { pointerId: 7 })

    // B4 & R3-Delta1: non-overflowing tip stays passive; overflowing tip enables .is-scrollable & tabIndex=0.
    const card = container.querySelector<HTMLElement>('[data-tree-node-id="w-cm"]')!
    fireEvent.mouseEnter(card, { clientX: 200, clientY: 140 })
    const tip = container.querySelector<HTMLDivElement>('[data-session-tree-tooltip="true"]')!
    expect(tip.classList.contains('is-scrollable')).toBe(false)
    expect(tip.getAttribute('tabindex')).toBeNull()
    Object.defineProperties(tip, {
      scrollHeight: { value: 200, configurable: true },
      clientHeight: { value: 120, configurable: true }
    })
    fireEvent.mouseEnter(card, { clientX: 201, clientY: 140 })
    expect(tip.classList.contains('is-scrollable')).toBe(true)
    expect(tip.tabIndex).toBe(0)
    vi.useFakeTimers()
    try {
      fireEvent.mouseLeave(card, { relatedTarget: tip })
      fireEvent.mouseEnter(tip)
      act(() => {
        vi.advanceTimersByTime(220)
      })
      expect(container.querySelector('[data-session-tree-tooltip="true"]')).toBe(tip)

      const scaleBeforeTipWheel = Number(world.dataset.treeScale)
      const tipWheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 120 })
      tip.dispatchEvent(tipWheel)
      expect(tip.scrollTop).toBe(80)
      expect(Number(world.dataset.treeScale)).toBeCloseTo(scaleBeforeTipWheel, 4)

      // Pointerdown on tooltip scrollbar does not dismiss tooltip or pan canvas.
      fireEvent.pointerDown(tip, { button: 0, pointerId: 8, clientX: 220, clientY: 160 })
      expect(container.querySelector('[data-session-tree-tooltip="true"]')).toBe(tip)
      expect(canvas.classList.contains('is-panning')).toBe(false)

      // Focus transfer card -> tooltip keeps tooltip open; PageDown/ArrowDown/End scroll to bottom.
      fireEvent.mouseLeave(tip)
      act(() => {
        vi.advanceTimersByTime(220)
      })
      expect(container.querySelector('[data-session-tree-tooltip="true"]')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
    fireEvent.focus(card)
    const tipFocused = container.querySelector<HTMLDivElement>(
      '[data-session-tree-tooltip="true"]'
    )!
    Object.defineProperties(tipFocused, {
      scrollHeight: { value: 200, configurable: true },
      clientHeight: { value: 120, configurable: true }
    })
    fireEvent.keyDown(card, { key: 'PageDown' })
    expect(tipFocused.scrollTop).toBeGreaterThan(0)
    fireEvent.blur(card, { relatedTarget: tipFocused })
    expect(container.querySelector('[data-session-tree-tooltip="true"]')).toBe(tipFocused)
    fireEvent.keyDown(tipFocused, { key: 'End' })
    expect(tipFocused.scrollTop).toBe(80)
    fireEvent.keyDown(tipFocused, { key: 'Home' })
    expect(tipFocused.scrollTop).toBe(0)
  })

  it('keeps tooltips off the trigger pointer in 300x240 panels and preserves hover anchor on click-focus (R3-Delta1)', () => {
    // 300x240 canvas (298x180, toolbar clearance 48): tooltip never covers pointerY across all card positions & lengths.
    const sampleAnchors = [14, 43.32, 55.95, 67.2, 70, 71.84, 78.45, 118, 130]
    for (const anchorY of sampleAnchors) {
      for (const tipHeight of [79, 276]) {
        const pos = computeTreeTooltipPosition({
          anchorX: 113,
          anchorY,
          viewportWidth: 298,
          viewportHeight: 180,
          tipWidth: 248,
          tipHeight,
          bottomClearancePx: 48
        })
        const bottom = pos.top + pos.maxHeight
        expect(pos.top).toBeGreaterThanOrEqual(8)
        expect(bottom).toBeLessThanOrEqual(180 - 48)
        expect(pos.maxHeight).toBeGreaterThanOrEqual(52)
        expect(pos.top >= anchorY + 10 || bottom <= anchorY - 10).toBe(true)
      }
    }

    // Tighter clearance fallback (54px toolbar clearance at exact midpoint) still preserves 52px height & pointer clearance.
    const tight = computeTreeTooltipPosition({
      anchorX: 113,
      anchorY: 67,
      viewportWidth: 298,
      viewportHeight: 180,
      tipWidth: 248,
      tipHeight: 276,
      bottomClearancePx: 54
    })
    expect(tight.top).toBeGreaterThanOrEqual(8)
    expect(tight.top + tight.maxHeight).toBeLessThanOrEqual(180 - 54)
    expect(tight.maxHeight).toBeGreaterThanOrEqual(52)
    expect(tight.top >= 67 + 4 || tight.top + tight.maxHeight <= 67 - 4).toBe(true)

    // Focusing the same card during mouse click keeps hover anchor instead of jumping tooltip onto pointer.
    const onSelect = vi.fn()
    setChatMarginTreePanelOpen(true)
    const { container } = render(
      <PrefsTreeHarness tree={createFiveNodeTree()} onSelect={onSelect} />
    )
    const canvas = container.querySelector<HTMLDivElement>('[data-session-tree-canvas="true"]')!
    canvas.getBoundingClientRect = () => makeRect(0, 0, 502, 374)
    const rootCard = container.querySelector<HTMLElement>('[data-tree-node-id="root"]')!
    fireEvent.mouseEnter(rootCard, { clientX: 190, clientY: 148 })
    const tip = container.querySelector<HTMLElement>('[data-session-tree-tooltip="true"]')!
    const beforeLeft = tip.style.left
    const beforeTop = tip.style.top
    fireEvent.focus(rootCard)
    expect(tip.style.left).toBe(beforeLeft)
    expect(tip.style.top).toBe(beforeTop)
    fireEvent.click(rootCard)
    expect(onSelect).toHaveBeenCalledWith('root')
  })

  it('fits deep chains and 60-200 node wide sibling trees completely in explicit Fit View without reverse-jump on wheel zoom from < 0.25 (B10)', () => {
    const deep13 = Array.from({ length: 13 }, (_, idx) =>
      mkNode(
        `n${idx}`,
        idx === 0 ? null : `n${idx - 1}`,
        idx === 0 ? 'root' : 'fork',
        `深链 ${idx}`,
        'done',
        { isCurrent: idx === 12 }
      )
    )
    const deepLayout = computeSessionTreeLayout({
      nodes: deep13,
      rootId: 'n0',
      currentNodeId: 'n12',
      direction: 'horizontal',
      collapsedIds: new Set()
    })
    const fitCam = computeFitTreeCamera(deepLayout, 502, 374, { smartInitial: false })
    expect(fitCam.scale).toBeLessThan(TREE_CAMERA_MIN_SCALE)
    expect(fitCam.scale).toBeGreaterThanOrEqual(TREE_FIT_MIN_SCALE)
    for (const item of deepLayout.nodes) {
      expect(item.x * fitCam.scale + fitCam.x).toBeGreaterThanOrEqual(0)
      expect((item.x + item.width) * fitCam.scale + fitCam.x).toBeLessThanOrEqual(502)
      expect(item.y * fitCam.scale + fitCam.y).toBeGreaterThanOrEqual(0)
      expect((item.y + item.height) * fitCam.scale + fitCam.y).toBeLessThanOrEqual(374)
    }

    // Zooming out from < 0.25 Fit View stays put; zooming in smoothly advances to >= 0.25 preserving cursor anchor.
    expect(zoomTreeCameraAtPoint(fitCam, 250, 180, 1 / 1.12)).toEqual(fitCam)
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

    // Production wide sibling trees up to 200 nodes (60/100/199 siblings, horizontal & vertical) fit with 0 out-of-bounds cards.
    const makeWideSiblings = (siblings: number): ChatMarginTreeNode[] => [
      mkNode('root', null, 'root', 'Root', 'idle'),
      ...Array.from({ length: siblings }, (_, i) =>
        mkNode(`s${i}`, 'root', 'worker', `W${i}`, 'working', { isCurrent: i === 0 })
      )
    ]
    for (const [siblings, direction, vw, vh] of [
      [60, 'horizontal', 298, 180],
      [100, 'horizontal', 502, 374],
      [40, 'vertical', 298, 180],
      [199, 'vertical', 298, 180]
    ] as const) {
      const wideLayout = computeSessionTreeLayout({
        nodes: makeWideSiblings(siblings),
        rootId: 'root',
        currentNodeId: 's0',
        direction,
        collapsedIds: new Set()
      })
      const wideFit = computeFitTreeCamera(wideLayout, vw, vh, { smartInitial: false })
      expect(wideFit.scale).toBeLessThan(0.06)
      expect(wideFit.scale).toBeGreaterThanOrEqual(TREE_FIT_MIN_SCALE)
      for (const item of wideLayout.nodes) {
        expect(item.x * wideFit.scale + wideFit.x).toBeGreaterThanOrEqual(0)
        expect((item.x + item.width) * wideFit.scale + wideFit.x).toBeLessThanOrEqual(vw)
        expect(item.y * wideFit.scale + wideFit.y).toBeGreaterThanOrEqual(0)
        expect((item.y + item.height) * wideFit.scale + wideFit.y).toBeLessThanOrEqual(vh)
      }
      expect(zoomTreeCameraAtPoint(wideFit, vw / 2, vh / 2, 1 / 1.12)).toEqual(wideFit)
    }
  })
})
