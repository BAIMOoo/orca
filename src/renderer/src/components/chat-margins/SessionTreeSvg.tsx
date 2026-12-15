import { useEffect, useId, useRef, type KeyboardEvent, type MouseEvent } from 'react'
import { cn } from '@/lib/class-names'
import type { SessionLineageNodeStatus } from './chat-margins-contracts'
import type { ChatMarginsCopy } from './chat-margins-i18n'
import type { PositionedTreeNode, SessionTreeLayoutResult } from './chat-margins-tree-layout'

export type SessionTreePanState = {
  x: number
  y: number
  scale: number
}

export const TREE_BRANCH_SINGLE_CLICK_DELAY_MS = 380

function statusStrokeColor(status: SessionLineageNodeStatus): string {
  switch (status) {
    case 'working':
      return 'var(--k-accent)'
    case 'done':
      return 'var(--k-green)'
    case 'needs':
      return 'var(--k-amber)'
    case 'failed':
      return 'var(--k-red)'
    case 'settled':
      return 'var(--k-purple)'
    case 'idle':
      return 'var(--k-idle)'
  }
}

function renderNodeGlyph(item: PositionedTreeNode): React.JSX.Element {
  const { node, x, y, isActive } = item
  const color = statusStrokeColor(node.status)

  if (node.status === 'working') {
    return (
      <g transform={`translate(${x},${y})`}>
        <circle
          r={5.2}
          fill="none"
          stroke="var(--k-accent)"
          strokeWidth={1.6}
          strokeDasharray="22 10"
          className="orca-cm-spin-ring"
        />
      </g>
    )
  }

  if (node.kind === 'root') {
    return (
      <rect
        x={x - 4.6}
        y={y - 4.6}
        width={9.2}
        height={9.2}
        transform={`rotate(45 ${x} ${y})`}
        fill="var(--k-canvas)"
        stroke="var(--k-accent)"
        strokeWidth={1.7}
      />
    )
  }

  if (node.kind === 'item') {
    const half = isActive ? 5.1 : 4.3
    return (
      <rect
        x={x - half}
        y={y - half}
        width={half * 2}
        height={half * 2}
        transform={`rotate(45 ${x} ${y})`}
        fill={isActive ? color : 'var(--k-canvas)'}
        stroke={color}
        strokeWidth={1.5}
      />
    )
  }

  if (node.kind === 'fork') {
    return (
      <>
        <circle
          cx={x}
          cy={y}
          r={5.8}
          fill="var(--k-canvas)"
          stroke={color}
          strokeWidth={1.2}
          opacity={0.72}
        />
        <circle cx={x} cy={y} r={2.5} fill={color} />
      </>
    )
  }

  if (node.status === 'idle' || node.kind === 'cleared') {
    return (
      <circle
        cx={x}
        cy={y}
        r={isActive ? 4.8 : 3.8}
        fill="var(--k-canvas)"
        stroke={isActive ? 'var(--k-accent)' : color}
        strokeWidth={1.5}
      />
    )
  }

  return <circle cx={x} cy={y} r={isActive ? 4.8 : 3.6} fill={color} />
}

