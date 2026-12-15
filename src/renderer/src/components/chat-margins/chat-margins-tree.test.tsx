// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import {
  CHAT_MARGIN_SPAN_SCALE_Y,
  type ChatMarginSpanPreset,
  type ChatMarginTreeModel
} from './chat-margins-contracts'
import { computeChatMarginLayout } from './chat-margins-geometry'
import { getChatMarginsCopy } from './chat-margins-i18n'
import { computeSessionTreeLayout } from './chat-margins-tree-layout'
import { SessionTreePanel } from './SessionTreePanel'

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

function StatefulTreeHarness({
  tree,
  onSelect
}: {
  tree: ChatMarginTreeModel
  onSelect: (id: string) => void
}) {
  const [preset, setPreset] = useState<ChatMarginSpanPreset>('normal')
  const [collapsed, setCollapsed] = useState(false)
  const geometry = computeChatMarginLayout({
    containerWidth: 1440,
    containerHeight: 820,
    contentMaxWidthCss: '46rem'
  })
  return (
    <SessionTreePanel
      tree={tree}
      geometry={geometry}
      tabAnchorX={92}
      spanPreset={preset}
      panelCollapsed={collapsed}
      copy={copy}
      onChangeSpanPreset={setPreset}
      onChangePanelCollapsed={setCollapsed}
      onSelectNode={(item) => onSelect(item.node.id)}
    />
  )
}

describe('chat-margins-tree', () => {
  afterEach(() => {
    cleanup()
  })

  it('renders straight diagonal lines with 3 span presets and toggle-all collapse', () => {
    const tree = createSampleTree()
    const onSelect = vi.fn()
    const { container } = render(<StatefulTreeHarness tree={tree} onSelect={onSelect} />)

    const readDepthY = (nodeId: string): number => {
      const group = container.querySelector<SVGGElement>(`[data-tree-node-id="${nodeId}"]`)
      const hitCircle = group?.querySelector('circle')
      return Number(hitCircle?.getAttribute('cy') ?? '0')
    }

    const svg = container.querySelector<SVGSVGElement>('[data-session-tree-svg="true"]')
    expect(svg).not.toBeNull()
    // Architectural Ink invariant: pure SVG straight <line> connectors, zero <path> curves.
    expect(svg?.querySelectorAll('path').length).toBe(0)
    expect(svg?.querySelectorAll('line[data-tree-edge]').length).toBe(4)
    expect(svg?.querySelectorAll('line[data-tree-edge="active"]').length).toBe(1)
    expect(svg?.querySelector('line[data-tree-anchor-line="true"]')?.getAttribute('x1')).toBe('92')

    const rootY = readDepthY('root')
    const normalDy = readDepthY('cm-fork') - rootY
    expect(normalDy).toBeGreaterThan(0)

    // Switch to compact (0.72x).
    fireEvent.click(screen.getByRole('button', { name: '紧凑' }))
    const compactDy = readDepthY('cm-fork') - rootY
    expect(compactDy).toBe(Math.round(normalDy * CHAT_MARGIN_SPAN_SCALE_Y.compact))

    // Switch to airy (1.32x).
    fireEvent.click(screen.getByRole('button', { name: '舒展' }))
    const airyDy = readDepthY('cm-fork') - rootY
    expect(airyDy).toBe(Math.round(normalDy * CHAT_MARGIN_SPAN_SCALE_Y.airy))
    expect(compactDy).toBeLessThan(normalDy)
    expect(normalDy).toBeLessThan(airyDy)

    // One-click collapse all folds to root and displays +4 descendant count.
    const toggleBtn = container.querySelector<HTMLButtonElement>('[data-tree-toggle-all="true"]')
    expect(toggleBtn?.textContent).toBe('全部收起')
    fireEvent.click(toggleBtn!)

    expect(container.querySelectorAll('[data-tree-node-id]').length).toBe(1)
    expect(container.querySelector('[data-tree-collapsed-count="root"]')?.textContent).toBe('+4')
    expect(toggleBtn?.textContent).toBe('全部展开')

    // One-click expand all restores full tree.
    fireEvent.click(toggleBtn!)
    expect(container.querySelectorAll('[data-tree-node-id]').length).toBe(5)
    expect(toggleBtn?.textContent).toBe('全部收起')

    // Double-click intermediate branch locally folds only its subtree.
    const groupNode = container.querySelector<SVGGElement>('[data-tree-node-id="g-v32"]')
    fireEvent.doubleClick(groupNode!)
    expect(container.querySelector('[data-tree-node-id="v32-1a"]')).toBeNull()
    expect(container.querySelector('[data-tree-collapsed-count="g-v32"]')?.textContent).toBe('+1')

    // Clicking a node invokes selection callback.
    fireEvent.click(container.querySelector<SVGGElement>('[data-tree-node-id="cm-fork"]')!)
    expect(onSelect).toHaveBeenCalledWith('cm-fork')
  })

  it('keeps sibling coordinates non-overlapping and handles cycles safely in pure layout', () => {
    const tree = createSampleTree()
    const layout = computeSessionTreeLayout({
      nodes: [
        ...tree.nodes,
        {
          id: 'cycle-a',
          parentId: 'cycle-b',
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
          id: 'cycle-b',
          parentId: 'cycle-a',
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
        }
      ],
      rootId: 'root',
      currentNodeId: 'cm-fork',
      spanPreset: 'normal',
      collapsedIds: new Set(),
      viewportWidth: 320
    })

    // No crash on cyclic parent pointers; every node is laid out cleanly.
    expect(layout.nodes).toHaveLength(7)

    // Leaf nodes at the same depth must have distinct non-overlapping X coordinates.
    const leafNodes = layout.nodes.filter((item) => !item.hasVisibleChildren)
    const sortedXs = leafNodes.map((item) => item.x).sort((a, b) => a - b)
    for (let index = 1; index < sortedXs.length; index += 1) {
      expect((sortedXs[index] ?? 0) - (sortedXs[index - 1] ?? 0)).toBeGreaterThanOrEqual(68)
    }
  })

  it('opens and closes overview overlay and retreats to edge pill on narrow viewport', () => {
    const tree = createSampleTree()
    const narrowGeometry = computeChatMarginLayout({
      containerWidth: 960,
      containerHeight: 700,
      contentMaxWidthCss: '46rem'
    })
    const { container } = render(
      <SessionTreePanel
        tree={tree}
        geometry={narrowGeometry}
        tabAnchorX={null}
        spanPreset="normal"
        panelCollapsed={false}
        copy={copy}
        onChangeSpanPreset={() => undefined}
        onChangePanelCollapsed={() => undefined}
        onSelectNode={() => undefined}
      />
    )

    expect(container.querySelector('[data-session-tree-panel="docked"]')).toBeNull()
    const trigger = container.querySelector<HTMLButtonElement>('[data-session-tree-trigger="true"]')
    expect(trigger).not.toBeNull()

    fireEvent.click(trigger!)
    expect(container.querySelector('[data-session-tree-overview="true"]')).not.toBeNull()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(container.querySelector('[data-session-tree-overview="true"]')).toBeNull()
  })
})
