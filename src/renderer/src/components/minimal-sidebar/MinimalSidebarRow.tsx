import React from 'react'
import { Archive, Check, Pin, RotateCcw } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  minimalSidebarDragBoundary,
  type MinimalSidebarDragActivator
} from './minimal-sidebar-drag-activator'
import {
  formatCompactRelativeTime,
  highestStatus,
  splitHighlightSegments
} from './minimal-sidebar-model'
import { MinimalSidebarPixelAvatar } from './MinimalSidebarPixelAvatar'
import { useMinimalSidebarRowArrival } from './MinimalSidebarRowArrivalContext'
import { canDragSettleRow } from './minimal-sidebar-settlement'
import { conversationDisplayState } from './minimal-sidebar-tab-status'
import {
  MinimalStatusDot,
  minimalSidebarConversationStatusLabel,
  minimalSidebarStatusAccessibleLabel,
  statusDotClassName
} from './MinimalStatusDot'
import type { MinimalSidebarAttributedItem, MinimalSidebarRow } from './minimal-sidebar-types'

export {
  minimalSidebarConversationStatusLabel,
  minimalSidebarStatusAccessibleLabel,
  statusDotClassName
}

function attributedBadgeToneClass(items: readonly MinimalSidebarAttributedItem[]): string {
  const top = highestStatus(items.map((entry) => entry.status))
  if (top === 'needs_you') {
    return 'is-yellow'
  }
  if (top === 'failed') {
    return 'is-red'
  }
  if (top === 'working') {
    return 'is-blue'
  }
  if (top === 'done_unread') {
    return 'is-green'
  }
  return ''
}

export function HighlightedText({
  text,
  query
}: {
  text: string
  query: string
}): React.JSX.Element {
  const segments = splitHighlightSegments(text, query)
  if (segments.length === 1 && !segments[0]!.match) {
    return <>{text}</>
  }
  return (
    <>
      {segments.map((segment) =>
        segment.match ? (
          <mark key={segment.start} className="orca-ms-mark">
            {segment.text}
          </mark>
        ) : (
          <React.Fragment key={segment.start}>{segment.text}</React.Fragment>
        )
      )}
    </>
  )
}

