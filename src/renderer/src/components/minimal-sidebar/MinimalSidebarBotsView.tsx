import React from 'react'
import { ChevronRight } from 'lucide-react'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { formatCompactRelativeTime } from './minimal-sidebar-model'
import {
  MinimalSidebarBotContextMenu,
  type MinimalSidebarBotChatMenuHandlers,
  type MinimalSidebarBotMenuHandlers
} from './MinimalSidebarBotMenus'
import {
  MinimalSidebarConversation,
  MinimalSidebarConversationList,
  MinimalSidebarFallbackGroup,
  type MinimalSidebarConversationProps
} from './MinimalSidebarConversations'
import {
  MinimalSidebarActiveSplitDropZone,
  MinimalSidebarDragItem,
  MinimalSidebarSortGroup
} from './MinimalSidebarDrag'
import { MinimalSidebarPixelAvatar } from './MinimalSidebarPixelAvatar'
import {
  HighlightedText,
  minimalSidebarStatusAccessibleLabel,
  statusDotClassName
} from './MinimalSidebarRow'
import type {
  MinimalSidebarBotGroup,
  MinimalSidebarRow,
  MinimalSidebarStatus,
  MinimalUrgentTone
} from './minimal-sidebar-types'

function quietCountToneClass(tone: MinimalUrgentTone | null): string {
  return tone ? `is-${tone}` : ''
}

function botStatusTag(
  status: MinimalSidebarStatus,
  isPaused: boolean,
  t: Translate
): { readonly label: string; readonly toneClass: string } | null {
  if (isPaused) {
    return { label: t('minimalSidebar.botPaused', 'Paused'), toneClass: 'is-muted' }
  }
  if (status === 'needs_you') {
    return { label: t('minimalSidebar.botStatusNeedsYou', 'Needs you'), toneClass: 'is-yellow' }
  }
  if (status === 'failed') {
    return { label: t('minimalSidebar.botStatusFailed', 'Error'), toneClass: 'is-red' }
  }
  if (status === 'working') {
    return { label: t('minimalSidebar.botStatusWorking', 'Working'), toneClass: 'is-blue' }
  }
  if (status === 'done_unread') {
    return { label: t('minimalSidebar.botStatusDone', 'Done'), toneClass: 'is-green' }
  }
  return null
}

function buildBotPeekRow(group: MinimalSidebarBotGroup, t: Translate): MinimalSidebarRow {
  const { bot, rows, unassignedItems = [], dotStatus, lastActivityAt } = group
  const lead = rows[0]
  const isPaused = Boolean(bot.paused ?? bot.bot.paused)
  const unassignedQuestion = unassignedItems.find((item) => item.status === 'needs_you')?.question
  const latest = unassignedQuestion || lead?.question || lead?.summary || lead?.title || ''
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
  return {
    id: `bot-group:${bot.botKey}`,
    kind: 'bot_home',
    isHomeChat: true,
    origin: 'home',
    contextLabel: countsParts.join(' · '),
    botKey: bot.botKey,
    botId: bot.bot.id,
    botName: bot.name,
    ...(unassignedItems.length > 0 ? { attributedItems: unassignedItems } : {}),
    hostId: bot.hostId,
    hostLabel: bot.hostLabel,
    title: bot.name,
    summary: [note, latest].filter(Boolean).join(' · '),
    ...(unassignedQuestion ? { question: unassignedQuestion } : {}),
    status: dotStatus,
    unread: group.counts.urgent > 0,
    lastActivityAt,
    repoName: '',
    branch: '',
    path: bot.homePath ?? lead?.path ?? '',
    selected: bot.active,
    target: { kind: 'bot_home', bot: bot.bot }
  }
}

type MinimalSidebarBotGroupListProps = {
  groups: readonly MinimalSidebarBotGroup[]
  variant?: 'active' | 'inactive'
  expandedBotKeys: ReadonlySet<string>
  query: string
  now: number
  onToggleBot: (botKey: string, currentlyOpen: boolean) => void
  onSelectBot: (group: MinimalSidebarBotGroup, currentlyOpen: boolean) => void
  onSelectRow: (row: MinimalSidebarRow) => void
  onSettleRow?: (row: MinimalSidebarRow) => void
  onHoverStart: (row: MinimalSidebarRow, element: HTMLElement) => void
  onHoverEnd: () => void
  pinnedPeekRowId?: string | null
  onInspectAttributedItems?: (
    row: MinimalSidebarRow,
    rowElement: HTMLElement,
    triggerElement: HTMLElement
  ) => void
  botMenuHandlers: MinimalSidebarBotMenuHandlers
  botChatMenuHandlers: MinimalSidebarBotChatMenuHandlers
}