export function SessionTreeSvg({
  layout,
  pan,
  viewWidth,
  viewHeight,
  stageWidth,
  anchorX,
  showAnchorLine = true,
  copy,
  onSelectNode,
  onToggleBranch,
  onHoverNode,
  onFocusNode
}: {
  layout: SessionTreeLayoutResult
  pan: SessionTreePanState
  viewWidth: number
  viewHeight: number
  stageWidth?: number
  anchorX: number | null
  showAnchorLine?: boolean
  copy: ChatMarginsCopy
  onSelectNode: (node: PositionedTreeNode) => void
  onToggleBranch: (nodeId: string) => void
  onHoverNode: (event: MouseEvent<SVGGElement> | null, node: PositionedTreeNode | null) => void
  onFocusNode?: (node: PositionedTreeNode) => void
}): React.JSX.Element {
  const clipId = useId()
  const pendingClickRef = useRef<{ timer: ReturnType<typeof setTimeout>; nodeId: string } | null>(
    null
  )

  useEffect(() => {
    return () => {
      if (pendingClickRef.current) {
        clearTimeout(pendingClickRef.current.timer)
        pendingClickRef.current = null
      }
    }
  }, [])

  const safeW = Math.max(160, Math.round(viewWidth))
  const safeH = Math.max(200, Math.round(viewHeight))
  const maxAnchorW = Math.max(safeW, Math.round(stageWidth ?? safeW))
  const dimEdges = layout.edges.filter((edge) => !edge.isHighlighted)
  const hiEdges = layout.edges.filter((edge) => edge.isHighlighted)

  const rootScreenX = layout.rootPosition ? layout.rootPosition.x * pan.scale + pan.x : null
  const rootScreenY = layout.rootPosition ? layout.rootPosition.y * pan.scale + pan.y : null
  // Keep anchor aligned with the real active Tab center across the full stage width (unclipped by left band).
  const resolvedAnchorX =
    rootScreenX !== null
      ? Math.max(8, Math.min(maxAnchorW - 8, anchorX !== null ? anchorX : rootScreenX))
      : null

  const cancelPendingClick = (): void => {
    if (pendingClickRef.current) {
      clearTimeout(pendingClickRef.current.timer)
      pendingClickRef.current = null
    }
  }

  const handleNodeClick = (event: MouseEvent<SVGGElement>, item: PositionedTreeNode): void => {
    event.stopPropagation()
    if (!item.hasChildren || item.isActive) {
      cancelPendingClick()
      onSelectNode(item)
      return
    }
    if (event.detail >= 2) {
      cancelPendingClick()
      return
    }
    cancelPendingClick()
    const timer = setTimeout(() => {
      pendingClickRef.current = null
      onSelectNode(item)
    }, TREE_BRANCH_SINGLE_CLICK_DELAY_MS)
    pendingClickRef.current = { timer, nodeId: item.node.id }
  }

  const handleNodeDoubleClick = (
    event: MouseEvent<SVGGElement>,
    item: PositionedTreeNode
  ): void => {
    event.stopPropagation()
    cancelPendingClick()
    if (item.hasChildren) {
      onToggleBranch(item.node.id)
    }
  }

  const handleNodeKeyDown = (event: KeyboardEvent<SVGGElement>, item: PositionedTreeNode): void => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      event.stopPropagation()
      cancelPendingClick()
      if (event.shiftKey && item.hasChildren) {
        onToggleBranch(item.node.id)
      } else {
        onSelectNode(item)
      }
    }
  }

  return (
    <svg
      className="orca-cm-tree-svg"
      viewBox={`0 0 ${safeW} ${safeH}`}
      preserveAspectRatio="xMinYMin meet"
      data-session-tree-svg="true"
    >
      <defs>
        <clipPath id={clipId}>
          <rect x={0} y={0} width={safeW} height={safeH} />
        </clipPath>
      </defs>

      {showAnchorLine &&
      resolvedAnchorX !== null &&
      rootScreenX !== null &&
      rootScreenY !== null ? (
        <line
          data-tree-anchor-line="true"
          x1={resolvedAnchorX}
          y1={0}
          x2={rootScreenX}
          y2={rootScreenY}
          stroke="var(--k-accent)"
          strokeWidth={1.5}
          strokeLinecap="round"
          pointerEvents="none"
        />
      ) : null}

      <g clipPath={`url(#${clipId})`}>
        <g
          data-tree-pan-group="true"
          transform={`translate(${pan.x},${pan.y}) scale(${pan.scale})`}
        >
          {dimEdges.map((edge) => (
            <line
              key={edge.id}
              data-tree-edge="dim"
              x1={edge.x1}
              y1={edge.y1}
              x2={edge.x2}
              y2={edge.y2}
              stroke="var(--k-pencil)"
              strokeWidth={1.15}
              strokeLinecap="round"
            />
          ))}
          {hiEdges.map((edge) => (
            <line
              key={edge.id}
              data-tree-edge="active"
              x1={edge.x1}
              y1={edge.y1}
              x2={edge.x2}
              y2={edge.y2}
              stroke="var(--k-accent)"
              strokeWidth={1.65}
              strokeLinecap="round"
            />
          ))}

          {layout.nodes.map((item) => {
            const { node, x, y, labelPlacement, shortLabel, isActive, isOnActivePath } = item
            const labelX = labelPlacement === 'right' ? x + 13 : x
            const labelY = labelPlacement === 'right' ? y + 4 : y + 20
            const textAnchor = labelPlacement === 'right' ? 'start' : 'middle'
            const ariaLabel = `${node.label} (${copy.statusLabels[node.status]})`

            return (
              <g
                key={node.id}
                data-tree-node-id={node.id}
                data-tree-node-kind={node.kind}
                data-tree-node-status={node.status}
                role="button"
                tabIndex={0}
                aria-label={ariaLabel}
                aria-current={isActive ? 'true' : undefined}
                className={cn('orca-cm-node', isActive && 'is-active', !isOnActivePath && 'is-dim')}
                onClick={(event) => handleNodeClick(event, item)}
                onDoubleClick={(event) => handleNodeDoubleClick(event, item)}
                onKeyDown={(event) => handleNodeKeyDown(event, item)}
                onFocus={() => onFocusNode?.(item)}
                onMouseEnter={(event) => onHoverNode(event, item)}
                onMouseLeave={() => onHoverNode(null, null)}
              >
                <circle cx={x} cy={y} r={13} fill="transparent" />
                <circle
                  cx={x}
                  cy={y}
                  r={12}
                  fill="none"
                  className="orca-cm-node-focus-ring"
                  data-tree-node-focus-ring="true"
                  pointerEvents="none"
                />
                <circle cx={x} cy={y} r={8} fill="var(--k-canvas)" />
                {isActive && node.kind !== 'root' ? (
                  <circle
                    cx={x}
                    cy={y}
                    r={9.5}
                    fill="none"
                    stroke="var(--k-accent)"
                    strokeWidth={1}
                    opacity={0.45}
                  />
                ) : null}
                {renderNodeGlyph(item)}
                {isActive && item.hasVisibleChildren ? (
                  <line
                    x1={x + 8}
                    y1={y}
                    x2={x + 12}
                    y2={y}
                    stroke="var(--k-accent)"
                    strokeWidth={1}
                    opacity={0.75}
                  />
                ) : null}
                <text className="orca-cm-node-label" x={labelX} y={labelY} textAnchor={textAnchor}>
                  {shortLabel}
                </text>
                {item.isCollapsed && item.hiddenDescendantCount > 0 ? (
                  <text
                    data-tree-collapsed-count={node.id}
                    className="orca-cm-node-count"
                    x={x + 12}
                    y={y + 4}
                    aria-label={copy.expandBranchLabel(item.hiddenDescendantCount)}
                    onClick={(event) => {
                      event.stopPropagation()
                      cancelPendingClick()
                      onToggleBranch(node.id)
                    }}
                  >
                    +{item.hiddenDescendantCount}
                  </text>
                ) : null}
              </g>
            )
          })}
        </g>
      </g>
    </svg>
  )
}