export const MinimalSidebarRowItem = React.memo(function MinimalSidebarRowItem({
  row,
  query,
  now,
  indented = false,
  trailingTag,
  dragActivator,
  action,
  pinnedPeekRowId,
  onSelect,
  onMarkRead,
  onSettle,
  onRestore,
  onHoverStart,
  onHoverEnd,
  onInspectAttributedItems
}: {
  row: MinimalSidebarRow
  query: string
  now: number
  indented?: boolean
  trailingTag?: string
  dragActivator?: MinimalSidebarDragActivator
  action?: 'settle' | 'restore'
  pinnedPeekRowId?: string | null
  onSelect: (row: MinimalSidebarRow, clickCount?: number) => void
  onMarkRead?: (row: MinimalSidebarRow) => void
  onSettle?: (row: MinimalSidebarRow) => void
  onRestore?: (row: MinimalSidebarRow) => void
  onHoverStart: (row: MinimalSidebarRow, element: HTMLElement) => void
  onHoverEnd: () => void
  onInspectAttributedItems?: (
    row: MinimalSidebarRow,
    rowElement: HTMLElement,
    triggerElement: HTMLElement
  ) => void
}): React.JSX.Element {
  const t = useTranslate()
  const timeLabel = formatCompactRelativeTime(row.lastActivityAt, now)
  const { status, settledState } = conversationDisplayState(row)
  const isSettledRow = settledState === 'settled' || action === 'restore'
  const rowArrival = useMinimalSidebarRowArrival(row, isSettledRow)
  const canMarkRead =
    settledState !== 'settled' &&
    action !== 'restore' &&
    Boolean(row.canMarkRead) &&
    Boolean(onMarkRead)
  const canSettle =
    settledState !== 'settled' &&
    action === 'settle' &&
    Boolean(onSettle) &&
    canDragSettleRow(row).allowed
  const canRestore = action === 'restore' && Boolean(onRestore)
  const hasAction = canMarkRead || canSettle || canRestore
  const attributedItems = row.attributedItems ?? []
  const hasInteractiveBadge = attributedItems.length > 0
  const useSplitLayout = hasAction || hasInteractiveBadge
  const isUnreadBold = settledState ? settledState === 'unread' : row.unread
  const isMuted = settledState === 'settled' || (!settledState && status === 'idle')
  const statusAccessibleLabel = minimalSidebarConversationStatusLabel(row, t)
  const rowClassName = cn(
    'orca-ms-row',
    dragActivator && 'touch-manipulation',
    useSplitLayout && 'is-actionable',
    row.selected && 'is-selected',
    isUnreadBold && 'is-unread',
    isMuted && 'is-muted',
    indented && 'is-indent'
  )
  const displayStatus = settledState === 'settled' ? 'settled' : status
  const attributedItemsLabel = t('minimalSidebar.attributedItemsCount', '{{count}} linked items', {
    count: attributedItems.length
  })
  const isBadgeExpanded = pinnedPeekRowId === row.id

  const fusedBot =
    row.target.kind === 'chat' || row.target.kind === 'bot_home' ? row.target.bot : undefined

  const rowLeadAndMeta = (
    <>
      <MinimalStatusDot status={displayStatus} />
      <span className="sr-only">{statusAccessibleLabel}: </span>
      {row.isFusedBot && row.botId ? (
        <span className="orca-ms-fused-avatar" data-fused-bot-avatar={row.botId}>
          <MinimalSidebarPixelAvatar
            botId={row.botId}
            bot={fusedBot}
            hostId={fusedBot?.hostId ?? row.hostId}
            size={16}
          />
        </span>
      ) : null}
      {row.isPinned ? <Pin aria-hidden="true" className="orca-ms-pin-icon size-2.5" /> : null}
      <span className="orca-ms-row-title">
        <HighlightedText text={row.title} query={query} />
      </span>
      {row.branchBadge ? (
        <span className="orca-ms-branch-badge" title={row.branchBadge}>
          <HighlightedText text={row.branchBadge} query={query} />
        </span>
      ) : null}
      {trailingTag ? (
        <span className="orca-ms-trail-tag" title={trailingTag}>
          {trailingTag}
        </span>
      ) : null}
    </>
  )

  if (!useSplitLayout) {
    return (
      <button
        type="button"
        {...dragActivator?.row}
        {...dragActivator?.button}
        className={rowClassName}
        data-row-arrival={rowArrival}
        aria-current={row.selected ? 'page' : undefined}
        onClick={(event) => onSelect(row, event.detail)}
        onMouseEnter={(event) => onHoverStart(row, event.currentTarget)}
        onMouseLeave={onHoverEnd}
        onFocus={(event) => onHoverStart(row, event.currentTarget)}
        onBlur={onHoverEnd}
      >
        {rowLeadAndMeta}
        {timeLabel ? <span className="orca-ms-row-time">{timeLabel}</span> : null}
      </button>
    )
  }

  const markReadLabel = t('minimalSidebar.markRead', 'Mark as read')
  const settleLabel = t('minimalSidebar.settleRow', 'Settle')
  const settleTitle = t('minimalSidebar.settleRowTooltip', 'Settle (move to Settled)')
  const restoreLabel = t('minimalSidebar.restoreRow', 'Move back')
  const restoreTitle = t('minimalSidebar.restoreRowTooltip', 'Move back to active list')

  return (
    <div
      className={rowClassName}
      {...dragActivator?.row}
      data-row-arrival={rowArrival}
      data-has-row-action={hasAction ? '' : undefined}
      onMouseEnter={(event) => onHoverStart(row, event.currentTarget)}
      onMouseLeave={onHoverEnd}
    >
      <button
        type="button"
        {...dragActivator?.button}
        className="orca-ms-row-main"
        aria-current={row.selected ? 'page' : undefined}
        onClick={(event) => onSelect(row, event.detail)}
        onFocus={(event) =>
          onHoverStart(
            row,
            event.currentTarget.closest<HTMLElement>('.orca-ms-row') ?? event.currentTarget
          )
        }
        onBlur={onHoverEnd}
      >
        {rowLeadAndMeta}
      </button>

      {hasInteractiveBadge ? (
        <button
          type="button"
          {...minimalSidebarDragBoundary}
          className={cn('orca-ms-item-badge', attributedBadgeToneClass(attributedItems))}
          data-attributed-items={attributedItems.length}
          aria-label={attributedItemsLabel}
          aria-haspopup="dialog"
          aria-expanded={isBadgeExpanded}
          title={attributedItemsLabel}
          onClick={(event) => {
            event.stopPropagation()
            const rowEl =
              event.currentTarget.closest<HTMLElement>('.orca-ms-row') ?? event.currentTarget
            onInspectAttributedItems?.(row, rowEl, event.currentTarget)
          }}
        >
          {attributedItems.length}
        </button>
      ) : null}

      {timeLabel ? <span className="orca-ms-row-time">{timeLabel}</span> : null}
      {hasAction ? (
        <span className="orca-ms-row-actions">
          {canMarkRead ? (
            <button
              type="button"
              {...minimalSidebarDragBoundary}
              className="orca-ms-row-action is-mark-read"
              data-minimal-mark-read=""
              aria-label={markReadLabel}
              title={markReadLabel}
              onClick={(event) => {
                event.stopPropagation()
                onMarkRead?.(row)
              }}
            >
              <Check aria-hidden="true" className="size-3.5" />
            </button>
          ) : null}
          {canSettle ? (
            <button
              type="button"
              {...minimalSidebarDragBoundary}
              className="orca-ms-row-action is-settle"
              data-minimal-settle=""
              aria-label={settleLabel}
              title={settleTitle}
              onClick={(event) => {
                event.stopPropagation()
                onSettle?.(row)
              }}
            >
              <Archive aria-hidden="true" className="size-3.5" />
            </button>
          ) : null}
          {canRestore ? (
            <button
              type="button"
              {...minimalSidebarDragBoundary}
              className="orca-ms-row-action is-restore"
              data-minimal-restore=""
              aria-label={restoreLabel}
              title={restoreTitle}
              onClick={(event) => {
                event.stopPropagation()
                onRestore?.(row)
              }}
            >
              <RotateCcw aria-hidden="true" className="size-3" />
            </button>
          ) : null}
        </span>
      ) : null}
    </div>
  )
})
