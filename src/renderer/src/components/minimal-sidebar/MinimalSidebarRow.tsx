import React from 'react'
import { Check, RotateCcw } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { formatCompactRelativeTime, splitHighlightSegments } from './minimal-sidebar-model'
import type { MinimalSidebarRow, MinimalSidebarStatus } from './minimal-sidebar-types'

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
  action?: 'settle' | 'restore'
  onSelect: (row: MinimalSidebarRow) => void
  onSettle?: (row: MinimalSidebarRow) => void
  onRestore?: (row: MinimalSidebarRow) => void
  onHoverStart: (row: MinimalSidebarRow, element: HTMLElement) => void
  onHoverEnd: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const timeLabel = formatCompactRelativeTime(row.lastActivityAt, now)
  const canSettle =
    action === 'settle' &&
    Boolean(onSettle) &&
    row.status !== 'failed' &&
    row.status !== 'needs_you' &&
    row.status !== 'working'
  const canRestore = action === 'restore' && Boolean(onRestore)
  const hasAction = canSettle || canRestore
  const isUnreadBold = row.settledState ? row.settledState === 'unread' : row.unread
  const isMuted = row.settledState === 'settled' || (!row.settledState && row.status === 'idle')
  const rowClassName = cn(
    'orca-ms-row',
    hasAction && 'is-actionable',
    row.selected && 'is-selected',
    isUnreadBold && 'is-unread',
    isMuted && 'is-muted',
    indented && 'is-indent'
  )
  const dotClass = cn('orca-ms-dot', rowDotClassName(row))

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
        <span aria-hidden="true" className={dotClass} />
        <span className="orca-ms-row-title">
          <HighlightedText text={row.title} query={query} />
        </span>
        {timeLabel ? <span className="orca-ms-row-time">{timeLabel}</span> : null}
      </button>
    )
  }

  const actionLabel = canSettle
    ? t('minimalSidebar.settleRow', 'Settle')
    : t('minimalSidebar.restoreRow', 'Move back')
  const actionTitle = canSettle
    ? t('minimalSidebar.settleRowTooltip', 'Settle (move to Settled)')
    : t('minimalSidebar.restoreRowTooltip', 'Move back to Sessions')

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
        <span aria-hidden="true" className={dotClass} />
        <span className="orca-ms-row-title">
          <HighlightedText text={row.title} query={query} />
        </span>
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
