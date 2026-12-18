// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatMarginTreeLayoutDir, ChatMarginTreeModel } from './chat-margins-contracts'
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
        createdAt: 1_700_000_000_000,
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
        label: 'v3.2 交付专题任务组',
        meta: '任务组',
        status: 'settled',
        createdAt: 1_700_000_060_000,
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
        label: '留白区悬浮画布调研实现',
        meta: '进行中 · Gemini',
        status: 'working',
        createdAt: 1_700_000_120_000,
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
        label: '1A 后端契约与存储',
        meta: '待收尾',
        status: 'done',
        createdAt: 1_700_000_180_000,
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
        label: '布局方案对比与回滚验证',
        meta: '等你处理 · Fork',
        status: 'needs',
        createdAt: 1_700_000_240_000,
        isCurrent: false
      }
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
      {
        id: 'c1',
        parentId: null,
        kind: 'root',
        sessionId: 's1',
        dispatchId: null,
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: 'Orca 侧边栏 v3.6 需求总控',
        meta: 'Bot Home',
        status: 'idle',
        createdAt: 1_700_000_000_000,
        isCurrent: false
      },
      {
        id: 'c2',
        parentId: 'c1',
        kind: 'item',
        sessionId: null,
        dispatchId: null,
        botItemId: '100',
        workspaceId: 'wt-1',
        environmentId: null,
        label: '#100 派生树悬浮无限画布大改',
        meta: '专题任务组',
        status: 'working',
        createdAt: 1_700_000_100_000,
        isCurrent: false
      },
      {
        id: 'c3',
        parentId: 'c2',
        kind: 'worker',
        sessionId: 's3',
        dispatchId: 'd3',
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: '只读源码与几何短板审计',
        meta: '已收尾',
        status: 'settled',
        createdAt: 1_700_000_200_000,
        isCurrent: false
      },
      {
        id: 'c4',
        parentId: 'c2',
        kind: 'worker',
        sessionId: 's4',
        dispatchId: 'd4',
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: '悬浮无限画布交互原型与实现',
        meta: '等你拍板',
        status: 'needs',
        createdAt: 1_700_000_300_000,
        isCurrent: true
      },
      {
        id: 'c4a',
        parentId: 'c4',
        kind: 'subagent',
        subagentId: 'sub-a',
        sessionId: null,
        dispatchId: null,
        botItemId: null,
        workspaceId: null,
        environmentId: null,
        label: '子代理 · 核对深浅主题色板规范',
        meta: '待收尾',
        status: 'done',
        createdAt: 1_700_000_350_000,
        isCurrent: false
      },
      {
        id: 'c4b',
        parentId: 'c4',
        kind: 'subagent',
        subagentId: 'sub-b',
        sessionId: null,
        dispatchId: null,
        botItemId: null,
        workspaceId: null,
        environmentId: null,
        label: '子代理 · 核验窄分屏避让规则',
        meta: '进行中',
        status: 'working',
        createdAt: 1_700_000_360_000,
        isCurrent: false
      },
      {
        id: 'c5',
        parentId: 'c2',
        kind: 'fork',
        sessionId: 's5',
        dispatchId: null,
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: 'Fork · 实验横向思维导图排布',
        meta: '分支会话',
        status: 'working',
        createdAt: 1_700_000_400_000,
        isCurrent: false
      },
      {
        id: 'c6',
        parentId: 'c1',
        kind: 'item',
        sessionId: null,
        dispatchId: null,
        botItemId: '106',
        workspaceId: 'wt-1',
        environmentId: null,
        label: '#106 备忘栏常驻会话发起时间',
        meta: '任务组',
        status: 'needs',
        createdAt: 1_700_000_500_000,
        isCurrent: false
      },
      {
        id: 'c7',
        parentId: 'c6',
        kind: 'worker',
        sessionId: 's7',
        dispatchId: 'd7',
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: '核查 RPC createdAt 与 /clear 边界',
        meta: '83/83 单测通过',
        status: 'done',
        createdAt: 1_700_000_550_000,
        isCurrent: false
      },
      {
        id: 'c8',
        parentId: 'c6',
        kind: 'worker',
        sessionId: 's8',
        dispatchId: 'd8',
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: '备忘栏 UI 预览打包冒烟',
        meta: '异常失败',
        status: 'failed',
        createdAt: 1_700_000_600_000,
        isCurrent: false
      },
      {
        id: 'c9',
        parentId: 'c1',
        kind: 'item',
        sessionId: null,
        dispatchId: null,
        botItemId: '104',
        workspaceId: 'wt-1',
        environmentId: null,
        label: '#104 侧边栏右侧元素纵向对齐',
        meta: '任务组',
        status: 'working',
        createdAt: 1_700_000_700_000,
        isCurrent: false
      },
      {
        id: 'c10',
        parentId: 'c9',
        kind: 'worker',
        sessionId: 's10',
        dispatchId: 'd10',
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: '状态胶囊与计数像素对齐实现',
        meta: '进行中',
        status: 'working',
        createdAt: 1_700_000_750_000,
        isCurrent: false
      },
      {
        id: 'c11',
        parentId: 'c9',
        kind: 'worker',
        sessionId: 's11',
        dispatchId: 'd11',
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: '跨家族双主题视觉复核',
        meta: '空闲',
        status: 'idle',
        createdAt: 1_700_000_800_000,
        isCurrent: false
      }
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

    // Keyboard focus also displays detail popover cleanly.
    fireEvent.mouseLeave(forkCard)
    expect(container.querySelector('[data-session-tree-tooltip="true"]')).toBeNull()
    fireEvent.focus(forkCard)
    expect(container.querySelector('[data-session-tree-tooltip="true"]')).not.toBeNull()
  })
})