export const MinimalSidebarBotGroupList = React.memo(function MinimalSidebarBotGroupList({
  groups,
  variant = 'active',
  expandedBotKeys,
  query,
  now,
  onToggleBot,
  onSelectBot,
  onSelectRow,
  onSettleRow,
  onHoverStart,
  onHoverEnd,
  pinnedPeekRowId,
  onInspectAttributedItems,
  botMenuHandlers,
  botChatMenuHandlers
}: MinimalSidebarBotGroupListProps): React.JSX.Element {
  const t = useTranslate()
  const isInactiveList = variant === 'inactive'
  const rowProps = {
    query,
    now,
    onSelect: onSelectRow,
    onSettle: onSettleRow,
    onHoverStart,
    onHoverEnd,
    pinnedPeekRowId,
    onInspectAttributedItems,
    botChatMenuHandlers
  }

  const groupItems = groups.map((group) => {
    const { bot, homeRow, topicRows, counts, dotStatus, countTone, lastActivityAt } = group
    const isOpen = expandedBotKeys.has(bot.botKey)
    const isPaused = Boolean(bot.paused ?? bot.bot.paused)
    const timeLabel = formatCompactRelativeTime(lastActivityAt, now)
    const statusTag = isInactiveList ? null : botStatusTag(dotStatus, isPaused, t)
    const inactiveMeta = isPaused
      ? t('minimalSidebar.botPaused', 'Paused')
      : bot.offline
        ? t('minimalSidebar.botOffline', 'Offline')
        : timeLabel
    const foldLabel = isOpen
      ? t('minimalSidebar.collapseBot', 'Collapse {{name}}', { name: bot.name })
      : t('minimalSidebar.expandBot', 'Expand {{name}}', { name: bot.name })
    const triggerHover = (element: HTMLElement): void => {
      onHoverStart(buildBotPeekRow(group, t), element)
    }
    const hasConversations = Boolean(homeRow) || topicRows.length > 0

    const renderGroup = (handle?: React.ReactNode): React.JSX.Element => (
      <>
        <MinimalSidebarBotContextMenu group={group} handlers={botMenuHandlers}>
          <div
            className={cn(
              'orca-ms-row is-group',
              isInactiveList && 'is-inactive-bot',
              counts.urgent > 0 && 'is-urgent',
              bot.active && 'is-selected',
              (isPaused || isInactiveList) && 'is-muted'
            )}
            onMouseEnter={(event) => triggerHover(event.currentTarget)}
            onMouseLeave={onHoverEnd}
          >
            <button
              type="button"
              className="orca-ms-chev-btn"
              aria-expanded={isOpen}
              aria-label={foldLabel}
              onClick={(event) => {
                event.stopPropagation()
                onToggleBot(bot.botKey, isOpen)
              }}
            >
              <ChevronRight
                aria-hidden="true"
                className={cn('orca-ms-chev', isOpen && 'is-open')}
              />
            </button>

            <button
              type="button"
              className="orca-ms-bot-main"
              aria-current={bot.active ? 'page' : undefined}
              onClick={() => onSelectBot(group, isOpen)}
              onFocus={(event) =>
                triggerHover(
                  event.currentTarget.closest<HTMLElement>('.orca-ms-row') ?? event.currentTarget
                )
              }
              onBlur={onHoverEnd}
            >
              <span className={cn('orca-ms-bot-avatar-wrap', isInactiveList && 'is-compact')}>
                <MinimalSidebarPixelAvatar
                  botId={bot.bot.id}
                  bot={bot.bot}
                  hostId={bot.hostId}
                  size={isInactiveList ? 20 : 24}
                  muted={isInactiveList || isPaused}
                />
                {!isInactiveList ? (
                  <span
                    aria-hidden="true"
                    className={cn('orca-ms-avatar-dot', statusDotClassName(dotStatus))}
                  />
                ) : null}
              </span>

              <span className="orca-ms-row-title">
                <span className="sr-only">
                  {statusTag?.label ??
                    minimalSidebarStatusAccessibleLabel({ status: dotStatus }, t)}
                  :{' '}
                </span>
                <HighlightedText text={bot.name} query={query} />
              </span>

              {statusTag ? (
                <span className={cn('orca-ms-bot-tag', statusTag.toneClass)}>
                  {statusTag.label}
                </span>
              ) : null}

              {isInactiveList ? (
                inactiveMeta ? (
                  <span className="orca-ms-row-time">{inactiveMeta}</span>
                ) : null
              ) : counts.urgent > 0 ? (
                <span className={cn('orca-ms-quiet-cnt', quietCountToneClass(countTone))}>
                  {counts.urgent}
                </span>
              ) : timeLabel ? (
                <span className="orca-ms-row-time">{timeLabel}</span>
              ) : null}
            </button>
            {handle}
          </div>
        </MinimalSidebarBotContextMenu>

        {isOpen ? (
          <div className="orca-ms-bot-children" data-bot-conversations={bot.botKey}>
            {hasConversations ? (
              <>
                {homeRow ? (
                  <MinimalSidebarConversation {...rowProps} row={homeRow} botConversation />
                ) : null}

                {topicRows.length > 0 ? (
                  <MinimalSidebarConversationList
                    {...rowProps}
                    group={{ list: 'topicsByBot', groupKey: bot.botKey }}
                    rows={topicRows}
                    botConversation
                  />
                ) : null}
              </>
            ) : (
              <div className="orca-ms-empty is-bot-empty">
                {t('minimalSidebar.emptyBotChats', 'No active conversations')}
              </div>
            )}
          </div>
        ) : null}
      </>
    )
    return isInactiveList ? (
      <React.Fragment key={bot.botKey}>{renderGroup()}</React.Fragment>
    ) : (
      <MinimalSidebarDragItem key={bot.botKey} itemKey={bot.botKey} label={bot.name}>
        {renderGroup}
      </MinimalSidebarDragItem>
    )
  })

  return isInactiveList ? (
    <>{groupItems}</>
  ) : (
    <MinimalSidebarSortGroup
      group={{ list: 'bots' }}
      visibleKeys={groups.map(({ bot }) => bot.botKey)}
    >
      {groupItems}
    </MinimalSidebarSortGroup>
  )
})

