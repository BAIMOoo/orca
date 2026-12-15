import React from 'react'
import { Pin } from 'lucide-react'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { formatCompactRelativeTime } from './minimal-sidebar-model'
import { isMinimalSidebarHomeChat } from './minimal-sidebar-row-classification'
import type {
  MinimalSidebarBotGroup,
  MinimalSidebarDeviceScope,
  MinimalSidebarRow
} from './minimal-sidebar-types'
import type {
  MinimalSidebarWorkingBackground,
  MinimalSidebarWorkingEntry,
  MinimalSidebarWorkingStatus,
  MinimalSidebarWorkingView
} from './minimal-sidebar-working-view'
import {
  MinimalSidebarBotChatContextMenu,
  MinimalSidebarBotContextMenu,
  type MinimalSidebarBotChatMenuHandlers,
  type MinimalSidebarBotMenuHandlers
} from './MinimalSidebarBotMenus'
import {
  MinimalSidebarSessionContextMenu,
  type MinimalSidebarSessionMenuHandlers
} from './MinimalSidebarContextMenus'
import { tagMinimalSidebarPeekRow } from './MinimalSidebarHoverPeek'
import { MinimalSidebarPixelAvatar } from './MinimalSidebarPixelAvatar'
import {
  HighlightedText,
  minimalSidebarConversationStatusLabel,
  minimalSidebarStatusAccessibleLabel,
  statusDotClassName
} from './MinimalSidebarRow'

function workingSectionMeta(
  status: MinimalSidebarWorkingStatus,
  t: Translate
): { readonly label: string; readonly toneClass: string } {
  if (status === 'needs_you') {
    return {
      label: t('minimalSidebar.workingSectionNeedsYou', 'Needs you'),
      toneClass: 'is-yellow'
    }
  }
  if (status === 'failed') {
    return {
      label: t('minimalSidebar.workingSectionFailed', 'Failed'),
      toneClass: 'is-red'
    }
  }
  return {
    label: t('minimalSidebar.workingSectionWorking', 'Working'),
    toneClass: 'is-blue'
  }
}

function conversationProvenance(row: MinimalSidebarRow, t: Translate): string {
  if (row.target.kind === 'chat' || row.target.kind === 'bot_home') {
    const botName = row.botName || row.target.bot.name
    const kindLabel = isMinimalSidebarHomeChat(row)
      ? t('minimalSidebar.kindHomeChat', 'Home chat')
      : row.origin === 'automation'
        ? t('minimalSidebar.kindAutomation', 'Automation')
        : t('minimalSidebar.kindTopicChat', 'Topic chat')
    return `${botName} · ${kindLabel}`
  }
  const project =
    row.projectName || row.repoName || t('minimalSidebar.standaloneOwner', 'Project session')
  const branch = row.branchBadge || row.branch
  return branch ? `${project} · ${branch}` : project
}

function backgroundCopy(
  entry: MinimalSidebarWorkingBackground,
  t: Translate
): { readonly title: string; readonly detail: string; readonly sourceLabel: string } {
  const { bot, source, status } = entry
  if (source.kind === 'unassigned_item') {
    const { item } = source
    return {
      title: `#${item.number} ${item.title}`,
      detail: item.question || item.summary,
      sourceLabel: `${bot.name} · ${t('minimalSidebar.workingBackgroundItemSource', 'Background item')}`
    }
  }
  if (source.kind === 'failed_worker') {
    return {
      title: t('minimalSidebar.workingBackgroundFailedWorkerTitle', 'Background worker failed'),
      detail: '',
      sourceLabel: `${bot.name} · ${t('minimalSidebar.workingBackgroundWorkerSource', 'Background worker')}`
    }
  }
  const title =
    status === 'needs_you'
      ? t('minimalSidebar.workingBackgroundNeedsYouTitle', 'Background task needs you')
      : status === 'failed'
        ? t('minimalSidebar.workingBackgroundFailedTitle', 'Background task failed')
        : t('minimalSidebar.workingBackgroundWorkingTitle', 'Background activity running')
  return {
    title,
    detail: '',
    sourceLabel: `${bot.name} · ${t('minimalSidebar.workingBackgroundStatusSource', 'Bot background')}`
  }
}

