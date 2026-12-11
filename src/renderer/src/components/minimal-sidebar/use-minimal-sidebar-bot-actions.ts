import { useCallback } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { updateBot } from '@/lib/bot-catalog'
import { botErrorMessage } from '@/components/bots/bot-presentation'
import { openBotSettings } from '@/components/bots/bot-settings-open'
import type { Bot } from '../../../../shared/bot-types'
import { clearMinimalSidebarTargetUnread } from './minimal-sidebar-settle-unread'
import type { MinimalSidebarLiveBotCache } from './MinimalSidebarBotSubscriptions'
import type { MinimalSidebarBotGroup, MinimalSidebarRow } from './minimal-sidebar-types'

export function useMinimalSidebarBotActions(input: {
  readonly liveCache: MinimalSidebarLiveBotCache
  readonly onShareBot: (bot: Bot) => void
  readonly promptRename: (
    title: string,
    label: string,
    currentValue: string
  ) => Promise<string | null>
}) {
  const t = useTranslate()
  const { liveCache, onShareBot, promptRename } = input

  const handleRenameBot = useCallback(
    async (bot: Bot) => {
      const nextName = await promptRename(
        t('minimalSidebar.renameBotTitle', 'Rename bot'),
        t('minimalSidebar.renameBotLabel', 'Bot name'),
        bot.name
      )
      if (!nextName || nextName === bot.name) {
        return
      }
      try {
        await updateBot(bot, { name: nextName })
      } catch (error) {
        toast.error(botErrorMessage(error))
      }
    },
    [promptRename, t]
  )

  const handleToggleBotPaused = useCallback(async (bot: Bot) => {
    try {
      await updateBot(bot, { paused: !bot.paused })
    } catch (error) {
      toast.error(botErrorMessage(error))
    }
  }, [])

  const handleMarkBotRead = useCallback(
    (group: MinimalSidebarBotGroup) => {
      const targetRow = group.homeRow
      clearMinimalSidebarTargetUnread(
        targetRow?.target ?? { kind: 'bot_home', bot: group.bot.bot },
        {
          status: targetRow?.status === 'done_unread' ? 'done_unread' : 'idle',
          unread: true,
          attributedItems: targetRow?.attributedItems,
          liveCache
        }
      )
    },
    [liveCache]
  )

  const handleMarkHomeChatRead = useCallback(
    (row: MinimalSidebarRow) => {
      clearMinimalSidebarTargetUnread(row.target, {
        status: row.status === 'done_unread' ? 'done_unread' : 'idle',
        unread: true,
        attributedItems: row.attributedItems,
        liveCache
      })
    },
    [liveCache]
  )

  const handleOpenBotSettings = useCallback((bot: Bot) => {
    openBotSettings(bot.id)
  }, [])

  return {
    handleRenameBot,
    handleToggleBotPaused,
    handleMarkBotRead,
    handleMarkHomeChatRead,
    handleShareBot: onShareBot,
    handleOpenBotSettings
  }
}
