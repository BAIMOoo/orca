import { useCallback } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store/index'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { openBotHome, readBots, updateBot } from '@/lib/bot-catalog'
import { botHostTarget, botRefKey, callBotRpc } from '@/lib/bot-hosts'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { botErrorMessage } from '@/components/bots/bot-presentation'
import { openBotSettingsPage, type BotSettingsPlace } from '@/components/bots/bot-settings-open'
import { setBotSettingsPlace } from '@/components/bots/settings-view/bot-settings-place'
import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeRead } from '../../../../shared/bots/bot-chat-tree'
import type { BotItem } from '../../../../shared/bots/bot-items'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import {
  clearMinimalSidebarTargetUnread,
  markDoneBotItemsRead
} from './minimal-sidebar-settle-unread'
import type { MinimalSidebarLiveBotCache } from './MinimalSidebarBotSubscriptions'
import type { MinimalSidebarBotGroup, MinimalSidebarRow } from './minimal-sidebar-types'

function openBotSettingsPanelForEntity(bot: Bot, place?: BotSettingsPlace): boolean {
  if (!openBotHome(bot)) {
    return false
  }
  const state = useAppStore.getState()
  setBotSettingsPlace(
    'panel',
    place === 'memory-history'
      ? { botId: bot.id, page: 'memory', memoryTab: 'history' }
      : { botId: bot.id, page: place ?? null }
  )
  state.setRightSidebarTab('bot-activity')
  state.setRightSidebarOpen(true)
  return true
}

/**
 * Opens settings for the exact clicked `(hostId, bot.id)` entity (B22):
 * - Always attempts the exact host-qualified Bot Home panel first (fetching remote folder workspaces if not yet loaded).
 * - Only falls back to `openBotSettingsPage(bot.id)` when no other host owns an earlier Bot with the same `bot.id`.
 */
export async function openBotSettingsForEntity(
  bot: Bot,
  place?: BotSettingsPlace
): Promise<boolean> {
  if (openBotSettingsPanelForEntity(bot, place)) {
    return true
  }
  const runtimeEnvironmentId = runtimeTargetEnvironmentId(botHostTarget(bot.hostId))
  const fetchFolders = useAppStore.getState().fetchFolderWorkspaces
  if (runtimeEnvironmentId && typeof fetchFolders === 'function') {
    try {
      await fetchFolders({ runtimeEnvironmentId })
      if (openBotSettingsPanelForEntity(bot, place)) {
        return true
      }
    } catch {
      // Fall through to collision check below.
    }
  }
  const firstMatchingById = readBots().find((entry) => entry.id === bot.id)
  if (firstMatchingById && firstMatchingById.hostId !== bot.hostId) {
    toast.error(
      translate(
        'minimalSidebar.remoteBotSettingsUnavailable',
        "Open {{name}}'s home workspace on its device first to view its settings.",
        { name: bot.name }
      )
    )
    return false
  }
  openBotSettingsPage(bot.id, place)
  return true
}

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
      const { bot } = group.bot
      const botKey = botRefKey(bot)
      const sessionIds = new Set<string>()
      const paneKeys = new Set<string>()
      const doneItems: BotItem[] = []

      // Collect every conversation (Home + all Topics + cached unread chats) and all attributed/unassigned items (B22).
      const rowsToClear: MinimalSidebarRow[] = [
        ...(group.homeRow ? [group.homeRow] : []),
        ...group.topicRows
      ]
      for (const row of rowsToClear) {
        if (row.attributedItems) {
          for (const entry of row.attributedItems) {
            doneItems.push(entry.item)
          }
        }
        if (row.target.kind === 'chat') {
          if (row.target.chat.unread || row.target.chat.unseen || row.unread) {
            sessionIds.add(row.target.chat.chatId)
            const paneKey =
              row.target.chat.turnDone?.paneKey ??
              (!row.target.chat.run ? chatPaneKey(row.target.chat.chatId) : undefined)
            if (paneKey) {
              paneKeys.add(paneKey)
            }
          }
        }
      }
      for (const entry of group.unassignedItems ?? []) {
        doneItems.push(entry.item)
      }
      const snapshot = liveCache.getSnapshot()
      const cachedChats = snapshot.chatsByBotKey.get(botKey) ?? []
      for (const chat of cachedChats) {
        if (chat.unread || chat.unseen) {
          sessionIds.add(chat.chatId)
          const paneKey =
            chat.turnDone?.paneKey ?? (!chat.run ? chatPaneKey(chat.chatId) : undefined)
          if (paneKey) {
            paneKeys.add(paneKey)
          }
        }
      }

      if (doneItems.length > 0) {
        markDoneBotItemsRead(bot, doneItems, liveCache)
      }
      if (paneKeys.size > 0) {
        useAppStore.getState().acknowledgeAgents([...paneKeys], undefined, 'explicit')
      }
      for (const sessionId of sessionIds) {
        liveCache.markChatSeenOptimistic(botKey, sessionId)
      }
      if (sessionIds.size > 0) {
        void callBotRpc(bot, 'bots.chats.seen', { sessionIds: [...sessionIds] }).catch(
          () => undefined
        )
      }
      const targetRow = group.homeRow
      clearMinimalSidebarTargetUnread(targetRow?.target ?? { kind: 'bot_home', bot }, {
        status: targetRow?.status === 'done_unread' ? 'done_unread' : 'idle',
        unread: true,
        liveCache
      })

      // Cold/folded Bots have not loaded their chat tree yet; fetch on demand so unread Topics are also cleared (B22).
      const hasLiveChatTree = snapshot.liveChatBotKeys.has(botKey) && cachedChats.length > 0
      if (!hasLiveChatTree && !group.bot.offline) {
        void callBotRpc<BotChatTreeRead>(bot, 'bots.chatTree', { botId: bot.id })
          .then((tree) => {
            const fetchedSessionIds = new Set<string>()
            const fetchedPaneKeys = new Set<string>()
            for (const chat of tree?.chats ?? []) {
              if (chat.unread || chat.unseen || Boolean(chat.turnDone)) {
                fetchedSessionIds.add(chat.chatId)
                const paneKey =
                  chat.turnDone?.paneKey ?? (!chat.run ? chatPaneKey(chat.chatId) : undefined)
                if (paneKey) {
                  fetchedPaneKeys.add(paneKey)
                }
              }
            }
            if (fetchedPaneKeys.size > 0) {
              useAppStore.getState().acknowledgeAgents([...fetchedPaneKeys], undefined, 'explicit')
            }
            for (const sessionId of fetchedSessionIds) {
              liveCache.markChatSeenOptimistic(botKey, sessionId)
            }
            if (fetchedSessionIds.size > 0) {
              void callBotRpc(bot, 'bots.chats.seen', {
                sessionIds: [...fetchedSessionIds]
              }).catch(() => undefined)
            }
            useAppStore
              .getState()
              .setWorkspaceUnreadByUser(
                folderWorkspaceKey(bot.folderWorkspaceId),
                false,
                bot.hostId
              )
          })
          .catch(() => undefined)
      }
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
    void openBotSettingsForEntity(bot)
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
