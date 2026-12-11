import React, { useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { clampPeekTop } from './use-minimal-sidebar-peek'
import type { MinimalSidebarRow } from './minimal-sidebar-types'

export type MinimalSidebarPeekState = {
  readonly row: MinimalSidebarRow
  readonly top: number
  readonly left: number
}

function statusCopy(row: MinimalSidebarRow, t: Translate): string {
  if (row.settledState === 'viewed') {
    return t('minimalSidebar.statusDoneViewed', 'Viewed · to settle')
  }
  if (row.kind === 'item') {
    if (row.itemStatus === 'planned') {
      return t('minimalSidebar.statusPlanned', 'Planned')
    }
    if (row.itemStatus === 'waiting') {
      return t('minimalSidebar.statusWaiting', 'Waiting')
    }
  }
  switch (row.status) {
    case 'failed':
      return t('minimalSidebar.statusFailed', 'Error')
    case 'needs_you':
      return t('minimalSidebar.statusNeedsYou', 'Needs decision')
    case 'done_unread':
      return t('minimalSidebar.statusDoneUnread', 'Finished & unread')
    case 'working':
      return t('minimalSidebar.statusWorking', 'Working')
    case 'idle':
      return t('minimalSidebar.statusIdle', 'Recent')
  }
}

function kindCopy(row: MinimalSidebarRow, t: Translate): string {
  if (row.kind === 'item') {
    return row.itemNumber !== undefined
      ? t('minimalSidebar.kindItemNumbered', 'Item #{{number}}', { number: row.itemNumber })
      : t('minimalSidebar.kindItem', 'Item')
  }
  if (row.kind === 'bot_home' || row.origin === 'home') {
    return t('minimalSidebar.kindHomeChat', 'Home chat')
  }
  if (row.kind === 'chat') {
    if (row.origin === 'automation') {
      return t('minimalSidebar.kindAutomation', 'Automation')
    }
    return t('minimalSidebar.kindTopicChat', 'Topic chat')
  }
  if (row.workspaceKind === 'main') {
    return t('minimalSidebar.kindMainWorkspace', 'Main workspace')
  }
  if (row.workspaceKind === 'folder') {
    return t('minimalSidebar.kindFolderWorkspace', 'Folder')
  }
  if (row.workspaceKind === 'workspace') {
    return t('minimalSidebar.kindWorkspace', 'Workspace')
  }
  return t('minimalSidebar.kindWorktree', 'Temp workspace')
}

export function MinimalSidebarHoverPeek({
  peek,
  onMouseEnter,
  onMouseLeave
}: {
  peek: MinimalSidebarPeekState | null
  onMouseEnter?: () => void
  onMouseLeave?: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const cardRef = useRef<HTMLDivElement | null>(null)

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

  if (!peek || typeof document === 'undefined') {
    return null
  }
  const { row, top, left } = peek
  const ownerLabel = row.botName ?? t('minimalSidebar.standaloneOwner', 'Standalone workspace')
  const detailText = row.question || row.summary

  return createPortal(
    <div
      ref={cardRef}
      role="tooltip"
      className="orca-ms-peek"
      style={{ top, left }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <div className="orca-ms-peek-top">
        <span>
          {ownerLabel} · {kindCopy(row, t)}
        </span>
        <span>{statusCopy(row, t)}</span>
      </div>
      <div className="orca-ms-peek-title">{row.title}</div>
      {detailText ? <div className="orca-ms-peek-summary">{detailText}</div> : null}
      <div className="orca-ms-peek-kv">
        <span>{t('minimalSidebar.peekDevice', 'Device: {{name}}', { name: row.hostLabel })}</span>
        {row.contextLabel ? (
          <span>
            · {t('minimalSidebar.peekChat', 'Chat: {{name}}', { name: row.contextLabel })}
          </span>
        ) : null}
        {row.repoName ? (
          <span>· {t('minimalSidebar.peekRepo', 'Repo: {{name}}', { name: row.repoName })}</span>
        ) : null}
        {row.branch ? (
          <span>· {t('minimalSidebar.peekBranch', 'Branch: {{name}}', { name: row.branch })}</span>
        ) : null}
      </div>
    </div>,
    document.body
  )
}