const NOOP_RATIO = (): void => {}

export const MinimalSidebarBotsView = React.memo(function MinimalSidebarBotsView({
  hasInactiveBots = false,
  personalProjectSessions,
  personalSessionsOpen,
  onTogglePersonalSessions,
  onAutoExpandPersonalSessions,
  splitRatio,
  onSplitRatioChange = NOOP_RATIO,
  onSplitRatioReset,
  onScroll,
  onDragStateChange,
  onMouseLeave,
  footerSlot,
  sessionMenuHandlers,
  ...listProps
}: Omit<MinimalSidebarBotGroupListProps, 'variant'> & {
  hasInactiveBots?: boolean
  personalProjectSessions: readonly MinimalSidebarRow[]
  personalSessionsOpen: boolean
  onTogglePersonalSessions: () => void
  onAutoExpandPersonalSessions?: () => void
  splitRatio?: number
  onSplitRatioChange?: (nextRatio: number) => void
  onSplitRatioReset?: () => void
  onScroll?: () => void
  onDragStateChange?: (dragging: boolean) => void
  onMouseLeave?: () => void
  footerSlot?: React.ReactNode
  sessionMenuHandlers: MinimalSidebarConversationProps['sessionMenuHandlers']
}): React.JSX.Element {
  const t = useTranslate()
  const { groups, query, now, onSelectRow, onSettleRow, onHoverStart, onHoverEnd } = listProps
  const hasQuery = query.trim().length > 0
  const hasUpper = groups.length > 0
  const hasLower = personalProjectSessions.length > 0
  const splitAriaLabel = t(
    'minimalSidebar.resizeBotsSplit',
    'Resize Bots and Personal project sessions panes'
  )

  const emptyState = (
    <div className="orca-ms-empty">
      {hasInactiveBots
        ? t('minimalSidebar.emptyActiveBots', 'No active bots right now')
        : t('minimalSidebar.emptyDeviceScope', 'No matching bots on this device')}
    </div>
  )

  return (
    <MinimalSidebarActiveSplitDropZone
      upper={
        hasUpper ? <MinimalSidebarBotGroupList {...listProps} /> : !hasLower ? emptyState : null
      }
      lower={
        hasLower ? (
          <MinimalSidebarFallbackGroup
            section="personalProjectSessions"
            rows={personalProjectSessions}
            open={personalSessionsOpen}
            onToggle={onTogglePersonalSessions}
            query={query}
            now={now}
            onSelect={onSelectRow}
            onSettle={onSettleRow}
            onHoverStart={onHoverStart}
            onHoverEnd={onHoverEnd}
            pinnedPeekRowId={listProps.pinnedPeekRowId}
            onInspectAttributedItems={listProps.onInspectAttributedItems}
            sessionMenuHandlers={sessionMenuHandlers}
            botChatMenuHandlers={listProps.botChatMenuHandlers}
          />
        ) : null
      }
      hasUpper={hasUpper}
      hasLower={hasLower}
      lowerOpen={hasLower && (personalSessionsOpen || hasQuery)}
      ratio={splitRatio}
      onRatioChange={onSplitRatioChange}
      onRatioReset={onSplitRatioReset}
      onAutoExpandLower={hasLower ? onAutoExpandPersonalSessions : undefined}
      onScroll={onScroll}
      onDragStateChange={onDragStateChange}
      onMouseLeave={onMouseLeave}
      footerSlot={footerSlot}
      ariaLabel={splitAriaLabel}
    />
  )
})
