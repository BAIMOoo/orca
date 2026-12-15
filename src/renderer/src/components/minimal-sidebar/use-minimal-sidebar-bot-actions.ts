import {
  markMinimalSidebarRowRead,
  writeMinimalSidebarRowReadState
} from './minimal-sidebar-prefs-read'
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
import { botChatCompletionEvidence } from './minimal-sidebar-bot-row-activity'
import { updateMinimalSidebarPrefs } from './minimal-sidebar-prefs-store'
import { agentCompletionEvidence } from './minimal-sidebar-read-ledger'
import { findMinimalSidebarHomeChat } from './minimal-sidebar-row-classification'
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

async function markColdBotRead(bot: Bot, liveCache: MinimalSidebarLiveBotCache, clickedAt: number) {
  const tree = await callBotRpc<BotChatTreeRead>(bot, 'bots.chatTree', { botId: bot.id }).catch(
    () => undefined
  )
  if (!tree?.chats?.length) {
    return
  }
  const botKey = botRefKey(bot)
  const homeChat = findMinimalSidebarHomeChat(tree.chats)
  const snap = liveCache.getSnapshot()
  const liveChats = snap.liveChatBotKeys.has(botKey) ? snap.chatsByBotKey.get(botKey) : undefined
  const store = useAppStore.getState()
  const acks = store.acknowledgedAgentsByPaneKey ?? {}
  const statuses = store.agentStatusByPaneKey
  const sessionIds = new Set<string>()
  const paneKeys = new Set<string>()
  updateMinimalSidebarPrefs((prefs) => {
    const current = prefs.readLedger ?? {}
    let next: Record<string, (typeof current)[string]> | undefined
    for (const chat of tree.chats) {
      const rowId = chat === homeChat ? `bot-home:${botKey}` : `chat:${botKey}:${chat.chatId}`
      const sessionId = chat.liveSessionId || chat.chatId
      const paneKey = chat.run?.paneKey ?? (sessionId ? chatPaneKey(sessionId) : undefined)
      const ackPaneKey = chat.turnDone?.paneKey ?? (chat.run ? undefined : paneKey)
      const evidence = botChatCompletionEvidence(chat)
      const entry = (next ?? current)[rowId]
      const turn = entry?.versions.turn
      const entryPane = entry?.paneKey ?? turn?.paneKey
      const nonSuccess = Boolean(chat.turnVerdict && chat.turnVerdict !== 'success')
      const doneUnread = chat.turnDone
        ? (acks[chat.turnDone.paneKey] ?? 0) < chat.turnDone.at
        : false
      const unread = chat.unseen || (!nonSuccess && (chat.unread || doneUnread || turn?.unread))
      const liveChat = liveChats?.find((c) => c.chatId === chat.chatId)
      const liveEntry = statuses?.get(ackPaneKey ?? '') ?? statuses?.get(paneKey ?? '')
      const evAt = evidence?.at ?? 0
      if (
        chat.live !== 'idle' ||
        chat.turnVerdict === 'failure' ||
        chat.turnVerdict === 'interruption' ||
        !unread ||
        (evidence ? evidence.at : chat.lastActiveAt) > clickedAt ||
        entry?.turnInProgress ||
        (turn?.at ?? 0) > evAt ||
        (paneKey &&
          (entry?.retiredPaneKeys?.includes(paneKey) || (entryPane && entryPane !== paneKey))) ||
        (liveChat &&
          (liveChat.live !== 'idle' ||
            (liveChat.liveSessionId && liveChat.liveSessionId !== chat.liveSessionId) ||
            (botChatCompletionEvidence(liveChat)?.at ?? 0) > evAt)) ||
        (liveEntry &&
          (liveEntry.state !== 'done' ||
            (agentCompletionEvidence(liveEntry, true)?.at ?? 0) > evAt))
      ) {
        continue
      }
      if (evidence && (!turn || turn.at < evidence.at || (turn.unread && !entry?.stopped))) {
        const { stopped: _stopped, ...base } = entry ?? { versions: {} }
        const baseTurn = turn?.at === evidence.at ? turn : { at: evidence.at }
        const read = { ...baseTurn, unread: false, manuallyRead: true as const }
        const versions = { ...base.versions, turn: paneKey ? { ...read, paneKey } : read }
        next ??= { ...current }
        delete next[rowId]
        next[rowId] = paneKey ? { ...base, versions, paneKey } : { ...base, versions }
      }
      sessionIds.add(chat.chatId)
      if (ackPaneKey) {
        paneKeys.add(ackPaneKey)
      }
    }
    return next ? { ...prefs, readLedger: next } : prefs
  })
  if (paneKeys.size > 0) {
    useAppStore.getState().acknowledgeAgents([...paneKeys], undefined, 'explicit')
  }
  for (const id of sessionIds) {
    liveCache.markChatSeenOptimistic(botKey, id)
  }
  if (sessionIds.size > 0) {
    void callBotRpc(bot, 'bots.chats.seen', { sessionIds: [...sessionIds] }).catch(() => undefined)
  }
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
      const clickedAt = Date.now()
      const sessionIds = new Set<string>()
      const paneKeys = new Set<string>()
      const doneItems: BotItem[] = []

      // Collect every conversation (Home + all Topics + cached unread chats) and all attributed/unassigned items (B22).
      const rowsToClear = group.allConversationRows ?? [
        ...(group.homeRow ? [group.homeRow] : []),
        ...group.topicRows
      ]
      for (const row of rowsToClear) {
        writeMinimalSidebarRowReadState(row, false)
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

      const hasLiveTree =
        snapshot.liveChatBotKeys.has(botKey) &&
        snapshot.freshChatBotKeys.has(botKey) &&
        cachedChats.length > 0
      if (!hasLiveTree && !group.bot.offline) {
        void markColdBotRead(bot, liveCache, clickedAt)
      }
    },
    [liveCache]
  )

  const handleMarkHomeChatRead = useCallback(
    (row: MinimalSidebarRow) => {
      markMinimalSidebarRowRead(row)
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
