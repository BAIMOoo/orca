import React from 'react'
import { Check, Pin, RotateCcw } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  formatCompactRelativeTime,
  highestStatus,
  splitHighlightSegments
} from './minimal-sidebar-model'
import { MinimalSidebarPixelAvatar } from './MinimalSidebarPixelAvatar'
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

export function rowDotClassName(row: Pick<MinimalSidebarRow, 'status' | 'settledState'>): string {
  if (row.settledState === 'viewed') {
    return 'is-done-viewed'
  }
  if (row.settledState === 'settled') {
    return 'is-idle'
  }
  return statusDotClassName(row.status)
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
  action,
  onSelect,
  onSettle,
  onRestore,
  onHoverStart,
  onHoverEnd
}: {
  row: MinimalSidebarRow
  query: string
  now: number
  indented?: boolean
  trailingTag?: string
  action?: 'settle' | 'restore'
  onSelect: (row: MinimalSidebarRow) => void
  onSettle?: (row: MinimalSidebarRow) => void
  onRestore?: (row: MinimalSidebarRow) => void
  onHoverStart: (row: MinimalSidebarRow, element: HTMLElement) => void
  onHoverEnd: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const timeLabel = formatCompactRelativeTime(row.lastActivityAt, now)
  const isLiveHome = Boolean(row.isHomeChat || row.kind === 'bot_home')
  const canSettle =
    action === 'settle' &&
    !isLiveHome &&
    Boolean(onSettle) &&
    row.status !== 'failed' &&
    row.status !== 'needs_you' &&
    row.status !== 'working'
  const canRestore = action === 'restore' && Boolean(onRestore)
  const hasAction = canSettle || canRestore
  const isUnreadBold = row.settledState ? row.settledState === 'unread' : row.unread
  const isMuted = row.settledState === 'settled' || (!row.settledState && row.status === 'idle')
  const attributedItems = row.attributedItems ?? []
  const rowClassName = cn(
    'orca-ms-row',
    hasAction && 'is-actionable',
    row.selected && 'is-selected',
    isUnreadBold && 'is-unread',
    isMuted && 'is-muted',
    indented && 'is-indent'
  )
  const dotClass = cn('orca-ms-dot', rowDotClassName(row))

  const rowLeadAndMeta = (
    <>
      <span aria-hidden="true" className={dotClass} />
      {row.isFusedBot && row.botId ? (
        <span className="orca-ms-fused-avatar" data-fused-bot-avatar={row.botId}>
          <MinimalSidebarPixelAvatar botId={row.botId} size={16} />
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
      {attributedItems.length > 0 ? (
        <span
          className={cn('orca-ms-item-badge', attributedBadgeToneClass(attributedItems))}
          data-attributed-items={attributedItems.length}
          title={t('minimalSidebar.attributedItemsCount', '{{count}} linked items', {
            count: attributedItems.length
          })}
        >
          {attributedItems.length}
        </span>
      ) : null}
    </>
  )

  if (!hasAction) {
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

  const actionLabel = canSettle
    ? t('minimalSidebar.settleRow', 'Settle')
    : t('minimalSidebar.restoreRow', 'Move back')
  const actionTitle = canSettle
    ? t('minimalSidebar.settleRowTooltip', 'Settle (move to Settled)')
    : t('minimalSidebar.restoreRowTooltip', 'Move back to active list')

  return (
    <div
      className={rowClassName}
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

      <span className="orca-ms-row-trail">
        {timeLabel ? <span className="orca-ms-row-time">{timeLabel}</span> : null}
        <button
          type="button"
          className={cn('orca-ms-row-action', canSettle ? 'is-settle' : 'is-restore')}
          aria-label={actionLabel}
          title={actionTitle}
          onClick={(event) => {
            event.stopPropagation()
            if (canSettle) {
              onSettle?.(row)
            } else {
              onRestore?.(row)
            }
          }}
        >
          {canSettle ? (
            <Check aria-hidden="true" className="size-3.5" />
          ) : (
            <RotateCcw aria-hidden="true" className="size-3" />
          )}
        </button>
      </span>
    </div>
  )
})
