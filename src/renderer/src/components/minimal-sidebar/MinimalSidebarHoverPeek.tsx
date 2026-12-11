import React, { useEffect, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import { statusDotClassName } from './MinimalSidebarRow'
import { clampPeekTop } from './use-minimal-sidebar-peek'
import type { MinimalSidebarRow, MinimalSidebarStatus } from './minimal-sidebar-types'

export type MinimalSidebarPeekState = {
  readonly row: MinimalSidebarRow
  readonly top: number
  readonly left: number
  readonly pinned?: boolean
}

const MAX_PEEK_ATTRIBUTED_ITEMS = 6

function statusCopyFromValue(status: MinimalSidebarStatus, t: Translate): string {
  switch (status) {
    case 'needs_you':
      return t('minimalSidebar.statusNeedsYou', 'Needs you')
    case 'failed':
      return t('minimalSidebar.statusFailed', 'Error')
    case 'working':
      return t('minimalSidebar.statusWorking', 'Working')
    case 'done_unread':
      return t('minimalSidebar.statusDoneUnread', 'Ready to settle')
    case 'idle':
      return t('minimalSidebar.statusIdle', 'Idle')
  }
}

function statusCopy(row: MinimalSidebarRow, t: Translate): string {
  if (row.settledState === 'viewed') {
    return t('minimalSidebar.statusDoneViewed', 'Viewed · to settle')
  }
  return statusCopyFromValue(row.status, t)
}

function kindCopy(row: MinimalSidebarRow, t: Translate): string {
  if (row.kind === 'bot_home' || row.isHomeChat || row.origin === 'home') {
    return t('minimalSidebar.kindHomeChat', 'Home chat')
  }
  if (row.kind === 'chat') {
    if (row.origin === 'automation') {
      return t('minimalSidebar.kindAutomation', 'Automation')
    }
    return t('minimalSidebar.kindTopicChat', 'Topic chat')
  }
  if (row.kind === 'closed_session') {
    return t('minimalSidebar.kindClosedSession', 'Closed session')
  }
  return t('minimalSidebar.kindSession', 'Session')
}

export function MinimalSidebarHoverPeek({
  peek,
  onOpenAttributedItem,
  onMouseEnter,
  onMouseLeave,
  onFocusIn,
  onFocusOut
}: {
  peek: MinimalSidebarPeekState | null
  onOpenAttributedItem?: (bot: Bot, uid: string) => void
  onMouseEnter?: () => void
  onMouseLeave?: () => void
  onFocusIn?: () => void
  onFocusOut?: (event: React.FocusEvent<HTMLDivElement>) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const cardRef = useRef<HTMLDivElement | null>(null)
  const pinnedRowId = peek?.pinned ? peek.row.id : null

  useLayoutEffect(() => {
    const card = cardRef.current
    if (!peek || !card) {
      return
    }
    const measuredHeight = card.getBoundingClientRect().height || card.offsetHeight
    if (measuredHeight > 0) {
      card.style.top = `${clampPeekTop(peek.top, measuredHeight, window.innerHeight)}px`
    }
  }, [peek])

  // Move keyboard focus into the pinned linked-items popover so keyboard users can navigate items via Tab/Enter/Escape (B25).
  useEffect(() => {
    if (!pinnedRowId || !cardRef.current) {
      return
    }
    const firstItem = cardRef.current.querySelector<HTMLButtonElement>(
      '.orca-ms-peek-item:not(:disabled)'
    )
    if (firstItem) {
      firstItem.focus()
    } else {
      cardRef.current.focus()
    }
  }, [pinnedRowId])

  if (!peek || typeof document === 'undefined') {
    return null
  }
  const { row, top, left, pinned } = peek
  const ownerLabel =
    row.botName ?? row.projectName ?? t('minimalSidebar.standaloneOwner', 'Project session')
  const detailText = row.question || row.summary
  const attributedItems = row.attributedItems ?? []
  const targetBot =
    row.target.kind === 'chat' || row.target.kind === 'bot_home' ? row.target.bot : null
  const shownItems = attributedItems.slice(0, MAX_PEEK_ATTRIBUTED_ITEMS)
  const hiddenItemCount = Math.max(0, attributedItems.length - shownItems.length)
  const branchText = row.branchBadge || row.branch

  return createPortal(
    <div
      ref={cardRef}
      role={pinned ? 'dialog' : 'tooltip'}
      aria-label={pinned ? row.title : undefined}
      tabIndex={pinned ? -1 : undefined}
      className="orca-ms-peek"
      style={{ top, left }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onFocus={onFocusIn}
      onBlur={onFocusOut}
    >
      <div className="orca-ms-peek-top">
        <span>
          {ownerLabel} · {kindCopy(row, t)}
        </span>
        <span>{statusCopy(row, t)}</span>
      </div>
      <div className="orca-ms-peek-title">{row.title}</div>
      {detailText ? <div className="orca-ms-peek-summary">{detailText}</div> : null}

      {shownItems.length > 0 ? (
        <div className="orca-ms-peek-items">
          <div className="orca-ms-peek-items-hd">
            {t('minimalSidebar.attributedItemsCount', '{{count}} linked items', {
              count: attributedItems.length
            })}
          </div>
          {shownItems.map((entry) => (
            <button
              key={entry.uid}
              type="button"
              className="orca-ms-peek-item"
              disabled={!targetBot || !onOpenAttributedItem}
              onClick={() => {
                if (targetBot && onOpenAttributedItem) {
                  onOpenAttributedItem(targetBot, entry.uid)
                }
              }}
            >
              <span
                aria-hidden="true"
                className={cn('orca-ms-dot', statusDotClassName(entry.status))}
              />
              <span className="orca-ms-peek-item-num">#{entry.number}</span>
              <span className="orca-ms-peek-item-title">{entry.title}</span>
              <span className="orca-ms-peek-item-status">
                {statusCopyFromValue(entry.status, t)}
              </span>
            </button>
          ))}
          {hiddenItemCount > 0 ? (
            <div className="orca-ms-peek-items-more">
              {t('minimalSidebar.attributedItemsMore', '+{{count}} more items', {
                count: hiddenItemCount
              })}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="orca-ms-peek-kv">
        <span>{t('minimalSidebar.peekDevice', 'Device: {{name}}', { name: row.hostLabel })}</span>
        {row.projectName && row.projectName !== ownerLabel ? (
          <span>
            · {t('minimalSidebar.peekProject', 'Project: {{name}}', { name: row.projectName })}
          </span>
        ) : null}
        {row.contextLabel ? (
          <span>
            · {t('minimalSidebar.peekChat', 'Chat: {{name}}', { name: row.contextLabel })}
          </span>
        ) : null}
        {branchText ? (
          <span>· {t('minimalSidebar.peekBranch', 'Branch: {{name}}', { name: branchText })}</span>
        ) : null}
      </div>
    </div>,
    document.body
  )
}
