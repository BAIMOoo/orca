// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatMarginTreeModel } from './chat-margins-contracts'
import { computeChatMarginLayout } from './chat-margins-geometry'
import { getChatMarginsCopy } from './chat-margins-i18n'
import { computeCenteredTreePan, computeSessionTreeLayout } from './chat-margins-tree-layout'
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
})
