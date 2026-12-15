import React from 'react'
import { Archive, Check, Pin, RotateCcw } from 'lucide-react'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  formatCompactRelativeTime,
  highestStatus,
  splitHighlightSegments
} from './minimal-sidebar-model'
import { MinimalSidebarPixelAvatar } from './MinimalSidebarPixelAvatar'
import { canDragSettleRow } from './minimal-sidebar-settlement'
import type {
  MinimalSidebarAttributedItem,
  MinimalSidebarRow,
  MinimalSidebarStatus
} from './minimal-sidebar-types'

export function statusDotClassName(status: MinimalSidebarStatus): string {
  switch (status) {
    case 'failed':
      return 'is-failed'
    case 'needs_you':
      return 'is-needs-you'
    case 'done_unread':
      return 'is-done-unread'
    case 'working':
      return 'is-working'
    case 'idle':
      return 'is-idle'
  }
}

export function minimalSidebarStatusAccessibleLabel(
  row: Pick<MinimalSidebarRow, 'status' | 'settledState'>,
  t: Translate
): string {
  if (row.settledState === 'settled') {
    return t('minimalSidebar.statusSettled', 'Settled')
  }
  switch (row.status) {
    case 'needs_you':
      return t('minimalSidebar.statusNeedsYou', 'Needs you')
    case 'failed':
      return t('minimalSidebar.statusFailed', 'Error')
    case 'working':
      return t('minimalSidebar.statusWorking', 'Working')
    case 'done_unread':
      return t('minimalSidebar.statusDoneUnread', 'Done · unread')
    case 'idle':
      return t('minimalSidebar.statusIdle', 'Idle')
  }
}

function conversationDisplayState(
  row: MinimalSidebarRow
): Pick<MinimalSidebarRow, 'status' | 'settledState'> {
  if (row.settledState === 'settled' || row.kind === 'closed_session') {
    return { status: 'idle', settledState: 'settled' }
  }
  if (row.status === 'done_unread' && !row.unread) {
    return { status: 'idle' }
  }
  return {
    status: row.status,
    ...(row.status === 'done_unread' && row.unread ? { settledState: 'unread' } : {})
  }
}

export function minimalSidebarConversationStatusLabel(
  row: MinimalSidebarRow,
  t: Translate
): string {
  return minimalSidebarStatusAccessibleLabel(conversationDisplayState(row), t)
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
  dragHandle,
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
  dragHandle?: React.ReactNode
  action?: 'settle' | 'restore'
  pinnedPeekRowId?: string | null
  onSelect: (row: MinimalSidebarRow) => void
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
  const useSplitLayout = hasAction || hasInteractiveBadge || Boolean(dragHandle)
  const isUnreadBold = settledState ? settledState === 'unread' : row.unread
  const isMuted = settledState === 'settled' || (!settledState && status === 'idle')
  const statusAccessibleLabel = minimalSidebarConversationStatusLabel(row, t)
  const rowClassName = cn(
    'orca-ms-row',
    useSplitLayout && 'is-actionable',
    row.selected && 'is-selected',
    isUnreadBold && 'is-unread',
    isMuted && 'is-muted',
    indented && 'is-indent'
  )
  const isSettled = settledState === 'settled'
  const dotClass = cn('orca-ms-dot', isSettled ? 'is-settled' : statusDotClassName(status))
  const attributedItemsLabel = t('minimalSidebar.attributedItemsCount', '{{count}} linked items', {
    count: attributedItems.length
  })
  const isBadgeExpanded = pinnedPeekRowId === row.id

  const fusedBot =
    row.target.kind === 'chat' || row.target.kind === 'bot_home' ? row.target.bot : undefined

  const rowLeadAndMeta = (
    <>
      <span
        aria-hidden="true"
        className={dotClass}
        data-minimal-settled-symbol={isSettled ? 'check' : undefined}
      >
        {isSettled ? (
          <svg
            className="orca-ms-settled-check"
            viewBox="0 0 12 12"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M2.2 6.3 4.8 8.9 9.8 3.3" />
          </svg>
        ) : null}
      </span>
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
        className={rowClassName}
        aria-current={row.selected ? 'page' : undefined}
        onClick={() => onSelect(row)}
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
      data-has-row-action={hasAction ? '' : undefined}
      onMouseEnter={(event) => onHoverStart(row, event.currentTarget)}
      onMouseLeave={onHoverEnd}
    >
      <button
        type="button"
        className="orca-ms-row-main"
        aria-current={row.selected ? 'page' : undefined}
        onClick={() => onSelect(row)}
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

      {hasAction ? (
        <span className="orca-ms-row-trail">
          {timeLabel ? <span className="orca-ms-row-time">{timeLabel}</span> : null}
          <span className="orca-ms-row-actions">
            {canMarkRead ? (
              <button
                type="button"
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
        </span>
      ) : timeLabel ? (
        <span className="orca-ms-row-time orca-ms-row-time-pad">{timeLabel}</span>
      ) : null}
      {dragHandle}
    </div>
  )
})