function buildBackgroundPeekRow(
  entry: MinimalSidebarWorkingBackground,
  title: string,
  detail: string,
  sourceLabel: string
): MinimalSidebarRow {
  const { bot, source } = entry
  const item = source.kind === 'unassigned_item' ? source.item : undefined
  return tagMinimalSidebarPeekRow(
    {
      id: entry.id,
      kind: 'bot_home',
      isHomeChat: false,
      contextLabel: sourceLabel,
      botKey: bot.botKey,
      botId: bot.bot.id,
      botName: bot.name,
      ...(item ? { attributedItems: [item] } : {}),
      hostId: bot.hostId,
      hostLabel: bot.hostLabel,
      title,
      summary: detail || sourceLabel,
      ...(item?.question ? { question: item.question } : {}),
      status: entry.status,
      unread: entry.status !== 'working',
      lastActivityAt: entry.lastActivityAt,
      repoName: '',
      branch: '',
      path: bot.homePath ?? '',
      selected: false,
      target: { kind: 'bot_home', bot: bot.bot }
    },
    'bot_background'
  )
}

type WorkingEntryRowProps = {
  entry: MinimalSidebarWorkingEntry
  query: string
  now: number
  showMachineBadge: boolean
  botGroupsByKey: ReadonlyMap<string, MinimalSidebarBotGroup>
  onSelectRow: (row: MinimalSidebarRow) => void
  onSelectBackground: (entry: MinimalSidebarWorkingBackground) => void
  onHoverStart: (row: MinimalSidebarRow, element: HTMLElement) => void
  onHoverEnd: () => void
  sessionMenuHandlers: MinimalSidebarSessionMenuHandlers
  botChatMenuHandlers: MinimalSidebarBotChatMenuHandlers
  botMenuHandlers?: MinimalSidebarBotMenuHandlers
}

