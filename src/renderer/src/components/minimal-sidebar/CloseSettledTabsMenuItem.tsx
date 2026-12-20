import { useCallback, useContext, useSyncExternalStore } from 'react'
import { ListX } from 'lucide-react'
import { ContextMenuItem } from '@/components/ui/context-menu'
import { useAppStore } from '@/store/index'
import { subscribeToBotChanges } from '@/lib/bot-catalog'
import { useTranslate } from '@/i18n/use-translate'
import { MinimalTabStatusContext } from './use-minimal-sidebar-tab-status'
import {
  closeSettledTabsInGroup,
  selectClosableSettledTabsInGroup
} from './minimal-sidebar-tabbar-settled-close'

const noopSubscribe = () => () => {}

export function CloseSettledTabsMenuItem({
  worktreeId,
  groupId,
  open = true
}: {
  worktreeId: string
  groupId: string
  open?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const source = useContext(MinimalTabStatusContext)
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!open || !source) {
        return noopSubscribe()
      }
      const stopStore = useAppStore.subscribe((state, previous) => {
        if (
          state.unifiedTabsByWorktree[worktreeId] !== previous.unifiedTabsByWorktree[worktreeId]
        ) {
          listener()
        }
      })
      const stopIndex = source.subscribe(listener)
      const stopBots = subscribeToBotChanges(listener)
      return () => {
        stopStore()
        stopIndex()
        stopBots()
      }
    },
    [open, source, worktreeId]
  )
  const getSnapshot = useCallback(
    () =>
      open &&
      selectClosableSettledTabsInGroup(
        useAppStore.getState(),
        source?.getSnapshot() ?? null,
        worktreeId,
        groupId
      ).length > 0,
    [open, source, worktreeId, groupId]
  )
  const visible = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  if (!source || !visible) {
    return null
  }
  return (
    <ContextMenuItem onSelect={() => void closeSettledTabsInGroup(source, worktreeId, groupId)}>
      <ListX className="size-3.5" />
      {t('minimalSidebar.closeAllSettledTabs', 'Close All Settled Tabs')}
    </ContextMenuItem>
  )
}
