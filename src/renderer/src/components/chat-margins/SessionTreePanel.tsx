import { useMemo, useRef, useState } from 'react'
import { cn } from '@/lib/class-names'
import type { ChatMarginSpanPreset, ChatMarginTreeModel } from './chat-margins-contracts'
import type { ChatMarginGeometry } from './chat-margins-geometry'
import type { ChatMarginsCopy } from './chat-margins-i18n'
import { formatTreeNodeHoverMeta } from './chat-margins-lineage'
import type { ChatMarginNodeOpenOutcome } from './chat-margins-navigation'
import {
  TREE_VIEWPORT_MIN_SCALE,
  computeCenteredTreePan,
  computePanToRevealNode,
  computeSessionTreeLayout,
  type PositionedTreeNode
} from './chat-margins-tree-layout'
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
  onSelectNode: (
    node: PositionedTreeNode,
    toggleBranch: (nodeId: string) => void
  ) => ChatMarginNodeOpenOutcome | void
}): React.JSX.Element {
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(() => new Set())
  const [userPan, setUserPan] = useState<SessionTreePanState | null>(null)
  const [isPanning, setIsPanning] = useState(false)
  const [overviewOpen, setOverviewOpen] = useState(false)
  const [hovered, setHovered] = useState<{ item: PositionedTreeNode; x: number; y: number } | null>(
    null
  )

  const zoneRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<{
    pointerId: number
    sx: number
    sy: number
    ox: number
    oy: number
  } | null>(null)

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

  const centeredPan = useMemo(
    () =>
      computeCenteredTreePan(layout, zoneWidth, viewHeight, {
        minScale: TREE_VIEWPORT_MIN_SCALE,
        maxScale: 1,
        targetRootY: rootY
      }),
    [layout, rootY, viewHeight, zoneWidth]
  )

  const pan = userPan ?? centeredPan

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
    setUserPan(null)
  }

  const handleSelectNode = (item: PositionedTreeNode): ChatMarginNodeOpenOutcome | void =>
    onSelectNode(item, toggleBranch)

  const handleFocusNode = (item: PositionedTreeNode): void => {
    const nextPan = computePanToRevealNode(item, pan, zoneWidth, viewHeight)
    if (nextPan !== pan) {
      setUserPan(nextPan)
    }
  }

  const clearPanDrag = (pointerId: number): void => {
    if (dragRef.current && dragRef.current.pointerId === pointerId) {
      dragRef.current = null
      setIsPanning(false)
    }
  }

  const dockedVisible = geometry.canDockLeft && !panelCollapsed

  return (
    <>
      {dockedVisible ? (
        <>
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
                (event.target.closest('.orca-cm-node') ||
                  event.target.closest('.orca-cm-draft-bar'))
              ) {
                return
              }
              dragRef.current = {
                pointerId: event.pointerId,
                sx: event.clientX,
                sy: event.clientY,
                ox: pan.x,
                oy: pan.y
              }
              setIsPanning(true)
              event.currentTarget.setPointerCapture?.(event.pointerId)
            }}
            onPointerMove={(event) => {
              const drag = dragRef.current
              if (!drag || drag.pointerId !== event.pointerId) {
                return
              }
              setUserPan({
                ...pan,
                x: drag.ox + (event.clientX - drag.sx),
                y: drag.oy + (event.clientY - drag.sy)
              })
            }}
            onPointerUp={(event) => clearPanDrag(event.pointerId)}
            onPointerCancel={(event) => clearPanDrag(event.pointerId)}
            onLostPointerCapture={(event) => clearPanDrag(event.pointerId)}
            onWheel={(event) => {
              event.preventDefault()
              const delta = event.deltaY < 0 ? 0.08 : -0.08
              setUserPan({
                ...pan,
                scale: Math.max(
                  TREE_VIEWPORT_MIN_SCALE,
                  Math.min(1.45, Number((pan.scale + delta).toFixed(2)))
                )
              })
            }}
          >
            <SessionTreeSvg
              layout={layout}
              pan={pan}
              viewWidth={zoneWidth}
              viewHeight={viewHeight}
              stageWidth={geometry.containerWidth}
              anchorX={tabAnchorX}
              copy={copy}
              onSelectNode={handleSelectNode}
              onToggleBranch={toggleBranch}
              onFocusNode={handleFocusNode}
              onHoverNode={(event, item) => {
                if (!event || !item || !zoneRef.current) {
                  setHovered(null)
                  return
                }
                const rect = zoneRef.current.getBoundingClientRect()
                const stageW = Math.max(zoneWidth, geometry.containerWidth)
                const stageH = Math.max(viewHeight, geometry.containerHeight)
                const tipMaxW = Math.min(300, Math.max(180, stageW - 16))
                const rawX = event.clientX - rect.left + 14
                const rawY = event.clientY - rect.top - 16
                setHovered({
                  item,
                  x: Math.max(8, Math.min(stageW - tipMaxW - 8, rawX)),
                  y: Math.max(8, Math.min(stageH - 84, rawY))
                })
              }}
            />

            <div className="orca-cm-draft-bar" data-session-tree-controls="true">
              <div
                className="orca-cm-draft-group"
                role="group"
                aria-label={copy.treeSpanGroupLabel}
              >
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
              <button
                type="button"
                data-tree-center-btn="true"
                className="orca-cm-draft-btn"
                onClick={resetPan}
              >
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
          </aside>

          {/* Rendered as a sibling on the full-stage layer so narrow left bands never clip node detail cards. */}
          {hovered ? (
            <div
              className="orca-cm-tip"
              data-session-tree-tooltip="true"
              style={{ left: hovered.x, top: hovered.y }}
            >
              <div className="orca-cm-tip-title">{hovered.item.node.label}</div>
              <div className="orca-cm-tip-meta">
                {formatTreeNodeHoverMeta(hovered.item.node, copy)}
              </div>
            </div>
          ) : null}
        </>
      ) : (
        <button
          type="button"
          data-session-tree-trigger="true"
          data-pill-placement={geometry.leftPillPlacement}
          data-pill-compact={geometry.leftPillCompact ? 'true' : 'false'}
          data-native-chat-typing-redirect-ignore="true"
          className={cn(
            'orca-cm-edge-pill',
            geometry.leftPillPlacement === 'header' && 'is-header',
            geometry.leftPillCompact && 'is-compact'
          )}
          style={{ left: geometry.leftPillLeftPx, top: geometry.leftPillTopPx }}
          aria-label={copy.treeRegionLabel}
          title={geometry.leftPillCompact ? copy.treeRegionLabel : undefined}
          onClick={() => {
            if (geometry.canDockLeft) {
              onChangePanelCollapsed(false)
            } else {
              setOverviewOpen(true)
            }
          }}
        >
          {geometry.leftPillCompact ? (
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
              <circle cx="3" cy="2.5" r="1.4" fill="currentColor" />
              <circle cx="9" cy="6" r="1.4" fill="currentColor" />
              <circle cx="3" cy="9.5" r="1.4" fill="currentColor" />
              <path
                d="M3 4v4.1M3 6h4.6"
                stroke="currentColor"
                strokeWidth="1.2"
                strokeLinecap="round"
              />
            </svg>
          ) : (
            <>
              <span className="orca-cm-edge-dot" aria-hidden="true" />
              <span>{copy.treeBadgeLabel}</span>
            </>
          )}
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