function WorkingEntryRow({
  entry,
  query,
  now,
  showMachineBadge,
  botGroupsByKey,
  onSelectRow,
  onSelectBackground,
  onHoverStart,
  onHoverEnd,
  sessionMenuHandlers,
  botChatMenuHandlers,
  botMenuHandlers
}: WorkingEntryRowProps): React.JSX.Element {
  const t = useTranslate()
  const timeLabel = formatCompactRelativeTime(entry.lastActivityAt, now)
  const convRow = entry.kind === 'conversation' ? entry.row : null
  const bgEntry = entry.kind === 'background' ? entry : null
  const bgMeta = bgEntry ? backgroundCopy(bgEntry, t) : null

  const title = convRow ? convRow.title : bgMeta!.title
  const rawDetail = convRow ? (convRow.question || convRow.summary).trim() : bgMeta!.detail
  const detail = rawDetail && rawDetail !== title.trim() ? rawDetail : ''
  const sourceLabel = convRow ? conversationProvenance(convRow, t) : bgMeta!.sourceLabel
  const hostLabel = convRow ? convRow.hostLabel : bgEntry!.bot.hostLabel
  const statusLabel = convRow
    ? minimalSidebarConversationStatusLabel(convRow, t)
    : minimalSidebarStatusAccessibleLabel({ status: entry.status }, t)
  const isBotRow = Boolean(
    convRow && (convRow.target.kind === 'chat' || convRow.target.kind === 'bot_home')
  )
  const botEntity =
    convRow && (convRow.target.kind === 'chat' || convRow.target.kind === 'bot_home')
      ? convRow.target.bot
      : bgEntry
        ? bgEntry.bot.bot
        : undefined
  const avatarBotId = convRow ? (isBotRow ? convRow.botId : null) : bgEntry!.bot.bot.id
  const avatarHostId = botEntity?.hostId ?? (convRow ? convRow.hostId : bgEntry!.bot.hostId)
  const triggerHover = (element: HTMLElement): void => {
    const peekRow = convRow ?? buildBackgroundPeekRow(bgEntry!, title, detail, sourceLabel)
    onHoverStart(peekRow, element)
  }

  const button = (
    <button
      type="button"
      className={cn(
        'orca-ms-working-row',
        convRow?.selected && 'is-selected',
        Boolean(bgEntry) && 'is-background'
      )}
      aria-current={convRow?.selected ? 'page' : undefined}
      data-working-entry-kind={entry.kind}
      data-working-bg-source={bgEntry ? bgEntry.source.kind : undefined}
      onClick={() => (convRow ? onSelectRow(convRow) : onSelectBackground(bgEntry!))}
      onMouseEnter={(event) => triggerHover(event.currentTarget)}
      onMouseLeave={onHoverEnd}
      onFocus={(event) => triggerHover(event.currentTarget)}
      onBlur={onHoverEnd}
    >
      <span className="orca-ms-working-row-top">
        <span aria-hidden="true" className={cn('orca-ms-dot', statusDotClassName(entry.status))} />
        <span className="sr-only">{statusLabel}: </span>
        {avatarBotId ? (
          <span className="orca-ms-fused-avatar">
            <MinimalSidebarPixelAvatar
              botId={avatarBotId}
              bot={botEntity}
              hostId={avatarHostId}
              size={16}
            />
          </span>
        ) : null}
        {convRow?.isPinned ? (
          <Pin aria-hidden="true" className="orca-ms-pin-icon size-2.5" />
        ) : null}
        <span className="orca-ms-working-title">
          <HighlightedText text={title} query={query} />
        </span>
        {timeLabel ? <span className="orca-ms-row-time">{timeLabel}</span> : null}
      </span>

      {detail ? (
        <span className="orca-ms-working-detail">
          <HighlightedText text={detail} query={query} />
        </span>
      ) : null}

      <span className="orca-ms-working-meta">
        <span className="orca-ms-working-source" title={sourceLabel}>
          <HighlightedText text={sourceLabel} query={query} />
        </span>
        {showMachineBadge ? (
          <span className="orca-ms-working-device" title={hostLabel}>
            {hostLabel}
          </span>
        ) : null}
      </span>
    </button>
  )

  if (convRow) {
    return isBotRow ? (
      <MinimalSidebarBotChatContextMenu row={convRow} handlers={botChatMenuHandlers}>
        {button}
      </MinimalSidebarBotChatContextMenu>
    ) : (
      <MinimalSidebarSessionContextMenu row={convRow} handlers={sessionMenuHandlers}>
        {button}
      </MinimalSidebarSessionContextMenu>
    )
  }
  const group = botGroupsByKey.get(bgEntry!.bot.botKey)
  return group && botMenuHandlers ? (
    <MinimalSidebarBotContextMenu group={group} handlers={botMenuHandlers}>
      {button}
    </MinimalSidebarBotContextMenu>
  ) : (
    button
  )
}

