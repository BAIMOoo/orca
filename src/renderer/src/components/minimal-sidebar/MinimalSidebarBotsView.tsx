import React from 'react'
import { ChevronRight } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { HighlightedText, MinimalSidebarRowItem, statusDotClassName } from './MinimalSidebarRow'
import type {
  MinimalSidebarBotGroup,
  MinimalSidebarRow,
  MinimalUrgentTone
} from './minimal-sidebar-types'

function quietCountToneClass(tone: MinimalUrgentTone | null): string {
  switch (tone) {
    case 'red':
      return 'is-red'
    case 'yellow':
      return 'is-yellow'
    case 'green':
      return 'is-green'
    case null:
      return ''
  }
}

export const MinimalSidebarBotsView = React.memo(function MinimalSidebarBotsView({
  groups,
  standaloneRows,
  expandedBotKeys,
  query,
  now,
  onToggleBot,
  onSelectRow,
  onHoverStart,
  onHoverEnd
}: {
  groups: readonly MinimalSidebarBotGroup[]
  standaloneRows: readonly MinimalSidebarRow[]
  expandedBotKeys: ReadonlySet<string>
  query: string
  now: number
  onToggleBot: (botKey: string, currentlyOpen: boolean) => void
  onSelectRow: (row: MinimalSidebarRow) => void
  onHoverStart: (row: MinimalSidebarRow, element: HTMLElement) => void
  onHoverEnd: () => void
}): React.JSX.Element {
  const t = useTranslate()

  if (groups.length === 0 && standaloneRows.length === 0) {
    return (
      <div className="orca-ms-empty">
        {t('minimalSidebar.emptyDeviceScope', 'No matching items on this device')}
      </div>
    )
  }

  return (
    <>
      {groups.map((group) => {
        const { bot, rows, counts, dotStatus, countTone } = group
        const isOpen = expandedBotKeys.has(bot.botKey)
        return (
          <React.Fragment key={bot.botKey}>
            <button
              type="button"
              className={cn('orca-ms-row is-group', counts.urgent > 0 && 'is-urgent')}
              aria-expanded={isOpen}
              onClick={() => onToggleBot(bot.botKey, isOpen)}
            >
              <ChevronRight
                aria-hidden="true"
                className={cn('orca-ms-chev', isOpen && 'is-open')}
              />
              <span
                aria-hidden="true"
                className={cn('orca-ms-dot', statusDotClassName(dotStatus))}
              />
              <span className="orca-ms-row-title">
                <HighlightedText text={bot.name} query={query} />
              </span>
              {counts.urgent > 0 ? (
                <span className={cn('orca-ms-quiet-cnt', quietCountToneClass(countTone))}>
                  {counts.urgent}
                </span>
              ) : null}
            </button>

            {isOpen ? (
              rows.length > 0 ? (
                rows.map((row) => (
                  <MinimalSidebarRowItem
                    key={row.id}
                    row={row}
                    query={query}
                    now={now}
                    indented
                    onSelect={onSelectRow}
                    onHoverStart={onHoverStart}
                    onHoverEnd={onHoverEnd}
                  />
                ))
              ) : (
                <div className="orca-ms-empty is-bot-empty">
                  {t('minimalSidebar.emptyBotChats', 'No active conversations')}
                </div>
              )
            ) : null}
          </React.Fragment>
        )
      })}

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
