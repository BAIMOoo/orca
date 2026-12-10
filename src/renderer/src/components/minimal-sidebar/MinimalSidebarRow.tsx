import React from 'react'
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
  onSelect,
  onHoverStart,
  onHoverEnd
}: {
  row: MinimalSidebarRow
  query: string
  now: number
  indented?: boolean
  onSelect: (row: MinimalSidebarRow) => void
  onHoverStart: (row: MinimalSidebarRow, element: HTMLElement) => void
  onHoverEnd: () => void
}): React.JSX.Element {
  const timeLabel = formatCompactRelativeTime(row.lastActivityAt, now)
  return (
    <button
      type="button"
      className={cn(
        'orca-ms-row',
        row.selected && 'is-selected',
        row.unread && 'is-unread',
        row.status === 'idle' && 'is-muted',
        indented && 'is-indent'
      )}
      aria-current={row.selected ? 'page' : undefined}
      onClick={() => onSelect(row)}
      onMouseEnter={(event) => onHoverStart(row, event.currentTarget)}
      onMouseLeave={onHoverEnd}
      onFocus={(event) => onHoverStart(row, event.currentTarget)}
      onBlur={onHoverEnd}
    >
      <span aria-hidden="true" className={cn('orca-ms-dot', statusDotClassName(row.status))} />
      <span className="orca-ms-row-title">
        <HighlightedText text={row.title} query={query} />
      </span>
      {timeLabel ? <span className="orca-ms-row-time">{timeLabel}</span> : null}
    </button>
  )
})
