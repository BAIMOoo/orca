import type { RefObject } from 'react'
import { GitFork } from 'lucide-react'
import { cn } from '@/lib/class-names'
import type { ChatMarginTreeModel, ChatMarginTreeNode } from './chat-margins-contracts'
import { CHAT_MARGIN_TRANSCRIPT_GAP_PX, type ChatMarginGeometry } from './chat-margins-geometry'
import type { ChatMarginsCopy } from './chat-margins-i18n'
import { isChatMarginTreeNodeNavigable } from './chat-margins-navigation'
import { summarizeTreeActiveStatus } from './chat-margins-tree-panel-geometry'
import { buildTreeAdjacency } from './chat-margins-tree-viewport'
import { SessionTreeStatusIndicator, treeStatusColorVar } from './SessionTreeStatusIndicator'

/** Computes horizontal width budget for the degraded pill so it never intrudes into transcript or header controls. */
export function resolveTreeAnchorPillBudget(
  geometry: Pick<
    ChatMarginGeometry,
    | 'canDockLeft'
    | 'leftZoneWidth'
    | 'leftMarginPx'
    | 'leftPillPlacement'
    | 'leftPillCompact'
    | 'leftPillWidthPx'
    | 'leftPillLeftPx'
  >
): {
  maxWidthPx: number
  showNodeCount: boolean
  compactCount: boolean
  showActiveText: boolean
} {
  if (geometry.leftPillCompact) {
    return {
      maxWidthPx: geometry.leftPillWidthPx,
      showNodeCount: false,
      compactCount: false,
      showActiveText: false
    }
  }
  if (geometry.leftPillPlacement !== 'margin') {
    return {
      maxWidthPx: geometry.leftPillWidthPx,
      showNodeCount: geometry.leftPillWidthPx >= 64,
      compactCount: geometry.leftPillWidthPx < 116,
      showActiveText: false
    }
  }
  const safeMarginSpace =
    geometry.canDockLeft && geometry.leftZoneWidth > 0
      ? geometry.leftZoneWidth - geometry.leftPillLeftPx
      : geometry.leftMarginPx - geometry.leftPillLeftPx - CHAT_MARGIN_TRANSCRIPT_GAP_PX
  const maxWidthPx = Math.max(24, Math.min(176, Math.floor(safeMarginSpace)))
  return {
    maxWidthPx,
    showNodeCount: maxWidthPx >= 64,
    compactCount: maxWidthPx < 116,
    showActiveText: maxWidthPx >= 168
  }
}

/** Resolves Scheme B mini-anchor entries, skipping non-navigable grouping nodes (e.g. item groups) to bind the nearest navigable parent session. */
export function buildCurrentLineageAnchor(tree: ChatMarginTreeModel): {
  currentNode: ChatMarginTreeNode | null
  parentNode: ChatMarginTreeNode | null
  directChildCount: number
} {
  const { byId, childrenById, parentById, rootId } = buildTreeAdjacency(tree.nodes, tree.rootId)
  const currentNode =
    byId.get(tree.currentNodeId) ?? (rootId ? byId.get(rootId) : undefined) ?? tree.nodes[0] ?? null
  let parentNode: ChatMarginTreeNode | null = null
  if (currentNode) {
    const visited = new Set<string>([currentNode.id])
    let cursor = parentById.get(currentNode.id) ?? null
    while (cursor && !visited.has(cursor)) {
      visited.add(cursor)
      const candidate = byId.get(cursor)
      if (candidate && isChatMarginTreeNodeNavigable(candidate)) {
        parentNode = candidate
        break
      }
      cursor = parentById.get(cursor) ?? null
    }
  }
  const directChildCount = currentNode ? (childrenById.get(currentNode.id)?.length ?? 0) : 0
  return { currentNode, parentNode, directChildCount }
}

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
    const pillBudget = resolveTreeAnchorPillBudget(geometry)
    const showCount = totalNodes > 1 && pillBudget.showNodeCount
    const isTightCount = showCount && pillBudget.compactCount
    const activeText = activeSummary
      ? copy.treeActiveCount(activeSummary.status, activeSummary.count)
      : null
    const totalSummary = totalNodes > 1 ? copy.treeRelatedNodesSummary(totalNodes) : null
    const pillAriaLabel = totalSummary
      ? activeText
        ? `${copy.treeRegionLabel} · ${totalSummary} (${activeText})`
        : `${copy.treeRegionLabel} · ${totalSummary}`
      : copy.treeRegionLabel
    const pillTitle = totalSummary
      ? activeText
        ? `${copy.treeOpenCanvasTitle} · ${totalSummary} (${activeText})`
        : `${copy.treeOpenCanvasTitle} · ${totalSummary}`
      : geometry.leftPillCompact
        ? copy.treeRegionLabel
        : copy.treeOpenCanvasTitle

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
          data-pill-max-width={pillBudget.maxWidthPx}
          data-tree-single={isQuiet ? 'true' : 'false'}
          data-native-chat-typing-redirect-ignore="true"
          className={cn(
            'orca-cm-edge-pill',
            isHeaderPill && 'is-header',
            geometry.leftPillCompact && 'is-compact',
            isTightCount && 'is-tight-count',
            isQuiet && 'is-quiet'
          )}
          style={{
            left: geometry.leftPillLeftPx,
            top: geometry.leftPillTopPx,
            maxWidth: pillBudget.maxWidthPx
          }}
          aria-label={pillAriaLabel}
          aria-expanded={panelOpen}
          title={pillTitle}
          onClick={onOpenPanel}
        >
          {geometry.leftPillCompact ? (
            <>
              <GitFork size={12} strokeWidth={1.8} aria-hidden="true" />
              {activeSummary ? (
                <span
                  className="orca-cm-pill-compact-dot"
                  data-status-indicator={activeSummary.status}
                  style={{ background: treeStatusColorVar(activeSummary.status) }}
                  aria-hidden="true"
                />
              ) : null}
            </>
          ) : (
            <>
              {activeSummary ? (
                <SessionTreeStatusIndicator status={activeSummary.status} />
              ) : (
                <GitFork
                  size={isTightCount ? 11 : 12}
                  strokeWidth={1.8}
                  className="orca-cm-pill-icon"
                  aria-hidden="true"
                />
              )}
              <span className="orca-cm-pill-text">
                <span className="orca-cm-pill-label">{copy.treeBadgeLabel}</span>
                {showCount ? (
                  <span className="orca-cm-pill-count" data-tree-pill-count={totalNodes}>
                    {pillBudget.compactCount ? `·${totalNodes}` : ` · ${totalNodes}`}
                  </span>
                ) : null}
              </span>
              {activeSummary && pillBudget.showActiveText ? (
                <span
                  className="orca-cm-pill-meta"
                  style={{ color: treeStatusColorVar(activeSummary.status) }}
                >
                  {activeText}
                </span>
              ) : null}
            </>
          )}
        </button>
      </div>
    )
  }

  const { currentNode, parentNode, directChildCount } = buildCurrentLineageAnchor(tree)
  const maxAnchorWidth = Math.min(176, Math.max(140, geometry.leftZoneWidth - 12))
  const summaryLabel =
    directChildCount > 0
      ? copy.treeDirectAndTotal(directChildCount, totalNodes)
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
