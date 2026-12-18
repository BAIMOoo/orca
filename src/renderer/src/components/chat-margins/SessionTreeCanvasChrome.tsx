import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { ChevronsDownUp, ChevronsUpDown, Crosshair, Maximize, Minus, Plus } from 'lucide-react'
import { cn } from '@/lib/class-names'
import type { ChatMarginsCopy } from './chat-margins-i18n'
import { formatTreeNodeHoverMeta } from './chat-margins-lineage'
import type { PositionedTreeEdge, PositionedTreeNode } from './chat-margins-tree-layout'
import {
  computeTreeTooltipPosition,
  formatTreeNodeCreatedAt
} from './chat-margins-tree-panel-geometry'
import { SessionTreeStatusIndicator, treeStatusColorVar } from './SessionTreeStatusIndicator'

const TREE_TOOLBAR_COMPACT_WIDTH_PX = 360

export function SessionTreeTooltip({
  item,
  anchorX,
  anchorY,
  viewportWidth,
  viewportHeight,
  bottomClearancePx,
  copy
}: {
  item: PositionedTreeNode
  anchorX: number
  anchorY: number
  viewportWidth: number
  viewportHeight: number
  bottomClearancePx?: number
  copy: ChatMarginsCopy
}): React.JSX.Element {
  const tipRef = useRef<HTMLDivElement | null>(null)
  const measureKey = `${item.node.id}:${item.node.label}:${item.node.meta}:${viewportWidth}:${viewportHeight}:${bottomClearancePx ?? ''}`
  const [measured, setMeasured] = useState<{
    key: string
    width: number
    height: number
  } | null>(null)

  useLayoutEffect(() => {
    const el = tipRef.current
    if (!el) {
      return
    }
    const rect = el.getBoundingClientRect()
    const naturalHeight = Math.max(rect.height, el.scrollHeight)
    if (rect.width > 0 && naturalHeight > 0) {
      const nextW = Math.ceil(rect.width)
      const nextH = Math.ceil(naturalHeight)
      setMeasured((prev) =>
        prev?.key === measureKey && prev.width === nextW && prev.height === nextH
          ? prev
          : { key: measureKey, width: nextW, height: nextH }
      )
    }
  }, [measureKey])

  const activeMeasured = measured?.key === measureKey ? measured : null
  const pos = computeTreeTooltipPosition({
    anchorX,
    anchorY,
    viewportWidth,
    viewportHeight,
    tipWidth: activeMeasured?.width,
    tipHeight: activeMeasured?.height,
    bottomClearancePx
  })
  const createdTime = formatTreeNodeCreatedAt(item.node.createdAt)

  return (
    <div
      ref={tipRef}
      className="orca-cm-tree-tip"
      data-session-tree-tooltip="true"
      style={{
        left: pos.left,
        top: pos.top,
        maxWidth: pos.maxWidth,
        maxHeight: pos.maxHeight
      }}
    >
      <div className="orca-cm-tree-tip-title">{item.node.label}</div>
      <div className="orca-cm-tree-tip-meta">
        <span
          className="orca-cm-tree-tip-status"
          style={{ color: treeStatusColorVar(item.node.status) }}
        >
          <SessionTreeStatusIndicator status={item.node.status} />
          <span>{copy.statusLabels[item.node.status]}</span>
        </span>
        <span aria-hidden="true">·</span>
        <span>{copy.kindLabels[item.node.kind]}</span>
        {createdTime ? (
          <>
            <span aria-hidden="true">·</span>
            <span>
              {copy.treeCreatedPrefix} {createdTime}
            </span>
          </>
        ) : null}
      </div>
      <div className="orca-cm-tree-tip-foot">{formatTreeNodeHoverMeta(item.node, copy)}</div>
    </div>
  )
}

