import { Archive } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { MinimalSidebarBottomDrawer } from './MinimalSidebarBottomDrawer'
import {
  MinimalSidebarConversation,
  type MinimalSidebarConversationProps
} from './MinimalSidebarConversations'
import { useMinimalSidebarDropZone } from './MinimalSidebarDrag'
import type { MinimalSidebarRow } from './minimal-sidebar-types'

function settledTag(row: MinimalSidebarRow): string | undefined {
  if (row.projectName) {
    return row.projectName
  }
  if (row.botName && !row.title.startsWith(`${row.botName} · `)) {
    return row.botName
  }
  return undefined
}

export function MinimalSidebarSettledDrawer({
  rows,
  open,
  inert = false,
  onToggle,
  onScroll,
  ...rowProps
}: MinimalSidebarConversationProps & {
  rows: readonly MinimalSidebarRow[]
  open: boolean
  inert?: boolean
  onToggle: () => void
  onScroll: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { setNodeRef, hint } = useMinimalSidebarDropZone('settled')
  return (
    <MinimalSidebarBottomDrawer
      title={t('minimalSidebar.sectionRecent', 'Settled')}
      count={rows.length}
      open={open}
      inert={inert}
      icon={<Archive className="size-3.5" />}
      emptyText={t('minimalSidebar.emptyRecent', 'No settled sessions')}
      dropRef={setNodeRef}
      dropHint={hint}
      onToggle={onToggle}
      onScroll={onScroll}
      onMouseLeave={rowProps.onHoverEnd}
    >
      {rows.map((row) => (
        <MinimalSidebarConversation
          {...rowProps}
          key={row.id}
          row={row}
          settled
          trailingTag={settledTag(row)}
        />
      ))}
    </MinimalSidebarBottomDrawer>
  )
}
