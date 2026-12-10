import React from 'react'
import { ChevronRight } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { MinimalSidebarRowItem } from './MinimalSidebarRow'
import type {
  MinimalSidebarFolds,
  MinimalSidebarRow,
  MinimalSidebarSectionFoldKey,
  MinimalSidebarStatusBuckets
} from './minimal-sidebar-types'

export const MinimalSidebarStatusView = React.memo(function MinimalSidebarStatusView({
  buckets,
  folds,
  onlyAttention,
  query,
  now,
  onToggleSection,
  onSelectRow,
  onHoverStart,
  onHoverEnd
}: {
  buckets: MinimalSidebarStatusBuckets
  folds: MinimalSidebarFolds
  onlyAttention: boolean
  query: string
  now: number
  onToggleSection: (section: MinimalSidebarSectionFoldKey) => void
  onSelectRow: (row: MinimalSidebarRow) => void
  onHoverStart: (row: MinimalSidebarRow, element: HTMLElement) => void
  onHoverEnd: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const workingOpen = folds.working || query.trim().length > 0

  return (
    <>
      <button
        type="button"
        className="orca-ms-sec-hd"
        aria-expanded={folds.needs}
        onClick={() => onToggleSection('needs')}
      >
        <span className="orca-ms-sec-hd-left">
          <ChevronRight
            aria-hidden="true"
            className={cn('orca-ms-chev', folds.needs && 'is-open')}
          />
          <span>{t('minimalSidebar.sectionNeedsYou', 'Needs decision & errors')}</span>
        </span>
        <span className="orca-ms-sec-pills">
          {buckets.failedCount > 0 ? (
            <span className="orca-ms-sec-pill is-red">{buckets.failedCount}</span>
          ) : null}
          <span className="orca-ms-sec-pill is-yellow">{buckets.needsYouCount}</span>
        </span>
      </button>

      {folds.needs ? (
        buckets.attention.length > 0 ? (
          buckets.attention.map((row) => (
            <MinimalSidebarRowItem
              key={row.id}
              row={row}
              query={query}
              now={now}
              onSelect={onSelectRow}
              onHoverStart={onHoverStart}
              onHoverEnd={onHoverEnd}
            />
          ))
        ) : (
          <div className="orca-ms-empty">
            {t('minimalSidebar.emptyNeedsYou', 'Nothing waiting on you')}
          </div>
        )
      ) : null}

      <button
        type="button"
        className="orca-ms-sec-hd"
        aria-expanded={folds.done}
        onClick={() => onToggleSection('done')}
      >
        <span className="orca-ms-sec-hd-left">
          <ChevronRight
            aria-hidden="true"
            className={cn('orca-ms-chev', folds.done && 'is-open')}
          />
          <span>{t('minimalSidebar.sectionDoneUnread', 'Finished & unread')}</span>
        </span>
        <span className="orca-ms-sec-pill is-green">{buckets.doneUnread.length}</span>
      </button>

      {folds.done ? (
        buckets.doneUnread.length > 0 ? (
          buckets.doneUnread.map((row) => (
            <MinimalSidebarRowItem
              key={row.id}
              row={row}
              query={query}
              now={now}
              onSelect={onSelectRow}
              onHoverStart={onHoverStart}
              onHoverEnd={onHoverEnd}
            />
          ))
        ) : (
          <div className="orca-ms-empty">
            {t('minimalSidebar.emptyDoneUnread', 'All caught up')}
          </div>
        )
      ) : null}

      {buckets.working.length > 0 && !onlyAttention ? (
        <>
          <button
            type="button"
            className="orca-ms-running-bar"
            aria-expanded={workingOpen}
            onClick={() => onToggleSection('working')}
          >
            <span className="orca-ms-running-left">
              <span aria-hidden="true" className="orca-ms-dot is-working" />
              <span>
                <strong className="orca-ms-running-strong">
                  {t('minimalSidebar.runningCountPrefix', '{{amount}} running', {
                    amount: buckets.working.length
                  })}
                </strong>{' '}
                {t('minimalSidebar.runningCountSuffix', 'in background')}
              </span>
            </span>
            <span className="orca-ms-running-toggle">
              {workingOpen
                ? t('minimalSidebar.collapse', 'Collapse')
                : t('minimalSidebar.expand', 'Expand')}
            </span>
          </button>

          {workingOpen
            ? buckets.working.map((row) => (
                <MinimalSidebarRowItem
                  key={row.id}
                  row={row}
                  query={query}
                  now={now}
                  onSelect={onSelectRow}
                  onHoverStart={onHoverStart}
                  onHoverEnd={onHoverEnd}
                />
              ))
            : null}
        </>
      ) : null}

      {!onlyAttention ? (
        <>
          <button
            type="button"
            className="orca-ms-sec-hd"
            aria-expanded={folds.archive}
            onClick={() => onToggleSection('archive')}
          >
            <span className="orca-ms-sec-hd-left">
              <ChevronRight
                aria-hidden="true"
                className={cn('orca-ms-chev', folds.archive && 'is-open')}
              />
              <span>{t('minimalSidebar.sectionRecent', 'Recent chats')}</span>
            </span>
            <span className="orca-ms-sec-pill">{buckets.archive.length}</span>
          </button>

          {folds.archive ? (
            buckets.archive.length > 0 ? (
              buckets.archive.map((row) => (
                <MinimalSidebarRowItem
                  key={row.id}
                  row={row}
                  query={query}
                  now={now}
                  onSelect={onSelectRow}
                  onHoverStart={onHoverStart}
                  onHoverEnd={onHoverEnd}
                />
              ))
            ) : (
              <div className="orca-ms-empty">
                {t('minimalSidebar.emptyRecent', 'No recent conversations')}
              </div>
            )
          ) : null}
        </>
      ) : null}
    </>
  )
})
