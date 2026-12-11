import { useCallback } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import type { Bot } from '../../../../shared/bot-types'
import type { MinimalSidebarLiveBotCache } from './MinimalSidebarBotSubscriptions'
import { useMinimalSidebarBotActions } from './use-minimal-sidebar-bot-actions'
import { useMinimalSidebarDeviceActions } from './use-minimal-sidebar-device-actions'
import { useMinimalSidebarEntityActions } from './use-minimal-sidebar-entity-actions'
import type { MinimalSidebarSshRemoveRequest } from './use-minimal-sidebar-keyboard'

export function useMinimalSidebarMenuActions(input: {
  readonly liveCache: MinimalSidebarLiveBotCache
  readonly hidePeekImmediate: () => void
  readonly onMarkSessionDeleted: (sessionKey: string) => void
  readonly onOpenNewBotDialog: () => void
  readonly onOpenHiddenDevicesDialog: () => void
  readonly onShareBot: (bot: Bot) => void
  readonly onOpenSshRemoveDialog: (request: MinimalSidebarSshRemoveRequest) => void
  readonly onOpenManagedSshRemoveDialog: (label: string) => void
}) {
  const t = useTranslate()
  const confirm = useConfirmationDialog()

  const promptRename = useCallback(
    async (title: string, label: string, currentValue: string): Promise<string | null> => {
      let submitted: string | null = null
      const ok = await confirm({
        title,
        confirmLabel: t('minimalSidebar.save', 'Save'),
        fields: {
          inputs: [{ id: 'name', label, defaultValue: currentValue }],
          onConfirmed: (values) => {
            submitted = values.name?.trim() ?? ''
          }
        }
      })
      return ok && submitted ? submitted : null
    },
    [confirm, t]
  )

  const deviceActions = useMinimalSidebarDeviceActions({
    hidePeekImmediate: input.hidePeekImmediate,
    onOpenNewBotDialog: input.onOpenNewBotDialog,
    onOpenHiddenDevicesDialog: input.onOpenHiddenDevicesDialog,
    onOpenSshRemoveDialog: input.onOpenSshRemoveDialog,
    onOpenManagedSshRemoveDialog: input.onOpenManagedSshRemoveDialog,
    promptRename
  })

  const entityActions = useMinimalSidebarEntityActions({
    onMarkSessionDeleted: input.onMarkSessionDeleted,
    promptRename
  })

  const botActions = useMinimalSidebarBotActions({
    liveCache: input.liveCache,
    onShareBot: input.onShareBot,
    promptRename
  })

  return {
    ...deviceActions,
    ...entityActions,
    ...botActions
  }
}
