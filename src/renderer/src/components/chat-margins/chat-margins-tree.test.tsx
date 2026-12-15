// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useRef, useState } from 'react'
import {
  CHAT_MARGIN_SPAN_SCALE_Y,
  type ChatMarginSpanPreset,
  type ChatMarginTreeModel
} from './chat-margins-contracts'
import { computeChatMarginLayout } from './chat-margins-geometry'
import { getChatMarginsCopy } from './chat-margins-i18n'
import { computeCenteredTreePan, computeSessionTreeLayout } from './chat-margins-tree-layout'
import { SessionTreePanel } from './SessionTreePanel'
import { TREE_BRANCH_SINGLE_CLICK_DELAY_MS } from './SessionTreeSvg'
import { useChatMarginGeometry } from './use-chat-margin-geometry'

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

  it('traps focus inside overview modal and restores trigger focus on close (B5)', () => {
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

    const trigger = container.querySelector<HTMLButtonElement>(
      '[data-session-tree-trigger="true"]'
    )!
    trigger.focus()
    expect(document.activeElement).toBe(trigger)

    fireEvent.click(trigger)
    const dialog = container.querySelector<HTMLElement>('[data-session-tree-overview="true"]')!
    expect(dialog).not.toBeNull()
    expect(dialog.contains(document.activeElement)).toBe(true)

    // Tab at last focusable element wraps back to first focusable inside dialog.
    const focusables = Array.from(
      dialog.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex="0"]')
    )
    expect(focusables.length).toBeGreaterThan(2)
    focusables.at(-1)!.focus()
    fireEvent.keyDown(window, { key: 'Tab' })
    expect(document.activeElement).toBe(focusables[0])

    // Shift+Tab at first focusable element wraps to last focusable inside dialog.
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(focusables.at(-1))

    // Escape closes dialog and restores focus to trigger button.
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(container.querySelector('[data-session-tree-overview="true"]')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('tracks [data-tab-strip-scroller] scroll and renders unclipped top anchor line beyond left band (B10)', () => {
    const makeRect = (left: number, top: number, width: number, height: number): DOMRect => ({
      x: left,
      y: top,
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
      toJSON: () => ({ left, top, width, height })
    })

    const strip = document.createElement('div')
    strip.dataset.tabGroupStripId = 'group-b10'
    const scroller = document.createElement('div')
    scroller.setAttribute('data-tab-strip-scroller', '')
    const tab = document.createElement('button')
    tab.dataset.tabId = 'tab-b10'
    scroller.appendChild(tab)
    strip.appendChild(scroller)
    document.body.appendChild(strip)

    let tabLeft = 180
    scroller.getBoundingClientRect = () => makeRect(100, 0, 1200, 38)
    tab.getBoundingClientRect = () => makeRect(tabLeft, 0, 120, 38)

    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0)
      return 1
    })

    const tree = createSampleTree()
    function ScrollAnchorHarness() {
      const rootRef = useRef<HTMLDivElement | null>(null)
      const { geometry, tabAnchorX } = useChatMarginGeometry({
        rootRef,
        groupId: 'group-b10',
        tabId: 'tab-b10',
        isVisible: true
      })
      return (
        <div
          ref={(el) => {
            rootRef.current = el
            if (el) {
              el.getBoundingClientRect = () => makeRect(100, 38, 1200, 760)
            }
          }}
        >
          <div
            data-native-chat-transcript-column=""
            ref={(col) => {
              if (col) {
                col.getBoundingClientRect = () => makeRect(332, 38, 736, 760)
              }
            }}
          />
          {geometry.containerWidth > 0 ? (
            <SessionTreePanel
              tree={tree}
              geometry={geometry}
              tabAnchorX={tabAnchorX}
              spanPreset="normal"
              panelCollapsed={false}
              copy={copy}
              onChangeSpanPreset={() => undefined}
              onChangePanelCollapsed={() => undefined}
              onSelectNode={() => undefined}
            />
          ) : null}
        </div>
      )
    }

    try {
      const { container } = render(<ScrollAnchorHarness />)
      // Initial tab center = 180 + 60 = 240 -> relative 140.
      const anchorLine = container.querySelector<SVGLineElement>(
        'line[data-tree-anchor-line="true"]'
      )
      expect(anchorLine?.getAttribute('x1')).toBe('140')

      // Scroll inner `[data-tab-strip-scroller]` (non-bubbling Event) so active tab moves well right of left band (zoneWidth ~220).
      tabLeft = 580
      act(() => {
        scroller.dispatchEvent(new Event('scroll', { bubbles: false }))
      })
      // Active tab center is now 540 (> leftZoneWidth), and anchor line MUST NOT clamp to left band edge.
      expect(
        container
          .querySelector<SVGLineElement>('line[data-tree-anchor-line="true"]')
          ?.getAttribute('x1')
      ).toBe('540')
    } finally {
      rafSpy.mockRestore()
      strip.remove()
    }
  })

  it('lays out single-child chains as diagonal straight lines across all three span presets (B11)', () => {
    const chainNodes: ChatMarginTreeModel['nodes'] = [
      {
        id: 'root',
        parentId: null,
        kind: 'root',
        sessionId: 's-0',
        dispatchId: null,
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: '根会话',
        meta: '',
        status: 'idle',
        createdAt: 1,
        isCurrent: false
      },
      {
        id: 'w1',
        parentId: 'root',
        kind: 'worker',
        sessionId: 's-1',
        dispatchId: 'd-1',
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: '一级 Worker',
        meta: '',
        status: 'working',
        createdAt: 2,
        isCurrent: false
      },
      {
        id: 'w2',
        parentId: 'w1',
        kind: 'worker',
        sessionId: 's-2',
        dispatchId: 'd-2',
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: '孙 Worker',
        meta: '',
        status: 'done',
        createdAt: 3,
        isCurrent: true
      }
    ]

    for (const preset of ['compact', 'normal', 'airy'] as const) {
      const layout = computeSessionTreeLayout({
        nodes: chainNodes,
        rootId: 'root',
        currentNodeId: 'w2',
        spanPreset: preset,
        collapsedIds: new Set(),
        viewportWidth: 200
      })
      expect(layout.edges).toHaveLength(2)
      for (const edge of layout.edges) {
        expect(edge.x1, `${preset} edge ${edge.id} must be diagonal`).not.toBe(edge.x2)
        expect(edge.y2).toBeGreaterThan(edge.y1)
      }
    }
  })

  it('auto-centers 6 siblings with root and active path visible, pans focused nodes into view, and avoids tooltip clipping (B12)', () => {
    const siblings: ChatMarginTreeModel['nodes'] = [
      {
        id: 'root',
        parentId: null,
        kind: 'root',
        sessionId: 's-root',
        dispatchId: null,
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: '这是一个非常长的根会话标题用来验证悬停详卡不会被裁切或两行截断',
        meta: '根会话',
        status: 'idle',
        createdAt: 1,
        isCurrent: false
      },
      ...Array.from({ length: 6 }, (_, index) => ({
        id: `sib-${index}`,
        parentId: 'root',
        kind: 'worker' as const,
        sessionId: `s-sib-${index}`,
        dispatchId: `d-sib-${index}`,
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: `并行任务分支 ${index + 1}`,
        meta: '进行中',
        status: 'working' as const,
        createdAt: index + 2,
        isCurrent: index === 5
      }))
    ]
    const tree: ChatMarginTreeModel = {
      rootId: 'root',
      currentNodeId: 'sib-5',
      clearedFromSessionId: null,
      truncated: false,
      nodes: siblings
    }

    // 1160x700 viewport -> leftZoneWidth = 200px.
    const geometry = computeChatMarginLayout({
      containerWidth: 1160,
      containerHeight: 700,
      contentMaxWidthCss: '46rem'
    })
    expect(geometry.leftZoneWidth).toBe(200)

    const layout = computeSessionTreeLayout({
      nodes: tree.nodes,
      rootId: tree.rootId,
      currentNodeId: tree.currentNodeId,
      spanPreset: 'normal',
      collapsedIds: new Set(),
      viewportWidth: geometry.leftZoneWidth,
      rootY: Math.max(46, geometry.topInsetPx + 10)
    })
    const initialPan = computeCenteredTreePan(layout, geometry.leftZoneWidth, 700)
    const rootNode = layout.nodes.find((item) => item.node.id === 'root')!
    const activeNode = layout.nodes.find((item) => item.node.id === 'sib-5')!
    const rootScreenX = rootNode.x * initialPan.scale + initialPan.x
    const activeScreenX = activeNode.x * initialPan.scale + initialPan.x
    expect(rootScreenX).toBeGreaterThanOrEqual(0)
    expect(rootScreenX).toBeLessThanOrEqual(200)
    expect(activeScreenX).toBeGreaterThanOrEqual(0)
    expect(activeScreenX).toBeLessThanOrEqual(200)

    const { container } = render(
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
    const initialTransform = panGroup.getAttribute('transform')
    expect(initialTransform).toBe(
      `translate(${initialPan.x},${initialPan.y}) scale(${initialPan.scale})`
    )

    // Focusing an off-screen sibling (`sib-0`) automatically pans it into the visible 200px band.
    const farLeftNode = container.querySelector<SVGGElement>('[data-tree-node-id="sib-0"]')!
    fireEvent.focus(farLeftNode)
    const focusedTransform = panGroup.getAttribute('transform')
    expect(focusedTransform).not.toBe(initialTransform)

    // Clicking Center restores auto-centered pan keeping root & active lineage visible.
    fireEvent.click(container.querySelector('[data-tree-center-btn="true"]')!)
    expect(panGroup.getAttribute('transform')).toBe(initialTransform)

    // Hovering a node renders the tooltip OUTSIDE the docked left band (unclipped) with full title.
    const dockedZone = container.querySelector<HTMLElement>('[data-session-tree-panel="docked"]')!
    const rootGroup = container.querySelector<SVGGElement>('[data-tree-node-id="root"]')!
    fireEvent.mouseEnter(rootGroup, { clientX: 180, clientY: 120 })
    const tooltip = container.querySelector<HTMLElement>('[data-session-tree-tooltip="true"]')!
    expect(tooltip).not.toBeNull()
    expect(dockedZone.contains(tooltip)).toBe(false)
    expect(tooltip.textContent).toContain(
      '这是一个非常长的根会话标题用来验证悬停详卡不会被裁切或两行截断'
    )
  })

  it('folds collapsible non-current branch on double-click without navigating and keeps overview open on non-navigable item click (B13)', () => {
    vi.useFakeTimers()
    try {
      const tree = createSampleTree()
      const onSelect = vi.fn((item, toggleBranch) => {
        if (!item.node.sessionId && !item.node.dispatchId) {
          toggleBranch(item.node.id)
          return 'toggled-branch' as const
        }
        return 'activated-tab' as const
      })
      const geometry = computeChatMarginLayout({
        containerWidth: 1440,
        containerHeight: 820,
        contentMaxWidthCss: '46rem'
      })
      const { container } = render(
        <SessionTreePanel
          tree={tree}
          geometry={geometry}
          tabAnchorX={92}
          spanPreset="normal"
          panelCollapsed={false}
          copy={copy}
          onChangeSpanPreset={() => undefined}
          onChangePanelCollapsed={() => undefined}
          onSelectNode={onSelect}
        />
      )

      // Double-click non-current collapsible `root` (simulating real browser click(1), click(2), dblclick).
      const rootGroup = container.querySelector<SVGGElement>('[data-tree-node-id="root"]')!
      fireEvent.click(rootGroup, { detail: 1 })
      fireEvent.click(rootGroup, { detail: 2 })
      fireEvent.doubleClick(rootGroup)
      act(() => {
        vi.advanceTimersByTime(TREE_BRANCH_SINGLE_CLICK_DELAY_MS + 50)
      })
      expect(onSelect).not.toHaveBeenCalled()
      expect(container.querySelector('[data-tree-collapsed-count="root"]')?.textContent).toBe('+4')

      // Expand back via collapsed badge.
      fireEvent.click(container.querySelector('[data-tree-collapsed-count="root"]')!)
      expect(container.querySelectorAll('[data-tree-node-id]').length).toBe(5)

      // Opposite path: single-click collapsible navigable `root` navigates after the double-click window.
      fireEvent.click(container.querySelector<SVGGElement>('[data-tree-node-id="root"]')!, {
        detail: 1
      })
      expect(onSelect).not.toHaveBeenCalled()
      act(() => {
        vi.advanceTimersByTime(TREE_BRANCH_SINGLE_CLICK_DELAY_MS + 20)
      })
      expect(onSelect).toHaveBeenCalledTimes(1)

      // Open Overview and click non-navigable `item` node (`g-v32`): toggles branch without closing Overview!
      fireEvent.click(container.querySelector('[data-tree-overview-btn="true"]')!)
      const overview = container.querySelector('[data-session-tree-overview="true"]')!
      expect(overview).not.toBeNull()
      const overviewItemNode = overview.querySelector<SVGGElement>('[data-tree-node-id="g-v32"]')!
      fireEvent.click(overviewItemNode, { detail: 1 })
      act(() => {
        vi.advanceTimersByTime(TREE_BRANCH_SINGLE_CLICK_DELAY_MS + 20)
      })
      expect(container.querySelector('[data-session-tree-overview="true"]')).not.toBeNull()
      expect(overview.querySelector('[data-tree-collapsed-count="g-v32"]')?.textContent).toBe('+1')
    } finally {
      vi.useRealTimers()
    }
  })
})