export const MinimalSidebarWorkingViewList = React.memo(function MinimalSidebarWorkingViewList({
  workingView,
  query,
  now,
  showMachineBadge,
  activeDevice,
  botGroups,
  onSelectRow,
  onSelectBackground,
  onClearQuery,
  onResetDevice,
  onHoverStart,
  onHoverEnd,
  onScroll,
  onMouseLeave,
  footerSlot,
  sessionMenuHandlers,
  botChatMenuHandlers,
  botMenuHandlers
}: {
  workingView: MinimalSidebarWorkingView
  query: string
  now: number
  showMachineBadge: boolean
  activeDevice: MinimalSidebarDeviceScope
  botGroups?: readonly MinimalSidebarBotGroup[]
  onSelectRow: (row: MinimalSidebarRow) => void
  onSelectBackground: (entry: MinimalSidebarWorkingBackground) => void
  onClearQuery: () => void
  onResetDevice?: () => void
  onHoverStart: (row: MinimalSidebarRow, element: HTMLElement) => void
  onHoverEnd: () => void
  onScroll: () => void
  onMouseLeave: () => void
  footerSlot?: React.ReactNode
  sessionMenuHandlers: MinimalSidebarSessionMenuHandlers
  botChatMenuHandlers: MinimalSidebarBotChatMenuHandlers
  botMenuHandlers?: MinimalSidebarBotMenuHandlers
}): React.JSX.Element {
  const t = useTranslate()
  const hasQuery = query.trim().length > 0
  const botGroupsByKey = new Map(botGroups?.map((group) => [group.bot.botKey, group]) ?? [])

  return (
    <div
      className="orca-ms-scroll orca-ms-working-scroll scrollbar-sleek"
      data-working-view=""
      onMouseLeave={onMouseLeave}
      onScroll={onScroll}
    >
      {hasQuery ? (
        <div className="orca-ms-working-search-meta" data-working-search-summary="">
          <span>
            {t('minimalSidebar.workingSearchSummary', 'Matched {{matched}} / {{total}}', {
              matched: workingView.matchedCount,
              total: workingView.totalCount
            })}
          </span>
          <button type="button" className="orca-ms-working-inline-btn" onClick={onClearQuery}>
            {t('minimalSidebar.clearSearch', 'Clear search')}
          </button>
        </div>
      ) : null}

      {workingView.sections.length === 0 ? (
        <div className="orca-ms-empty orca-ms-working-empty">
          {hasQuery && workingView.totalCount > 0 ? (
            <>
              <div>{t('minimalSidebar.emptyWorkingSearch', 'No matching active tasks')}</div>
              <button type="button" className="orca-ms-working-inline-btn" onClick={onClearQuery}>
                {t('minimalSidebar.clearSearch', 'Clear search')}
              </button>
            </>
          ) : (
            <>
              <div>
                {t('minimalSidebar.emptyWorking', 'No active tasks needing attention or running')}
              </div>
              {activeDevice !== 'all' && onResetDevice ? (
                <button
                  type="button"
                  className="orca-ms-working-inline-btn"
                  onClick={onResetDevice}
                >
                  {t('minimalSidebar.showAllDevices', 'Show all devices')}
                </button>
              ) : null}
            </>
          )}
        </div>
      ) : (
        workingView.sections.map((section) => {
          const { label, toneClass } = workingSectionMeta(section.status, t)
          return (
            <section
              key={section.status}
              className="orca-ms-working-section"
              data-working-section={section.status}
              aria-label={label}
            >
              <div className="orca-ms-working-sec-hd">
                <span className="orca-ms-sec-hd-left">
                  <span aria-hidden="true" className={cn('orca-ms-working-sec-dot', toneClass)} />
                  <span className="truncate">{label}</span>
                </span>
                <span className={cn('orca-ms-sec-pill', toneClass)}>{section.entries.length}</span>
              </div>

              {section.entries.map((entry) => (
                <WorkingEntryRow
                  key={entry.id}
                  entry={entry}
                  query={query}
                  now={now}
                  showMachineBadge={showMachineBadge}
                  botGroupsByKey={botGroupsByKey}
                  onSelectRow={onSelectRow}
                  onSelectBackground={onSelectBackground}
                  onHoverStart={onHoverStart}
                  onHoverEnd={onHoverEnd}
                  sessionMenuHandlers={sessionMenuHandlers}
                  botChatMenuHandlers={botChatMenuHandlers}
                  botMenuHandlers={botMenuHandlers}
                />
              ))}
            </section>
          )
        })
      )}

      {footerSlot}
    </div>
  )
})
