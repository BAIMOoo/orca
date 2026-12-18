import type { CSSProperties, FocusEvent, KeyboardEvent, MouseEvent } from 'react'
import { cn } from '@/lib/class-names'
import type { ChatMarginTreeLayoutDir } from './chat-margins-contracts'
import type { ChatMarginsCopy } from './chat-margins-i18n'
import type { PositionedTreeNode } from './chat-margins-tree-layout'
import { SessionTreeStatusIndicator, treeStatusColorVar } from './SessionTreeStatusIndicator'

type TreeNodeCardStyle = CSSProperties & {
  '--node-status-color': string
}

export function SessionTreeNodeCard({
  item,
  direction,
  isPulsing,
  copy,
  onSelectNode,
  onToggleBranch,
  onHoverNode,
  onFocusNode,
  onBlurNode,
  onKeyDownNode
}: {
  item: PositionedTreeNode
  direction: ChatMarginTreeLayoutDir
  isPulsing: boolean
  copy: ChatMarginsCopy
  onSelectNode: (item: PositionedTreeNode) => void
  onToggleBranch: (nodeId: string) => void
  onHoverNode: (event: MouseEvent<HTMLDivElement> | null, item: PositionedTreeNode | null) => void
  onFocusNode: (item: PositionedTreeNode) => void
  onBlurNode: (event: FocusEvent<HTMLDivElement>) => void
  onKeyDownNode?: (event: KeyboardEvent<HTMLDivElement>) => void
}): React.JSX.Element {
  const { node, isActive, isCollapsed, hasChildren, hiddenDescendantCount } = item
  const statusLabel = copy.statusLabels[node.status]
  const kindLabel = copy.kindLabels[node.kind]
  const statusColor = treeStatusColorVar(node.status)
  const ariaLabel = `${node.label} (${kindLabel}, ${statusLabel})`

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      event.stopPropagation()
      if (event.shiftKey && hasChildren) {
        onToggleBranch(node.id)
      } else {
        onSelectNode(item)
      }
      return
    }
    onKeyDownNode?.(event)
  }

  const cardStyle: TreeNodeCardStyle = {
    left: item.x,
    top: item.y,
    width: item.width,
    minHeight: item.height,
    '--node-status-color': statusColor
  }

  const foldStyle: CSSProperties =
    direction === 'vertical'
      ? {
          left: item.width / 2,
          top: item.height - 9,
          transform: 'translateX(-50%)'
        }
      : {
          left: item.width - 9,
          top: item.height / 2,
          transform: 'translateY(-50%)'
        }

  return (
    <div
      className="orca-cm-card-wrap"
      style={cardStyle}
      data-tree-node-wrap={node.id}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div
        role="button"
        tabIndex={0}
        data-tree-node-id={node.id}
        data-tree-node-kind={node.kind}
        data-tree-node-status={node.status}
        data-tree-node-current={isActive ? 'true' : 'false'}
        aria-label={ariaLabel}
        aria-current={isActive ? 'true' : undefined}
        className={cn(
          'orca-cm-card',
          isActive && 'is-current',
          isPulsing && 'is-pulse',
          !item.isOnActivePath && 'is-branch'
        )}
        onClick={(event) => {
          event.stopPropagation()
          onSelectNode(item)
        }}
        onKeyDown={handleKeyDown}
        onFocus={() => onFocusNode(item)}
        onBlur={(event) => onBlurNode(event)}
        onMouseEnter={(event) => onHoverNode(event, item)}
        onMouseLeave={(event) => onHoverNode(event, null)}
      >
        <div className="orca-cm-card-top">
          <span className="orca-cm-card-kind">{kindLabel}</span>
          <span className="orca-cm-card-status">
            <SessionTreeStatusIndicator status={node.status} />
            <span>{statusLabel}</span>
          </span>
        </div>
        <div className="orca-cm-card-title">{node.label}</div>
      </div>

      {hasChildren ? (
        <button
          type="button"
          className={cn('orca-cm-fold-btn', isCollapsed && 'is-collapsed')}
          style={foldStyle}
          data-tree-fold-btn={node.id}
          data-tree-collapsed-count={isCollapsed ? node.id : undefined}
          aria-expanded={!isCollapsed}
          aria-label={
            isCollapsed ? copy.expandBranchLabel(hiddenDescendantCount) : copy.treeFoldBranchLabel
          }
          title={
            isCollapsed ? copy.expandBranchLabel(hiddenDescendantCount) : copy.treeFoldBranchLabel
          }
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            onToggleBranch(node.id)
          }}
        >
          {isCollapsed ? `+${hiddenDescendantCount}` : '−'}
        </button>
      ) : null}
    </div>
  )
}
