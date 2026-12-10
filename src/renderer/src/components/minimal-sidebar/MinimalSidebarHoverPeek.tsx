import React from 'react'
import { createPortal } from 'react-dom'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { MinimalSidebarRow, MinimalSidebarStatus } from './minimal-sidebar-types'

export type MinimalSidebarPeekState = {
  readonly row: MinimalSidebarRow
  readonly top: number
  readonly left: number
}

function statusCopy(status: MinimalSidebarStatus, t: Translate): string {
  switch (status) {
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
  peek
}: {
  peek: MinimalSidebarPeekState | null
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!peek || typeof document === 'undefined') {
    return null
  }
  const { row, top, left } = peek
  const ownerLabel = row.botName ?? t('minimalSidebar.standaloneOwner', 'Standalone workspace')
  const detailText = row.question || row.summary

  return createPortal(
    <div role="tooltip" className="orca-ms-peek" style={{ top, left }}>
      <div className="orca-ms-peek-top">
        <span>
          {ownerLabel} · {kindCopy(row, t)}
        </span>
        <span>{statusCopy(row.status, t)}</span>
      </div>
      <div className="orca-ms-peek-title">{row.title}</div>
      {detailText ? <div className="orca-ms-peek-summary">{detailText}</div> : null}
      <div className="orca-ms-peek-kv">
        <span>{t('minimalSidebar.peekDevice', 'Device: {{name}}', { name: row.hostLabel })}</span>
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
