import { useMemo, useRef, useState } from 'react'
import { cn } from '@/lib/class-names'
import type { ChatMarginSpanPreset, ChatMarginTreeModel } from './chat-margins-contracts'
import type { ChatMarginGeometry } from './chat-margins-geometry'
import type { ChatMarginsCopy } from './chat-margins-i18n'
import { computeSessionTreeLayout, type PositionedTreeNode } from './chat-margins-tree-layout'
import { SessionTreeOverview } from './SessionTreeOverview'
import { SessionTreeSvg, type SessionTreePanState } from './SessionTreeSvg'

const SPAN_PRESETS: readonly ChatMarginSpanPreset[] = ['compact', 'normal', 'airy']

export function SessionTreePanel({
  tree,
  geometry,
  tabAnchorX,
  spanPreset,
  panelCollapsed,
  copy,
  onChangeSpanPreset,
  onChangePanelCollapsed,
  onSelectNode
}: {
  tree: ChatMarginTreeModel
  geometry: ChatMarginGeometry
  tabAnchorX: number | null
  spanPreset: ChatMarginSpanPreset
  panelCollapsed: boolean
  copy: ChatMarginsCopy
  onChangeSpanPreset: (preset: ChatMarginSpanPreset) => void
  onChangePanelCollapsed: (collapsed: boolean) => void
  onSelectNode: (node: PositionedTreeNode, toggleBranch: (nodeId: string) => void) => void
}): React.JSX.Element {
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(() => new Set())
  const [pan, setPan] = useState<SessionTreePanState>({ x: 0, y: 0, scale: 1 })
  const [isPanning, setIsPanning] = useState(false)
  const [overviewOpen, setOverviewOpen] = useState(false)
  const [hovered, setHovered] = useState<{ item: PositionedTreeNode; x: number; y: number } | null>(
    null
  )

  const zoneRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null)

  const zoneWidth = Math.max(200, geometry.leftZoneWidth)
  const viewHeight = Math.max(280, geometry.containerHeight)
  const rootY = Math.max(46, geometry.topInsetPx + 10)

  const layout = useMemo(
    () =>
      computeSessionTreeLayout({
        nodes: tree.nodes,
        rootId: tree.rootId,
        currentNodeId: tree.currentNodeId,
        spanPreset,
        collapsedIds,
        viewportWidth: zoneWidth,
        rootY
      }),
    [tree.nodes, tree.rootId, tree.currentNodeId, spanPreset, collapsedIds, zoneWidth, rootY]
  )

  const hasCollapsibleBranches = layout.collapsibleIds.length > 0
  const allCollapsed = Boolean(layout.rootId && collapsedIds.has(layout.rootId))

  const toggleBranch = (nodeId: string): void => {
    if (!layout.collapsibleIds.includes(nodeId)) {
      return
    }
    setCollapsedIds((prev) => {
      const next = new Set(prev)
      if (next.has(nodeId)) {
        next.delete(nodeId)
      } else {
        next.add(nodeId)
      }
      return next
    })
  }

  const toggleAllBranches = (): void => {
    if (!layout.rootId || !hasCollapsibleBranches) {
      return
    }
    if (allCollapsed) {
      setCollapsedIds(new Set())
    } else {
      setCollapsedIds(new Set([layout.rootId]))
    }
  }

  const resetPan = (): void => {
    setPan({ x: 0, y: 0, scale: 1 })
  }

  const handleSelectNode = (item: PositionedTreeNode): void => {
    onSelectNode(item, toggleBranch)
  }

  const dockedVisible = geometry.canDockLeft && !panelCollapsed

  return (
    <>
      {dockedVisible ? (
        <aside
          ref={zoneRef}
          aria-label={copy.treeRegionLabel}
          data-session-tree-panel="docked"
          data-native-chat-typing-redirect-ignore="true"
          className={cn('orca-cm-tree-zone', isPanning && 'is-panning')}
          style={{ width: zoneWidth }}
          onPointerDown={(event) => {
            if (event.button !== 0) {
              return
            }
            if (
              event.target instanceof Element &&
              (event.target.closest('.orca-cm-node') || event.target.closest('.orca-cm-draft-bar'))
            ) {
              return
            }
            dragRef.current = { sx: event.clientX, sy: event.clientY, ox: pan.x, oy: pan.y }
            setIsPanning(true)
            event.currentTarget.setPointerCapture?.(event.pointerId)
          }}
          onPointerMove={(event) => {
            const drag = dragRef.current
            if (!drag) {
              return
            }
            setPan((prev) => ({
              ...prev,
              x: drag.ox + (event.clientX - drag.sx),
              y: drag.oy + (event.clientY - drag.sy)
            }))
          }}
          onPointerUp={() => {
            dragRef.current = null
            setIsPanning(false)
          }}
          onPointerCancel={() => {
            dragRef.current = null
            setIsPanning(false)
          }}
          onWheel={(event) => {
            event.preventDefault()
            const delta = event.deltaY < 0 ? 0.08 : -0.08
            setPan((prev) => ({
              ...prev,
              scale: Math.max(0.7, Math.min(1.45, Number((prev.scale + delta).toFixed(2))))
            }))
          }}
        >
          <SessionTreeSvg
            layout={layout}
            pan={pan}
            viewWidth={zoneWidth}
            viewHeight={viewHeight}
            anchorX={tabAnchorX}
            copy={copy}
            onSelectNode={handleSelectNode}
            onToggleBranch={toggleBranch}
            onHoverNode={(event, item) => {
              if (!event || !item || !zoneRef.current) {
                setHovered(null)
                return
              }
              const rect = zoneRef.current.getBoundingClientRect()
              const rawX = event.clientX - rect.left + 14
              const rawY = event.clientY - rect.top - 16
              setHovered({
                item,
                x: rawX + 220 > rect.width ? Math.max(8, event.clientX - rect.left - 224) : rawX,
                y: Math.max(8, Math.min(rect.height - 70, rawY))
              })
            }}
          />

          <div className="orca-cm-draft-bar" data-session-tree-controls="true">
            <div className="orca-cm-draft-group" role="group" aria-label={copy.treeSpanGroupLabel}>
              {SPAN_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  data-span-preset={preset}
                  aria-pressed={spanPreset === preset}
                  className={cn('orca-cm-draft-btn', spanPreset === preset && 'is-on')}
                  onClick={() => onChangeSpanPreset(preset)}
                >
                  {copy.spanLabels[preset]}
                </button>
              ))}
            </div>
            {hasCollapsibleBranches ? (
              <>
                <span className="orca-cm-draft-sep" />
                <button
                  type="button"
                  data-tree-toggle-all="true"
                  className="orca-cm-draft-btn"
                  onClick={toggleAllBranches}
                >
                  {allCollapsed ? copy.expandAll : copy.collapseAll}
                </button>
              </>
            ) : null}
            <span className="orca-cm-draft-sep" />
            <button type="button" className="orca-cm-draft-btn" onClick={resetPan}>
              {copy.centerView}
            </button>
            <span className="orca-cm-draft-sep" />
            <button
              type="button"
              data-tree-overview-btn="true"
              className="orca-cm-draft-btn"
              onClick={() => setOverviewOpen(true)}
            >
              {copy.overviewOpen}
            </button>
            <span className="orca-cm-draft-sep" />
            <button
              type="button"
              data-tree-hide-btn="true"
              className="orca-cm-draft-btn"
              onClick={() => onChangePanelCollapsed(true)}
            >
              {copy.treeHideLabel}
            </button>
          </div>

          {hovered ? (
            <div
              className="orca-cm-tip"
              data-session-tree-tooltip="true"
              style={{ left: hovered.x, top: hovered.y }}
            >
              <div className="orca-cm-tip-title">{hovered.item.node.label}</div>
              <div className="orca-cm-tip-meta">
                {hovered.item.node.meta ||
                  `${copy.statusLabels[hovered.item.node.status]} · ${copy.kindLabels[hovered.item.node.kind]}`}
              </div>
            </div>
          ) : null}
        </aside>
      ) : (
        <button
          type="button"
          data-session-tree-trigger="true"
          data-native-chat-typing-redirect-ignore="true"
          className="orca-cm-edge-pill"
          style={{ left: 12, top: geometry.memoDockedTopPx }}
          aria-label={copy.treeRegionLabel}
          onClick={() => {
            if (geometry.canDockLeft) {
              onChangePanelCollapsed(false)
            } else {
              setOverviewOpen(true)
            }
          }}
        >
          <span className="orca-cm-edge-dot" aria-hidden="true" />
          <span>{copy.treeBadgeLabel}</span>
        </button>
      )}

      {overviewOpen ? (
        <SessionTreeOverview
          tree={tree}
          spanPreset={spanPreset}
          collapsedIds={collapsedIds}
          allCollapsed={allCollapsed}
          copy={copy}
          onSelectSpanPreset={onChangeSpanPreset}
          onToggleAll={toggleAllBranches}
          onToggleBranch={toggleBranch}
          onSelectNode={handleSelectNode}
          onClose={() => setOverviewOpen(false)}
        />
      ) : null}
    </>
  )
}
