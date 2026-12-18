import type { RefObject } from 'react'
import { GitFork } from 'lucide-react'
import { cn } from '@/lib/class-names'
import type { ChatMarginTreeModel, ChatMarginTreeNode } from './chat-margins-contracts'
import type { ChatMarginGeometry } from './chat-margins-geometry'
import type { ChatMarginsCopy } from './chat-margins-i18n'
import { summarizeTreeActiveStatus } from './chat-margins-tree-panel-geometry'
import { buildTreeAdjacency } from './chat-margins-tree-viewport'
import { SessionTreeStatusIndicator, treeStatusColorVar } from './SessionTreeStatusIndicator'

export function SessionTreeAnchor({
  tree,
  geometry,
  panelOpen,
  copy,
  anchorRef,
  triggerRef,
  onOpenPanel,
  onJumpNode
}: {
  tree: ChatMarginTreeModel
  geometry: ChatMarginGeometry
  panelOpen: boolean
  copy: ChatMarginsCopy
  anchorRef: RefObject<HTMLDivElement | null>
  triggerRef: RefObject<HTMLButtonElement | null>
  onOpenPanel: () => void
  onJumpNode: (node: ChatMarginTreeNode) => void
}): React.JSX.Element {
  const totalNodes = tree.nodes.length
  const activeSummary = summarizeTreeActiveStatus(tree.nodes)
  const useMiniAnchor = geometry.canDockLeft && totalNodes > 1

  if (!useMiniAnchor) {
    const isHeaderPill = geometry.leftPillPlacement === 'header'
    const isQuiet = totalNodes <= 1
    const pillLabel =
      totalNodes > 1 ? `${copy.treeBadgeLabel} · ${totalNodes}` : copy.treeBadgeLabel

    return (
      <div
        ref={anchorRef}
        className={cn('orca-cm-tree-anchor-host', panelOpen && 'is-open')}
        data-session-tree-anchor="pill"
      >
        <button
          ref={triggerRef}
          type="button"
          data-session-tree-trigger="true"
          data-pill-placement={geometry.leftPillPlacement}
          data-pill-compact={geometry.leftPillCompact ? 'true' : 'false'}
          data-tree-single={isQuiet ? 'true' : 'false'}
          data-native-chat-typing-redirect-ignore="true"
          className={cn(
            'orca-cm-edge-pill',
            isHeaderPill && 'is-header',
            geometry.leftPillCompact && 'is-compact',
            isQuiet && 'is-quiet'
          )}
          style={{ left: geometry.leftPillLeftPx, top: geometry.leftPillTopPx }}
          aria-label={copy.treeRegionLabel}
          aria-expanded={panelOpen}
          title={geometry.leftPillCompact ? copy.treeRegionLabel : copy.treeOpenCanvasTitle}
          onClick={onOpenPanel}
        >
          {geometry.leftPillCompact ? (
            <GitFork size={12} strokeWidth={1.8} aria-hidden="true" />
          ) : (
            <>
              {activeSummary ? (
                <SessionTreeStatusIndicator status={activeSummary.status} />
              ) : (
                <GitFork
                  size={12}
                  strokeWidth={1.8}
                  className="orca-cm-pill-icon"
                  aria-hidden="true"
                />
              )}
              <span>{pillLabel}</span>
              {activeSummary && !isHeaderPill ? (
                <span
                  className="orca-cm-pill-meta"
                  style={{ color: treeStatusColorVar(activeSummary.status) }}
                >
                  {copy.treeActiveCount(activeSummary.status, activeSummary.count)}
                </span>
              ) : null}
            </>
          )}
        </button>
      </div>
    )
  }

  const { byId, childrenById, parentById, rootId } = buildTreeAdjacency(tree.nodes, tree.rootId)
  const currentNode =
    byId.get(tree.currentNodeId) ?? (rootId ? byId.get(rootId) : undefined) ?? tree.nodes[0]
  const parentId = currentNode ? (parentById.get(currentNode.id) ?? null) : null
  const parentNode = parentId ? (byId.get(parentId) ?? null) : null
  const directChildren = currentNode ? (childrenById.get(currentNode.id) ?? []) : []
  const maxAnchorWidth = Math.min(176, Math.max(140, geometry.leftZoneWidth - 12))
  const summaryLabel =
    directChildren.length > 0
      ? copy.treeDirectAndTotal(directChildren.length, totalNodes)
      : copy.treeRelatedTotal(totalNodes)

  return (
    <div
      ref={anchorRef}
      className={cn('orca-cm-mini-anchor', panelOpen && 'is-open')}
      data-session-tree-anchor="mini"
      data-native-chat-typing-redirect-ignore="true"
      role="navigation"
      aria-label={copy.treeRegionLabel}
      style={{
        left: 12,
        top: geometry.memoDockedTopPx,
        maxWidth: maxAnchorWidth
      }}
    >
      {parentNode ? (
        <>
          <button
            type="button"
            className="orca-cm-mini-row is-parent"
            data-tree-anchor-parent={parentNode.id}
            title={copy.treeJumpParentTitle(parentNode.label)}
            aria-label={copy.treeJumpParentTitle(parentNode.label)}
            onClick={() => onJumpNode(parentNode)}
          >
            <SessionTreeStatusIndicator status={parentNode.status} />
            <span className="orca-cm-mini-txt">↑ {parentNode.label}</span>
          </button>
          <span className="orca-cm-mini-stem" aria-hidden="true" />
        </>
      ) : null}

      {currentNode ? (
        <>
          <button
            type="button"
            className="orca-cm-mini-row is-current"
            data-tree-anchor-current={currentNode.id}
            aria-current="page"
            title={copy.treeCurrentOpenTitle}
            onClick={onOpenPanel}
          >
            <SessionTreeStatusIndicator status={currentNode.status} />
            <span className="orca-cm-mini-txt">{currentNode.label}</span>
          </button>
          <span className="orca-cm-mini-stem" aria-hidden="true" />
        </>
      ) : null}

      <button
        ref={triggerRef}
        type="button"
        className="orca-cm-mini-row is-open-btn"
        data-session-tree-trigger="true"
        aria-expanded={panelOpen}
        aria-label={`${copy.treeRegionLabel} · ${summaryLabel}`}
        title={copy.treeOpenCanvasTitle}
        onClick={onOpenPanel}
      >
        <span className="orca-cm-mini-summary">
          {activeSummary ? <SessionTreeStatusIndicator status={activeSummary.status} /> : null}
          <span className="orca-cm-mini-txt">{summaryLabel}</span>
        </span>
        <span className="orca-cm-mini-open-tag">{copy.treeOpenCanvas}</span>
      </button>
    </div>
  )
}