export function SessionTreeToolbar({
  toolbarRef,
  viewportWidth,
  scale,
  hasCollapsedBranches,
  canFoldSiblings,
  copy,
  onFocusCurrent,
  onFitView,
  onToggleFoldSiblings,
  onZoomOut,
  onZoomIn
}: {
  toolbarRef?: RefObject<HTMLDivElement | null>
  viewportWidth: number
  scale: number
  hasCollapsedBranches: boolean
  canFoldSiblings: boolean
  copy: ChatMarginsCopy
  onFocusCurrent: () => void
  onFitView: () => void
  onToggleFoldSiblings: () => void
  onZoomOut: () => void
  onZoomIn: () => void
}): React.JSX.Element {
  const compact = viewportWidth < TREE_TOOLBAR_COMPACT_WIDTH_PX
  const foldLabel = hasCollapsedBranches ? copy.treeExpandAll : copy.treeFoldSiblings

  return (
    <div
      ref={toolbarRef}
      className={cn('orca-cm-tree-bar', compact && 'is-compact')}
      data-session-tree-toolbar="true"
      data-toolbar-compact={compact ? 'true' : 'false'}
    >
      <div className="orca-cm-tree-bar-group">
        <button
          type="button"
          className={cn('orca-cm-tree-bar-btn', compact && 'is-icon')}
          data-tree-focus-btn="true"
          aria-label={copy.treeFocusCurrent}
          title={copy.treeFocusCurrent}
          onClick={onFocusCurrent}
        >
          <Crosshair size={11} strokeWidth={1.9} aria-hidden="true" />
          {compact ? null : <span>{copy.treeFocusCurrent}</span>}
        </button>
        <button
          type="button"
          className={cn('orca-cm-tree-bar-btn', compact && 'is-icon')}
          data-tree-fit-btn="true"
          aria-label={copy.treeFitView}
          title={copy.treeFitView}
          onClick={onFitView}
        >
          <Maximize size={11} strokeWidth={1.9} aria-hidden="true" />
          {compact ? null : <span>{copy.treeFitView}</span>}
        </button>
        {hasCollapsedBranches || canFoldSiblings ? (
          <button
            type="button"
            className={cn('orca-cm-tree-bar-btn', compact && 'is-icon')}
            data-tree-fold-siblings-btn="true"
            aria-label={foldLabel}
            title={foldLabel}
            onClick={onToggleFoldSiblings}
          >
            {compact ? (
              hasCollapsedBranches ? (
                <ChevronsUpDown size={11} strokeWidth={1.9} aria-hidden="true" />
              ) : (
                <ChevronsDownUp size={11} strokeWidth={1.9} aria-hidden="true" />
              )
            ) : (
              foldLabel
            )}
          </button>
        ) : null}
      </div>

      <div className="orca-cm-tree-bar-group">
        <button
          type="button"
          className="orca-cm-tree-bar-btn is-icon"
          data-tree-zoom-out-btn="true"
          aria-label={copy.treeZoomOut}
          title={copy.treeZoomOut}
          onClick={onZoomOut}
        >
          <Minus size={11} strokeWidth={2} aria-hidden="true" />
        </button>
        <span className="orca-cm-tree-zoom-readout" data-tree-zoom-readout="true">
          {Math.round(scale * 100)}%
        </span>
        <button
          type="button"
          className="orca-cm-tree-bar-btn is-icon"
          data-tree-zoom-in-btn="true"
          aria-label={copy.treeZoomIn}
          title={copy.treeZoomIn}
          onClick={onZoomIn}
        >
          <Plus size={11} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}

export function SessionTreeEdges({
  edges,
  width,
  height
}: {
  edges: readonly PositionedTreeEdge[]
  width: number
  height: number
}): React.JSX.Element {
  const dimEdges = edges.filter((edge) => !edge.isHighlighted)
  const hiEdges = edges.filter((edge) => edge.isHighlighted)
  return (
    <svg
      className="orca-cm-tree-edges"
      width={width}
      height={height}
      data-session-tree-edges="true"
      aria-hidden="true"
    >
      {dimEdges.map((edge) => (
        <path
          key={edge.id}
          data-tree-edge="dim"
          d={edge.pathD}
          fill="none"
          stroke="var(--k-pencil)"
          strokeWidth={1.25}
          strokeLinecap="round"
        />
      ))}
      {hiEdges.map((edge) => (
        <path
          key={edge.id}
          data-tree-edge="active"
          d={edge.pathD}
          fill="none"
          stroke="var(--k-accent)"
          strokeWidth={1.8}
          strokeLinecap="round"
        />
      ))}
    </svg>
  )
}
