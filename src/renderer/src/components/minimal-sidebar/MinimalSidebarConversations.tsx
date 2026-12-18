import { ChevronRight } from 'lucide-react'
import type { ComponentProps } from 'react'
import { MinimalSidebarCollapse } from './MinimalSidebarCollapse'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { MinimalSidebarBotChatContextMenu } from './MinimalSidebarBotMenus'
import { MinimalSidebarSessionContextMenu } from './MinimalSidebarContextMenus'
import { MinimalSidebarDragItem, MinimalSidebarSortGroup } from './MinimalSidebarDrag'
import {
  MinimalSidebarRowItem,
  minimalSidebarStatusAccessibleLabel,
  statusDotClassName
} from './MinimalSidebarRow'
import {
  minimalSidebarRowOrderEntry,
  type MinimalSidebarOrderGroup
} from './minimal-sidebar-manual-order'
import { highestStatus } from './minimal-sidebar-model'
import { isMinimalSidebarHomeChat } from './minimal-sidebar-row-classification'
import type { MinimalSidebarFallbackGroupKey, MinimalSidebarRow } from './minimal-sidebar-types'

type RowProps = ComponentProps<typeof MinimalSidebarRowItem>

export type MinimalSidebarConversationProps = Pick<
  RowProps,
  | 'query'
  | 'now'
  | 'onSelect'
  | 'onMarkRead'
  | 'onSettle'
  | 'onRestore'
  | 'onHoverStart'
  | 'onHoverEnd'
  | 'pinnedPeekRowId'
  | 'onInspectAttributedItems'
> & {
  botChatMenuHandlers: ComponentProps<typeof MinimalSidebarBotChatContextMenu>['handlers']
  sessionMenuHandlers?: ComponentProps<typeof MinimalSidebarSessionContextMenu>['handlers']
}

export function MinimalSidebarConversation({
  row,
  settled = false,
  botConversation = false,
  trailingTag,
  botChatMenuHandlers,
  sessionMenuHandlers,
  ...rowProps
}: MinimalSidebarConversationProps & {
  row: MinimalSidebarRow
  settled?: boolean
  botConversation?: boolean
  trailingTag?: string
}): React.JSX.Element {
  const home = isMinimalSidebarHomeChat(row)
  const renderRow = (dragActivator?: RowProps['dragActivator']): React.JSX.Element => {
    const item = (
      <div
        className="orca-ms-ctx-target"
        data-bot-home-row={botConversation && home ? '' : undefined}
        data-bot-topic-row={botConversation && !home ? '' : undefined}
      >
        <MinimalSidebarRowItem
          {...rowProps}
          row={row}
          action={home ? undefined : settled ? 'restore' : 'settle'}
          dragActivator={dragActivator}
          trailingTag={trailingTag}
        />
      </div>
    )
    if (row.target.kind === 'chat' || row.target.kind === 'bot_home') {
      return (
        <MinimalSidebarBotChatContextMenu
          row={row}
          settled={settled}
          handlers={botChatMenuHandlers}
        >
          {item}
        </MinimalSidebarBotChatContextMenu>
      )
    }
    return sessionMenuHandlers ? (
      <MinimalSidebarSessionContextMenu row={row} settled={settled} handlers={sessionMenuHandlers}>
        {item}
      </MinimalSidebarSessionContextMenu>
    ) : (
      item
    )
  }

  return home ? (
    renderRow()
  ) : (
    <MinimalSidebarDragItem
      itemKey={minimalSidebarRowOrderEntry(row).key}
      label={row.title}
      row={row}
      settled={settled}
    >
      {renderRow}
    </MinimalSidebarDragItem>
  )
}

export function MinimalSidebarConversationList({
  group,
  rows,
  botConversation,
  trailingTag,
  ...rowProps
}: MinimalSidebarConversationProps & {
  group: MinimalSidebarOrderGroup
  rows: readonly MinimalSidebarRow[]
  botConversation?: boolean
  trailingTag?: (row: MinimalSidebarRow) => string | undefined
}): React.JSX.Element {
  const visibleKeys = rows
    .filter((row) => !isMinimalSidebarHomeChat(row))
    .map((row) => minimalSidebarRowOrderEntry(row).key)
  return (
    <MinimalSidebarSortGroup group={group} visibleKeys={visibleKeys}>
      {rows.map((row) => (
        <MinimalSidebarConversation
          {...rowProps}
          key={row.id}
          row={row}
          botConversation={botConversation}
          trailingTag={trailingTag?.(row)}
        />
      ))}
    </MinimalSidebarSortGroup>
  )
}

export function MinimalSidebarFallbackGroup({
  section,
  rows,
  open,
  onToggle,
  ...rowProps
}: MinimalSidebarConversationProps & {
  section: MinimalSidebarFallbackGroupKey
  rows: readonly MinimalSidebarRow[]
  open: boolean
  onToggle: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (rows.length === 0) {
    return null
  }
  const personal = section === 'personalProjectSessions'
  const forcedOpen = rowProps.query.trim().length > 0
  const expanded = open || forcedOpen
  const status = highestStatus(rows.map((row) => row.status))
  return (
    <div className="orca-ms-fallback" data-fallback-group={section}>
      <button
        type="button"
        className="orca-ms-sec-hd orca-ms-fallback-header"
        aria-expanded={expanded}
        aria-disabled={forcedOpen || undefined}
        onClick={forcedOpen ? undefined : onToggle}
      >
        <span className="orca-ms-sec-hd-left">
          <ChevronRight aria-hidden="true" className={cn('orca-ms-chev', expanded && 'is-open')} />
          <span className="orca-ms-proj-icon" aria-hidden="true">
            {personal ? '📁' : '🤖'}
          </span>
          <span className="truncate">
            {personal
              ? t('minimalSidebar.personalProjectSessions', 'Personal project sessions')
              : t('minimalSidebar.generalBots', 'General Bots')}
          </span>
        </span>
        {!expanded && status !== 'idle' ? (
          <>
            <span className={cn('orca-ms-dot', statusDotClassName(status))} aria-hidden="true" />
            <span className="sr-only">
              {status === 'done_unread'
                ? t('minimalSidebar.botStatusDone', 'Done')
                : minimalSidebarStatusAccessibleLabel({ status }, t)}
            </span>
          </>
        ) : null}
        <span className="orca-ms-sec-pill">{rows.length}</span>
      </button>
      <MinimalSidebarCollapse open={expanded} unmountOnExit className="orca-ms-fallback-collapse">
        <div className="orca-ms-fallback-body scrollbar-sleek">
          <MinimalSidebarConversationList
            {...rowProps}
            group={{ list: personal ? 'personalSessionsInBots' : 'unboundBotSessions' }}
            rows={rows}
            trailingTag={
              personal ? (row) => row.projectName || row.repoName || undefined : undefined
            }
          />
        </div>
      </MinimalSidebarCollapse>
    </div>
  )
}
