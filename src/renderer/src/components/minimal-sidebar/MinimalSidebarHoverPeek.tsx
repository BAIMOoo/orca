import React, { useEffect, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import {
  minimalSidebarConversationStatusLabel,
  minimalSidebarStatusAccessibleLabel,
  statusDotClassName
} from './MinimalSidebarRow'
import { clampPeekTop } from './use-minimal-sidebar-peek'
import type {
  MinimalSidebarBotGroup,
  MinimalSidebarRow,
  MinimalSidebarRowActivitySource,
  MinimalSidebarStatus
} from './minimal-sidebar-types'

export type MinimalSidebarPeekState = {
  readonly row: MinimalSidebarRow
  readonly top: number
  readonly left: number
  readonly pinned?: boolean
}

const MAX_PEEK_ATTRIBUTED_ITEMS = 6

export const BOT_OVERVIEW_PEEK_ID_PREFIX = 'bot-group:'
export const WORKING_BACKGROUND_PEEK_ID_PREFIX = 'working-background:'

export type MinimalSidebarPeekDisplayKind =
  | 'bot_overview'
  | 'bot_background'
  | 'home_chat'
  | 'automation'
  | 'topic_chat'
  | 'closed_session'
  | 'session'

// Keeps preview display identity decoupled from navigation target.kind without mutating shared row types.
const peekDisplayKindByRow = new WeakMap<object, MinimalSidebarPeekDisplayKind>()

export function tagMinimalSidebarPeekRow(
  row: MinimalSidebarRow,
  displayKind: MinimalSidebarPeekDisplayKind
): MinimalSidebarRow {
  peekDisplayKindByRow.set(row, displayKind)
  return row
}

export function resolveMinimalSidebarPeekDisplayKind(
  row: Pick<MinimalSidebarRow, 'id' | 'kind' | 'isHomeChat' | 'origin'>
): MinimalSidebarPeekDisplayKind {
  const tagged = peekDisplayKindByRow.get(row)
  if (tagged) {
    return tagged
  }
  if (row.id.startsWith(BOT_OVERVIEW_PEEK_ID_PREFIX)) {
    return 'bot_overview'
  }
  if (row.id.startsWith(WORKING_BACKGROUND_PEEK_ID_PREFIX)) {
    return 'bot_background'
  }
  if (row.kind === 'bot_home' || row.isHomeChat || row.origin === 'home') {
    return 'home_chat'
  }
  if (row.kind === 'chat') {
    return row.origin === 'automation' ? 'automation' : 'topic_chat'
  }
  if (row.kind === 'closed_session') {
    return 'closed_session'
  }
  return 'session'
}

function kindCopy(displayKind: MinimalSidebarPeekDisplayKind, t: Translate): string {
  switch (displayKind) {
    case 'bot_overview':
      return t('minimalSidebar.kindBotOverview', 'Bot overview')
    case 'bot_background':
      return t('minimalSidebar.kindBotBackground', 'Bot background')
    case 'home_chat':
      return t('minimalSidebar.kindHomeChat', 'Home chat')
    case 'automation':
      return t('minimalSidebar.kindAutomation', 'Automation')
    case 'topic_chat':
      return t('minimalSidebar.kindTopicChat', 'Topic chat')
    case 'closed_session':
      return t('minimalSidebar.kindClosedSession', 'Closed session')
    case 'session':
      return t('minimalSidebar.kindSession', 'Session')
  }
}

export type MinimalSidebarActivitySource = MinimalSidebarRowActivitySource

export function formatMinimalSidebarActivitySourceLabel(
  source: MinimalSidebarRowActivitySource,
  t: Translate,
  rowStatus?: MinimalSidebarStatus
): string {
  switch (source.kind) {
    case 'home_workers': {
      const workerStatus =
        source.workerStatus ??
        (rowStatus === 'needs_you' || rowStatus === 'failed' ? rowStatus : 'working')
      if (workerStatus === 'needs_you') {
        return t(
          'minimalSidebar.activitySourceHomeWorkersNeedsYou',
          '{{count}} worker(s) awaiting your approval',
          { count: source.count }
        )
      }
      if (workerStatus === 'failed') {
        return t('minimalSidebar.activitySourceHomeWorkersFailed', '{{count}} worker(s) failed', {
          count: source.count
        })
      }
      return t(
        'minimalSidebar.activitySourceHomeWorkers',
        'Home chat replied, {{count}} worker(s) running',
        { count: source.count }
      )
    }
    case 'closed_topic_handover':
      return t('minimalSidebar.activitySourceClosedTopicHandover', 'Handed over from closed topic')
    case 'handed_over_agent':
      return t(
        'minimalSidebar.activitySourceHandedOverAgent',
        'Background agent in handed-over workspace'
      )
    case 'items_active':
      return t('minimalSidebar.activitySourceItemsActive', 'Active items')
    case 'paired_ask':
      return t('minimalSidebar.activitySourcePairedAsk', 'Awaiting paired server approval')
  }
}

function peekStatusCopy(
  row: MinimalSidebarRow,
  displayKind: MinimalSidebarPeekDisplayKind,
  t: Translate
): string {
  if (displayKind === 'bot_overview' || displayKind === 'bot_background') {
    return minimalSidebarStatusAccessibleLabel(row, t)
  }
  return minimalSidebarConversationStatusLabel(row, t)
}

function botOverviewStatusCount({ dotStatus, counts }: MinimalSidebarBotGroup): number {
  return dotStatus === 'needs_you'
    ? counts.needsYou
    : dotStatus === 'failed'
      ? counts.failed
      : dotStatus === 'working'
        ? counts.working
        : dotStatus === 'done_unread'
          ? counts.doneUnread
          : 0
}

function formatBotOverviewSource(title: string, detail: string): string {
  const cleanTitle = title.trim()
  const cleanDetail = detail.trim()
  if (cleanTitle && cleanDetail && cleanDetail !== cleanTitle) {
    return `${cleanTitle} · ${cleanDetail}`
  }
  return cleanTitle || cleanDetail
}

function pickBotOverviewSummary(group: MinimalSidebarBotGroup, t: Translate): string {
  const { bot, rows, unassignedItems = [], dotStatus } = group
  if (Boolean(bot.paused ?? bot.bot.paused) || dotStatus === 'idle') {
    const mostRecent = [...rows].sort((a, b) => b.lastActivityAt - a.lastActivityAt)[0]
    return mostRecent?.question || mostRecent?.summary || mostRecent?.title || ''
  }

  const preferQuestion = dotStatus === 'needs_you'
  const byRelevance = <T extends { readonly lastActivityAt: number; readonly question?: string }>(
    a: T,
    b: T
  ): number =>
    (preferQuestion ? Number(Boolean(b.question)) - Number(Boolean(a.question)) : 0) ||
    b.lastActivityAt - a.lastActivityAt
  const leadRow = rows.filter((row) => row.status === dotStatus).sort(byRelevance)[0]
  const leadItem = unassignedItems.filter((item) => item.status === dotStatus).sort(byRelevance)[0]
  const pickItem =
    Boolean(leadItem) &&
    (!leadRow ||
      (preferQuestion && Boolean(leadItem?.question) !== Boolean(leadRow.question)
        ? Boolean(leadItem?.question)
        : (leadItem?.lastActivityAt ?? 0) > leadRow.lastActivityAt))

  let sourceSummary = ''
  if (pickItem && leadItem) {
    sourceSummary = formatBotOverviewSource(
      `#${leadItem.number} ${leadItem.title}`,
      leadItem.question || leadItem.summary
    )
  } else if (leadRow) {
    sourceSummary = formatBotOverviewSource(leadRow.title, leadRow.question || leadRow.summary)
  } else if (dotStatus === 'needs_you') {
    sourceSummary = t('minimalSidebar.workingBackgroundNeedsYouTitle', 'Background task needs you')
  } else if (dotStatus === 'failed') {
    sourceSummary =
      (bot.fallbackFailedWorkers?.length ?? 0) > 0
        ? t('minimalSidebar.workingBackgroundFailedWorkerTitle', 'Background worker failed')
        : t('minimalSidebar.workingBackgroundFailedTitle', 'Background task failed')
  } else if (dotStatus === 'working') {
    sourceSummary = t('minimalSidebar.workingBackgroundWorkingTitle', 'Background activity running')
  } else {
    sourceSummary = t('minimalSidebar.kindBotBackground', 'Bot background')
  }

  const topCount = botOverviewStatusCount(group)
  const statusLabel = minimalSidebarStatusAccessibleLabel({ status: dotStatus }, t)
  const countPrefix =
    topCount > 0
      ? t('minimalSidebar.botOverviewCount', '{{count}} {{status}}', {
          count: topCount,
          status: statusLabel
        })
      : ''
  return [countPrefix, sourceSummary].filter(Boolean).join(' · ')
}

export function buildBotOverviewPeekRow(
  group: MinimalSidebarBotGroup,
  t: Translate
): MinimalSidebarRow {
  const { bot, rows, unassignedItems = [], dotStatus, lastActivityAt } = group
  const isPaused = Boolean(bot.paused ?? bot.bot.paused)
  const latest = pickBotOverviewSummary(group, t)
  const note = isPaused
    ? t('minimalSidebar.botPaused', 'Paused')
    : bot.offline
      ? t('minimalSidebar.botOffline', 'Offline')
      : ''
  const attributedItemCount =
    rows.reduce((sum, row) => sum + (row.attributedItems?.length ?? 0), 0) + unassignedItems.length
  const countsParts = [
    t('minimalSidebar.botChatCount', '{{amount}} chats', { amount: rows.length })
  ]
  if (attributedItemCount > 0) {
    countsParts.push(
      t('minimalSidebar.botItemCount', '{{amount}} items', { amount: attributedItemCount })
    )
  }
  return tagMinimalSidebarPeekRow(
    {
      id: `${BOT_OVERVIEW_PEEK_ID_PREFIX}${bot.botKey}`,
      kind: 'bot_home',
      isHomeChat: false,
      contextLabel: countsParts.join(' · '),
      botKey: bot.botKey,
      botId: bot.bot.id,
      botName: bot.name,
      ...(unassignedItems.length > 0 ? { attributedItems: unassignedItems } : {}),
      hostId: bot.hostId,
      hostLabel: bot.hostLabel,
      title: bot.name,
      summary: [note, latest].filter(Boolean).join(' · '),
      status: dotStatus,
      unread: group.counts.urgent > 0,
      lastActivityAt,
      repoName: '',
      branch: '',
      path: bot.homePath ?? rows[0]?.path ?? '',
      selected: bot.active,
      target: { kind: 'bot_home', bot: bot.bot }
    },
    'bot_overview'
  )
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
    ;(firstItem ?? cardRef.current).focus()
  }, [pinnedRowId])

  if (!peek || typeof document === 'undefined') {
    return null
  }
  const { row, top, left, pinned } = peek
  const displayKind = resolveMinimalSidebarPeekDisplayKind(row)
  const ownerLabel =
    row.botName ?? row.projectName ?? t('minimalSidebar.standaloneOwner', 'Project session')
  const detailText = row.question || row.summary
  const activitySourceLabel =
    row.activitySource && displayKind !== 'bot_overview' && displayKind !== 'bot_background'
      ? formatMinimalSidebarActivitySourceLabel(row.activitySource, t, row.status)
      : ''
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
      data-peek-kind={displayKind}
      style={{ top, left }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onFocus={onFocusIn}
      onBlur={onFocusOut}
    >
      <div className="orca-ms-peek-top">
        <span>
          {ownerLabel} · {kindCopy(displayKind, t)}
        </span>
        <span>{peekStatusCopy(row, displayKind, t)}</span>
      </div>
      <div className="orca-ms-peek-title">{row.title}</div>
      {activitySourceLabel ? (
        <div className="orca-ms-peek-source">
          <span aria-hidden="true" className={cn('orca-ms-dot', statusDotClassName(row.status))} />
          <span>{activitySourceLabel}</span>
        </div>
      ) : null}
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
                {minimalSidebarStatusAccessibleLabel(entry, t)}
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
