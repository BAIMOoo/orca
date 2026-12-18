import { Crosshair, Maximize, Minus, Plus } from 'lucide-react'
import type { ChatMarginsCopy } from './chat-margins-i18n'
import { formatTreeNodeHoverMeta } from './chat-margins-lineage'
import type { PositionedTreeNode } from './chat-margins-tree-layout'
import {
  computeTreeTooltipPosition,
  formatTreeNodeCreatedAt
} from './chat-margins-tree-panel-geometry'
import { SessionTreeStatusIndicator, treeStatusColorVar } from './SessionTreeStatusIndicator'

export function SessionTreeTooltip({
  item,
  anchorX,
  anchorY,
  viewportWidth,
  viewportHeight,
  copy
}: {
  item: PositionedTreeNode
  anchorX: number
  anchorY: number
  viewportWidth: number
  viewportHeight: number
  copy: ChatMarginsCopy
}): React.JSX.Element {
  const pos = computeTreeTooltipPosition({
    anchorX,
    anchorY,
    viewportWidth,
    viewportHeight
  })
  const createdTime = formatTreeNodeCreatedAt(item.node.createdAt)

  return (
    <div
      className="orca-cm-tree-tip"
      data-session-tree-tooltip="true"
      style={{
        left: pos.left,
        top: pos.top,
        maxWidth: pos.maxWidth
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
  return (
    <div className="orca-cm-tree-bar" data-session-tree-toolbar="true">
      <div className="orca-cm-tree-bar-group">
        <button
          type="button"
          className="orca-cm-tree-bar-btn"
          data-tree-focus-btn="true"
          onClick={onFocusCurrent}
        >
          <Crosshair size={11} strokeWidth={1.9} aria-hidden="true" />
          <span>{copy.treeFocusCurrent}</span>
        </button>
        <button
          type="button"
          className="orca-cm-tree-bar-btn"
          data-tree-fit-btn="true"
          onClick={onFitView}
        >
          <Maximize size={11} strokeWidth={1.9} aria-hidden="true" />
          <span>{copy.treeFitView}</span>
        </button>
        {hasCollapsedBranches || canFoldSiblings ? (
          <button
            type="button"
            className="orca-cm-tree-bar-btn"
            data-tree-fold-siblings-btn="true"
            onClick={onToggleFoldSiblings}
          >
            {hasCollapsedBranches ? copy.treeExpandAll : copy.treeFoldSiblings}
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
