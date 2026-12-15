// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatMarginTreeModel } from './chat-margins-contracts'
import { computeChatMarginLayout } from './chat-margins-geometry'
import { getChatMarginsCopy } from './chat-margins-i18n'
import {
  computeCenteredTreePan,
  computeSessionTreeLayout,
  computeTreeNodeBoxes,
  type TreeRect
} from './chat-margins-tree-layout'
import { SessionTreePanel } from './SessionTreePanel'
import { TREE_BRANCH_SINGLE_CLICK_DELAY_MS } from './SessionTreeSvg'

const copy = getChatMarginsCopy('zh')

function createSampleTree(): ChatMarginTreeModel {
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
        meta: '根会话 · 顶栏锚点',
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
        meta: '已完成',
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
        meta: '等你处理 · Fork 分支',
        status: 'needs',
        createdAt: 500,
        isCurrent: false
      }
    ]
  }
}

describe('chat-margins-tree R2 regressions', () => {
  afterEach(() => {
    cleanup()
  })

  it('auto-fits 10 siblings and deep airy chains inside 200x700 band on initial/center and renders distinct focus ring on active node (B12)', () => {
    const tenSiblings: ChatMarginTreeModel['nodes'] = [
      {
        id: 'root',
        parentId: null,
        kind: 'root',
        sessionId: 's-root',
        dispatchId: null,
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: '根会话主任务',
        meta: '根会话',
        status: 'idle',
        createdAt: 1,
        isCurrent: false
      },
      ...Array.from({ length: 10 }, (_, index) => ({
        id: `sib-${index}`,
        parentId: 'root',
        kind: 'worker' as const,
        sessionId: `s-sib-${index}`,
        dispatchId: `d-sib-${index}`,
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: `并行子任务 ${index + 1}`,
        meta: '进行中',
        status: 'working' as const,
        createdAt: index + 2,
        isCurrent: index === 9
      }))
    ]
    const wideTree: ChatMarginTreeModel = {
      rootId: 'root',
      currentNodeId: 'sib-9',
      clearedFromSessionId: null,
      truncated: false,
      nodes: tenSiblings
    }
    const geometry = computeChatMarginLayout({
      containerWidth: 1160,
      containerHeight: 700,
      contentMaxWidthCss: '46rem'
    })
    expect(geometry.leftZoneWidth).toBe(200)

    const rootY = Math.max(46, geometry.topInsetPx + 10)
    const wideLayout = computeSessionTreeLayout({
      nodes: wideTree.nodes,
      rootId: wideTree.rootId,
      currentNodeId: wideTree.currentNodeId,
      spanPreset: 'normal',
      collapsedIds: new Set(),
      viewportWidth: geometry.leftZoneWidth,
      rootY
    })
    const widePan = computeCenteredTreePan(wideLayout, geometry.leftZoneWidth, 700)
    expect(widePan.scale).toBeGreaterThanOrEqual(0.35)
    expect(widePan.scale).toBeLessThan(0.7)

    const rootPos = wideLayout.nodes.find((item) => item.node.id === 'root')!
    const sib9Pos = wideLayout.nodes.find((item) => item.node.id === 'sib-9')!
    const rootScreenX = rootPos.x * widePan.scale + widePan.x
    const sib9ScreenX = sib9Pos.x * widePan.scale + widePan.x
    expect(rootScreenX).toBeGreaterThanOrEqual(0)
    expect(rootScreenX).toBeLessThanOrEqual(200)
    expect(sib9ScreenX).toBeGreaterThanOrEqual(0)
    expect(sib9ScreenX).toBeLessThanOrEqual(200)

    const { container } = render(
      <SessionTreePanel
        tree={wideTree}
        geometry={geometry}
        tabAnchorX={120}
        spanPreset="normal"
        panelCollapsed={false}
        copy={copy}
        onChangeSpanPreset={() => undefined}
        onChangePanelCollapsed={() => undefined}
        onSelectNode={() => undefined}
      />
    )
    const panGroup = container.querySelector<SVGGElement>('[data-tree-pan-group="true"]')!
    const expectedTransform = `translate(${widePan.x},${widePan.y}) scale(${widePan.scale})`
    expect(panGroup.getAttribute('transform')).toBe(expectedTransform)

    fireEvent.focus(container.querySelector<SVGGElement>('[data-tree-node-id="sib-0"]')!)
    expect(panGroup.getAttribute('transform')).not.toBe(expectedTransform)
    fireEvent.click(container.querySelector('[data-tree-center-btn="true"]')!)
    expect(panGroup.getAttribute('transform')).toBe(expectedTransform)

    const activeNodeEl = container.querySelector<SVGGElement>('[data-tree-node-id="sib-9"]')!
    expect(activeNodeEl.querySelector('[data-tree-node-focus-ring="true"]')).not.toBeNull()
    const css = readFileSync(resolve(__dirname, 'chat-margins.css'), 'utf8')
    expect(css).toMatch(
      /\.orca-cm-node:focus-visible\s+\.orca-cm-node-focus-ring\s*\{[^}]*opacity:\s*1;/
    )
    expect(css).toMatch(
      /\.orca-cm-node\.is-active:focus-visible\s+\.orca-cm-node-focus-ring\s*\{[^}]*opacity:\s*1;/
    )

    // Deep airy chain (9 levels) fits both root and deepest active node inside 700px height.
    const deepChain: ChatMarginTreeModel['nodes'] = Array.from({ length: 9 }, (_, depth) => ({
      id: depth === 0 ? 'root' : `d-${depth}`,
      parentId: depth === 0 ? null : depth === 1 ? 'root' : `d-${depth - 1}`,
      kind: depth === 0 ? ('root' as const) : ('worker' as const),
      sessionId: `s-${depth}`,
      dispatchId: depth === 0 ? null : `disp-${depth}`,
      botItemId: null,
      workspaceId: 'wt-1',
      environmentId: null,
      label: `深层节点 ${depth}`,
      meta: '',
      status: depth === 8 ? ('working' as const) : ('done' as const),
      createdAt: depth + 1,
      isCurrent: depth === 8
    }))
    const deepLayout = computeSessionTreeLayout({
      nodes: deepChain,
      rootId: 'root',
      currentNodeId: 'd-8',
      spanPreset: 'airy',
      collapsedIds: new Set(),
      viewportWidth: 200,
      rootY
    })
    const deepPan = computeCenteredTreePan(deepLayout, 200, 700)
    expect(deepPan.scale).toBeGreaterThanOrEqual(0.35)
    expect(deepPan.scale).toBeLessThan(1)
    const deepRoot = deepLayout.nodes.find((item) => item.node.id === 'root')!
    const deepLeaf = deepLayout.nodes.find((item) => item.node.id === 'd-8')!
    const deepRootY = deepRoot.y * deepPan.scale + deepPan.y
    const deepLeafY = deepLeaf.y * deepPan.scale + deepPan.y
    expect(deepRootY).toBeGreaterThanOrEqual(0)
    expect(deepLeafY).toBeLessThanOrEqual(660)
  })

  it('dynamically scales below 0.35 so 16/19 siblings and 18-node airy chains keep root and active node inside 200x700 band on initial and center (B12)', () => {
    const geometry = computeChatMarginLayout({
      containerWidth: 1160,
      containerHeight: 700,
      contentMaxWidthCss: '46rem'
    })
    expect(geometry.leftZoneWidth).toBe(200)
    const rootY = Math.max(46, geometry.topInsetPx + 10)

    for (const siblingCount of [16, 19]) {
      const nodes: ChatMarginTreeModel['nodes'] = [
        {
          id: 'root',
          parentId: null,
          kind: 'root',
          sessionId: 's-root',
          dispatchId: null,
          botItemId: null,
          workspaceId: 'wt-1',
          environmentId: null,
          label: 'Root session',
          meta: 'root',
          status: 'idle',
          createdAt: 1,
          isCurrent: false
        },
        ...Array.from({ length: siblingCount }, (_, index) => ({
          id: `sib-${index}`,
          parentId: 'root',
          kind: 'worker' as const,
          sessionId: `s-sib-${index}`,
          dispatchId: `d-sib-${index}`,
          botItemId: null,
          workspaceId: 'wt-1',
          environmentId: null,
          label: `Worker task ${index + 1}`,
          meta: 'working',
          status: 'working' as const,
          createdAt: index + 2,
          isCurrent: index === siblingCount - 1
        }))
      ]
      const currentNodeId = `sib-${siblingCount - 1}`
      const layout = computeSessionTreeLayout({
        nodes,
        rootId: 'root',
        currentNodeId,
        spanPreset: 'normal',
        collapsedIds: new Set(),
        viewportWidth: geometry.leftZoneWidth,
        rootY
      })
      const pan = computeCenteredTreePan(layout, geometry.leftZoneWidth, 700, {
        minScale: 0.35,
        maxScale: 1,
        targetRootY: rootY
      })
      expect(pan.scale).toBeLessThan(0.35)
      expect(pan.scale).toBeGreaterThanOrEqual(0.02)

      const rootPos = layout.nodes.find((item) => item.node.id === 'root')!
      const activePos = layout.nodes.find((item) => item.node.id === currentNodeId)!
      for (const pos of [rootPos, activePos]) {
        const sx = pos.x * pan.scale + pan.x
        const sy = pos.y * pan.scale + pan.y
        expect(sx, `${siblingCount} siblings ${pos.node.id} x`).toBeGreaterThanOrEqual(0)
        expect(sx, `${siblingCount} siblings ${pos.node.id} x`).toBeLessThanOrEqual(200)
        expect(sy, `${siblingCount} siblings ${pos.node.id} y`).toBeGreaterThanOrEqual(0)
        expect(sy, `${siblingCount} siblings ${pos.node.id} y`).toBeLessThanOrEqual(700)
      }

      if (siblingCount === 16) {
        const tree: ChatMarginTreeModel = {
          rootId: 'root',
          currentNodeId,
          clearedFromSessionId: null,
          truncated: false,
          nodes
        }
        const { container, unmount } = render(
          <SessionTreePanel
            tree={tree}
            geometry={geometry}
            tabAnchorX={120}
            spanPreset="normal"
            panelCollapsed={false}
            copy={copy}
            onChangeSpanPreset={() => undefined}
            onChangePanelCollapsed={() => undefined}
            onSelectNode={() => undefined}
          />
        )
        const panGroup = container.querySelector<SVGGElement>('[data-tree-pan-group="true"]')!
        const expectedTransform = `translate(${pan.x},${pan.y}) scale(${pan.scale})`
        expect(panGroup.getAttribute('transform')).toBe(expectedTransform)
        fireEvent.focus(container.querySelector<SVGGElement>('[data-tree-node-id="sib-0"]')!)
        expect(panGroup.getAttribute('transform')).not.toBe(expectedTransform)
        fireEvent.click(container.querySelector('[data-tree-center-btn="true"]')!)
        expect(panGroup.getAttribute('transform')).toBe(expectedTransform)
        unmount()
      }
    }

    // 18-node airy chain (e.g. legacy Fork fallback) fits both root and deepest active node inside [0,200]x[0,700].
    const chain18: ChatMarginTreeModel['nodes'] = Array.from({ length: 18 }, (_, depth) => ({
      id: depth === 0 ? 'root' : `d-${depth}`,
      parentId: depth === 0 ? null : depth === 1 ? 'root' : `d-${depth - 1}`,
      kind: depth === 0 ? ('root' as const) : ('fork' as const),
      sessionId: `s-${depth}`,
      dispatchId: null,
      botItemId: null,
      workspaceId: 'wt-1',
      environmentId: null,
      label: `Fork branch ${depth}`,
      meta: '',
      status: depth === 17 ? ('working' as const) : ('done' as const),
      createdAt: depth + 1,
      isCurrent: depth === 17
    }))
    const chainLayout = computeSessionTreeLayout({
      nodes: chain18,
      rootId: 'root',
      currentNodeId: 'd-17',
      spanPreset: 'airy',
      collapsedIds: new Set(),
      viewportWidth: 200,
      rootY
    })
    const chainPan = computeCenteredTreePan(chainLayout, 200, 700, {
      minScale: 0.35,
      maxScale: 1,
      targetRootY: rootY
    })
    expect(chainPan.scale).toBeLessThan(0.35)
    for (const id of ['root', 'd-17']) {
      const pos = chainLayout.nodes.find((item) => item.node.id === id)!
      const sx = pos.x * chainPan.scale + chainPan.x
      const sy = pos.y * chainPan.scale + chainPan.y
      expect(sx).toBeGreaterThanOrEqual(0)
      expect(sx).toBeLessThanOrEqual(200)
      expect(sy).toBeGreaterThanOrEqual(0)
      expect(sy).toBeLessThanOrEqual(700)
    }

    // Opposite path: small 3-node tree stays at scale 1.
    const smallLayout = computeSessionTreeLayout({
      nodes: chain18.slice(0, 3),
      rootId: 'root',
      currentNodeId: 'd-2',
      spanPreset: 'normal',
      collapsedIds: new Set(),
      viewportWidth: 200,
      rootY
    })
    expect(computeCenteredTreePan(smallLayout, 200, 700).scale).toBe(1)
  })

  it('folds non-current branch on 300ms-spaced double-click without unmounting and responds at 0ms for leaf and active nodes (B13)', () => {
    vi.useFakeTimers()
    try {
      const tree = createSampleTree()
      const events: string[] = []
      const geometry = computeChatMarginLayout({
        containerWidth: 1440,
        containerHeight: 820,
        contentMaxWidthCss: '46rem'
      })

      function UnmountOnNavHarness() {
        const [navigatedOut, setNavigatedOut] = useState(false)
        if (navigatedOut) {
          return <div data-navigated-away="true" />
        }
        return (
          <SessionTreePanel
            tree={tree}
            geometry={geometry}
            tabAnchorX={92}
            spanPreset="normal"
            panelCollapsed={false}
            copy={copy}
            onChangeSpanPreset={() => undefined}
            onChangePanelCollapsed={() => undefined}
            onSelectNode={(item) => {
              events.push(`select:${item.node.id}`)
              if (!item.isActive && item.node.sessionId) {
                setNavigatedOut(true)
                return 'activated-tab'
              }
              return 'noop'
            }}
          />
        )
      }

      const { container } = render(<UnmountOnNavHarness />)
      expect(TREE_BRANCH_SINGLE_CLICK_DELAY_MS).toBeGreaterThanOrEqual(380)

      // 300ms-spaced double-click on non-current collapsible `root` MUST NOT navigate/unmount before click 2.
      const rootGroup = container.querySelector<SVGGElement>('[data-tree-node-id="root"]')!
      fireEvent.click(rootGroup, { detail: 1 })
      act(() => {
        vi.advanceTimersByTime(300)
      })
      expect(container.querySelector('[data-navigated-away="true"]')).toBeNull()
      expect(events).toEqual([])

      fireEvent.click(rootGroup, { detail: 2 })
      fireEvent.doubleClick(rootGroup)
      act(() => {
        vi.advanceTimersByTime(TREE_BRANCH_SINGLE_CLICK_DELAY_MS + 100)
      })
      expect(container.querySelector('[data-navigated-away="true"]')).toBeNull()
      expect(events).toEqual([])
      expect(container.querySelector('[data-tree-collapsed-count="root"]')?.textContent).toBe('+4')

      fireEvent.click(container.querySelector('[data-tree-collapsed-count="root"]')!)

      // Active node with children (`w-cm`) responds at 0ms without navigating away.
      fireEvent.click(container.querySelector<SVGGElement>('[data-tree-node-id="w-cm"]')!, {
        detail: 1
      })
      expect(events).toEqual(['select:w-cm'])

      // Leaf node (`cm-fork`) responds at 0ms immediately.
      fireEvent.click(container.querySelector<SVGGElement>('[data-tree-node-id="cm-fork"]')!, {
        detail: 1
      })
      expect(events).toEqual(['select:w-cm', 'select:cm-fork'])
      expect(container.querySelector('[data-navigated-away="true"]')).not.toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('prevents label and glyph collisions across sibling non-leaf Items with Workers in 333x838 left band, overview, and collapsed states (Wave2 B4)', () => {
    const rectsOverlap = (a: TreeRect, b: TreeRect): boolean =>
      a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

    const twoItemsTree: ChatMarginTreeModel = {
      rootId: 'root',
      currentNodeId: 'root',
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
          meta: 'claude',
          status: 'idle',
          createdAt: 100,
          isCurrent: true
        },
        {
          id: 'item-40',
          parentId: 'root',
          kind: 'item',
          sessionId: null,
          dispatchId: null,
          botItemId: '40',
          workspaceId: 'wt-1',
          environmentId: null,
          label: '#40 会话留白区增强',
          meta: '',
          status: 'idle',
          createdAt: 200,
          isCurrent: false
        },
        {
          id: 'w-40',
          parentId: 'item-40',
          kind: 'worker',
          sessionId: 's-w40',
          dispatchId: 'd-w40',
          botItemId: '40',
          workspaceId: 'wt-1',
          environmentId: null,
          label: '留白区后端实现',
          meta: 'codex',
          status: 'done',
          createdAt: 210,
          isCurrent: false
        },
        {
          id: 'item-41',
          parentId: 'root',
          kind: 'item',
          sessionId: null,
          dispatchId: null,
          botItemId: '41',
          workspaceId: 'wt-1',
          environmentId: null,
          label: '#41 样式调整与整理',
          meta: '',
          status: 'idle',
          createdAt: 300,
          isCurrent: false
        },
        {
          id: 'w-41',
          parentId: 'item-41',
          kind: 'worker',
          sessionId: 's-w41',
          dispatchId: 'd-w41',
          botItemId: '41',
          workspaceId: 'wt-1',
          environmentId: null,
          label: '样式细节修复',
          meta: 'claude',
          status: 'working',
          createdAt: 310,
          isCurrent: false
        }
      ]
    }

    const assertZeroPairwiseOverlap = (
      viewportWidth: number,
      viewHeight: number,
      collapsedIds: ReadonlySet<string>,
      label: string
    ) => {
      const layout = computeSessionTreeLayout({
        nodes: twoItemsTree.nodes,
        rootId: twoItemsTree.rootId,
        currentNodeId: twoItemsTree.currentNodeId,
        spanPreset: 'normal',
        collapsedIds,
        viewportWidth,
        rootY: 46
      })
      const pan = computeCenteredTreePan(layout, viewportWidth, viewHeight, { targetRootY: 46 })
      expect(pan.scale, `${label} scale`).toBeGreaterThan(0)

      for (let i = 0; i < layout.nodes.length; i += 1) {
        const a = layout.nodes[i]!
        const aBoxes = computeTreeNodeBoxes(a)
        const aRects = [
          aBoxes.glyphBox,
          aBoxes.labelBox,
          ...(aBoxes.countBox ? [aBoxes.countBox] : [])
        ]
        for (let j = i + 1; j < layout.nodes.length; j += 1) {
          const b = layout.nodes[j]!
          const bBoxes = computeTreeNodeBoxes(b)
          const bRects = [
            bBoxes.glyphBox,
            bBoxes.labelBox,
            ...(bBoxes.countBox ? [bBoxes.countBox] : [])
          ]
          for (const ra of aRects) {
            for (const rb of bRects) {
              expect(
                rectsOverlap(ra, rb),
                `${label}: ${a.node.id} (${JSON.stringify(ra)}) overlapped ${b.node.id} (${JSON.stringify(rb)})`
              ).toBe(false)
            }
          }
        }
      }
      return { layout, pan }
    }

    // Repro: 333x838 docked left band (expanded), overview 820x480, and collapsed +1 states.
    const docked = assertZeroPairwiseOverlap(333, 838, new Set(), '333x838 docked expanded')
    expect(docked.pan.scale).toBe(1)
    const item40 = docked.layout.nodes.find((n) => n.node.id === 'item-40')!
    const item41 = docked.layout.nodes.find((n) => n.node.id === 'item-41')!
    expect(item41.x - item40.x).toBeGreaterThanOrEqual(110)

    assertZeroPairwiseOverlap(820, 480, new Set(), '820x480 overview expanded')
    assertZeroPairwiseOverlap(333, 838, new Set(['item-40']), '333x838 item-40 collapsed +1')
    assertZeroPairwiseOverlap(
      333,
      838,
      new Set(['item-40', 'item-41']),
      '333x838 both items collapsed +1'
    )
  })

  it('renders spinning ring and localized hover status for working current fork in docked and overview views without duplicating status prefix (Wave2 B5)', () => {
    const workingForkTree: ChatMarginTreeModel = {
      rootId: 'root',
      currentNodeId: 'fork-cur',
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
          label: '主聊天',
          meta: 'claude',
          status: 'idle',
          createdAt: 100,
          isCurrent: false
        },
        {
          id: 'fork-cur',
          parentId: 'root',
          kind: 'fork',
          sessionId: 's-fork',
          dispatchId: null,
          botItemId: null,
          workspaceId: 'wt-1',
          environmentId: null,
          label: '当前普通 Fork',
          meta: 'claude',
          status: 'working',
          createdAt: 200,
          isCurrent: true
        },
        {
          id: 'worker-dup',
          parentId: 'root',
          kind: 'worker',
          sessionId: 's-w',
          dispatchId: 'd-w',
          botItemId: null,
          workspaceId: 'wt-1',
          environmentId: null,
          label: '已有前缀 Worker',
          meta: '进行中 · Gemini',
          status: 'working',
          createdAt: 300,
          isCurrent: false
        }
      ]
    }
    const geometry = computeChatMarginLayout({
      containerWidth: 1440,
      containerHeight: 820,
      contentMaxWidthCss: '46rem'
    })
    const { container } = render(
      <SessionTreePanel
        tree={workingForkTree}
        geometry={geometry}
        tabAnchorX={120}
        spanPreset="normal"
        panelCollapsed={false}
        copy={copy}
        onChangeSpanPreset={() => undefined}
        onChangePanelCollapsed={() => undefined}
        onSelectNode={() => undefined}
      />
    )

    // Docked view: spinning ring + aria-label + hover card shows "进行中 · claude".
    const forkNode = container.querySelector<SVGGElement>('[data-tree-node-id="fork-cur"]')!
    expect(forkNode.dataset.treeNodeStatus).toBe('working')
    expect(forkNode.getAttribute('aria-label')).toContain(copy.statusLabels.working)
    expect(forkNode.querySelector('.orca-cm-spin-ring')).not.toBeNull()

    fireEvent.mouseEnter(forkNode, { clientX: 160, clientY: 160 })
    const dockedTipMeta = container.querySelector(
      '[data-session-tree-tooltip="true"] .orca-cm-tip-meta'
    )
    expect(dockedTipMeta?.textContent).toBe('进行中 · claude')

    // Existing localized prefix must NOT be duplicated.
    const dupNode = container.querySelector<SVGGElement>('[data-tree-node-id="worker-dup"]')!
    fireEvent.mouseEnter(dupNode, { clientX: 160, clientY: 220 })
    expect(
      container.querySelector('[data-session-tree-tooltip="true"] .orca-cm-tip-meta')?.textContent
    ).toBe('进行中 · Gemini')

    // Overview modal: same spinning ring and localized hover meta.
    fireEvent.click(container.querySelector('[data-tree-overview-btn="true"]')!)
    const overview = container.querySelector<HTMLElement>('[data-session-tree-overview="true"]')!
    const overviewFork = overview.querySelector<SVGGElement>('[data-tree-node-id="fork-cur"]')!
    expect(overviewFork.querySelector('.orca-cm-spin-ring')).not.toBeNull()
    fireEvent.mouseEnter(overviewFork, { clientX: 200, clientY: 200 })
    expect(overview.querySelector('.orca-cm-tip-meta')?.textContent).toBe('进行中 · claude')
  })
})
