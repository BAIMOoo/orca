import React from 'react'
import { ChevronRight } from 'lucide-react'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { formatCompactRelativeTime } from './minimal-sidebar-model'
import { MinimalSidebarPixelAvatar } from './MinimalSidebarPixelAvatar'
import { HighlightedText, MinimalSidebarRowItem, statusDotClassName } from './MinimalSidebarRow'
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
  if (status === 'failed') {
    return { label: t('minimalSidebar.botStatusFailed', 'Error'), toneClass: 'is-red' }
  }
  if (status === 'needs_you') {
    return { label: t('minimalSidebar.botStatusNeedsYou', 'Needs you'), toneClass: 'is-yellow' }
  }
  if (status === 'done_unread') {
    return { label: t('minimalSidebar.botStatusDone', 'Done'), toneClass: 'is-green' }
  }
  if (status === 'working') {
    return { label: t('minimalSidebar.botStatusWorking', 'Working'), toneClass: 'is-blue' }
  }
  return null
}

function buildBotPeekRow(group: MinimalSidebarBotGroup, t: Translate): MinimalSidebarRow {
  const { bot, rows, dotStatus, lastActivityAt } = group
  const lead = rows[0]
  const isPaused = Boolean(bot.paused ?? bot.bot.paused)
  const latest = lead?.question || lead?.summary || lead?.title || ''
  const note = isPaused
    ? t('minimalSidebar.botPaused', 'Paused')
    : bot.offline
      ? t('minimalSidebar.botOffline', 'Offline')
      : ''
  const chatCount = rows.filter((row) => row.kind === 'chat' || row.kind === 'bot_home').length
  const itemCount = rows.filter((row) => row.kind === 'item').length
  const countsParts = [t('minimalSidebar.botChatCount', '{{amount}} chats', { amount: chatCount })]
  if (itemCount > 0) {
    countsParts.push(t('minimalSidebar.botItemCount', '{{amount}} items', { amount: itemCount }))
  }
  return {
    id: `bot-group:${bot.botKey}`,
    kind: 'bot_home',
    isTemporaryWorktree: false,
    origin: 'home',
    contextLabel: countsParts.join(' · '),
    botKey: bot.botKey,
    botName: bot.name,
    hostId: bot.hostId,
    hostLabel: bot.hostLabel,
    title: bot.name,
    summary: [note, latest].filter(Boolean).join(' · '),
    status: dotStatus,
    unread: group.counts.urgent > 0,
    lastActivityAt,
    repoName: '',
    branch: '',
    path: lead?.path ?? '',
    selected: bot.active,
    target: { kind: 'bot_home', bot: bot.bot }
  }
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
  onHoverStart,
  onHoverEnd
}: {
  groups: readonly MinimalSidebarBotGroup[]
  variant?: 'active' | 'inactive'
  expandedBotKeys: ReadonlySet<string>
  query: string
  now: number
  onToggleBot: (botKey: string, currentlyOpen: boolean) => void
  onSelectBot: (group: MinimalSidebarBotGroup, currentlyOpen: boolean) => void
  onSelectRow: (row: MinimalSidebarRow) => void
  onHoverStart: (row: MinimalSidebarRow, element: HTMLElement) => void
  onHoverEnd: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const isInactiveList = variant === 'inactive'

  return (
    <>
      {groups.map((group) => {
        const { bot, rows, counts, dotStatus, countTone, lastActivityAt } = group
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

        return (
          <React.Fragment key={bot.botKey}>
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
            </div>

            {isOpen ? (
              <div className="orca-ms-bot-children">
                {rows.length > 0 ? (
                  rows.map((row) => (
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
                  <div className="orca-ms-empty is-bot-empty">
                    {t('minimalSidebar.emptyBotChats', 'No active conversations')}
                  </div>
                )}
              </div>
            ) : null}
          </React.Fragment>
        )
      })}
    </>
  )
})

export const MinimalSidebarBotsView = React.memo(function MinimalSidebarBotsView({
  groups,
  hasInactiveBots = false,
  standaloneRows,
  expandedBotKeys,
  query,
  now,
  onToggleBot,
  onSelectBot,
  onSelectRow,
  onHoverStart,
  onHoverEnd
}: {
  groups: readonly MinimalSidebarBotGroup[]
  hasInactiveBots?: boolean
  standaloneRows: readonly MinimalSidebarRow[]
  expandedBotKeys: ReadonlySet<string>
  query: string
  now: number
  onToggleBot: (botKey: string, currentlyOpen: boolean) => void
  onSelectBot: (group: MinimalSidebarBotGroup, currentlyOpen: boolean) => void
  onSelectRow: (row: MinimalSidebarRow) => void
  onHoverStart: (row: MinimalSidebarRow, element: HTMLElement) => void
  onHoverEnd: () => void
}): React.JSX.Element {
  const t = useTranslate()

  if (groups.length === 0 && standaloneRows.length === 0) {
    return (
      <div className="orca-ms-empty">
        {hasInactiveBots
          ? t('minimalSidebar.emptyActiveBots', 'No active bots right now')
          : t('minimalSidebar.emptyDeviceScope', 'No matching items on this device')}
      </div>
    )
  }

  return (
    <>
      <MinimalSidebarBotGroupList
        groups={groups}
        expandedBotKeys={expandedBotKeys}
        query={query}
        now={now}
        onToggleBot={onToggleBot}
        onSelectBot={onSelectBot}
        onSelectRow={onSelectRow}
        onHoverStart={onHoverStart}
        onHoverEnd={onHoverEnd}
      />

      {standaloneRows.length > 0 ? (
        <>
          <div className="orca-ms-sec-hd">
            <span className="orca-ms-sec-hd-left">
              <span>{t('minimalSidebar.standaloneWorkspaces', 'Standalone workspaces')}</span>
            </span>
            <span className="orca-ms-sec-pill">{standaloneRows.length}</span>
          </div>
          {standaloneRows.map((row) => (
            <MinimalSidebarRowItem
              key={row.id}
              row={row}
              query={query}
              now={now}
              onSelect={onSelectRow}
              onHoverStart={onHoverStart}
              onHoverEnd={onHoverEnd}
            />
          ))}
        </>
      ) : null}
    </>
  )
})
