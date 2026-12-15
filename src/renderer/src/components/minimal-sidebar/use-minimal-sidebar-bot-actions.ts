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
import type { BotChatTreeChat, BotChatTreeRead } from '../../../../shared/bots/bot-chat-tree'
import type { BotItem } from '../../../../shared/bots/bot-items'
import { isLocalExecutionHost } from '../../../../shared/execution-host/execution-host'
import { botChatCompletionEvidence } from './minimal-sidebar-bot-row-activity'
import { readMinimalSidebarPrefs, updateMinimalSidebarPrefs } from './minimal-sidebar-prefs-store'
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

function flushChatRead(
  bot: Bot,
  botKey: string,
  cache: MinimalSidebarLiveBotCache,
  paneKeys: Set<string>,
  sessionIds: Set<string>
): void {
  if (paneKeys.size > 0) {
    useAppStore.getState().acknowledgeAgents([...paneKeys], undefined, 'explicit')
  }
  sessionIds.forEach((id) => cache.markChatSeenOptimistic(botKey, id))
  if (sessionIds.size > 0) {
    void callBotRpc(bot, 'bots.chats.seen', { sessionIds: [...sessionIds] }).catch(() => undefined)
  }
}

function collectChatMarks(chat: BotChatTreeChat, force: boolean, s: Set<string>, p: Set<string>) {
  if (!force && !chat.unread && !chat.unseen) {
    return
  }
  s.add(chat.chatId)
  const paneKey = chat.turnDone?.paneKey ?? (!chat.run ? chatPaneKey(chat.chatId) : undefined)
  if (paneKey) {
    p.add(paneKey)
  }
}

async function markColdBotRead(bot: Bot, liveCache: MinimalSidebarLiveBotCache, clickedAt: number) {
  const beforeLedger = readMinimalSidebarPrefs().readLedger ?? {}
  const tree = await callBotRpc<BotChatTreeRead>(bot, 'bots.chatTree', { botId: bot.id }).catch(
    () => undefined
  )
  if (!tree?.chats?.length) {
    return
  }
  const botKey = botRefKey(bot)
  const localHost = isLocalExecutionHost(bot.hostId)
  const homeChat = findMinimalSidebarHomeChat(tree.chats)
  const snap = liveCache.getSnapshot()
  const liveChats = snap.liveChatBotKeys.has(botKey) ? snap.chatsByBotKey.get(botKey) : undefined
  const { acknowledgedAgentsByPaneKey: acks = {}, agentStatusByPaneKey: statuses } =
    useAppStore.getState()
  const sessionIds = new Set<string>()
  const paneKeys = new Set<string>()
  updateMinimalSidebarPrefs((prefs) => {
    const current = prefs.readLedger ?? {}
    let next: Record<string, (typeof current)[string]> | undefined
    for (const chat of tree.chats) {
      const rowId = chat === homeChat ? `bot-home:${botKey}` : `chat:${botKey}:${chat.chatId}`
      const done = chat.turnDone
      const paneKey =
        chat.run?.paneKey ??
        (chat.liveSessionId ? chatPaneKey(chat.liveSessionId) : done?.paneKey) ??
        (chat.chatId ? chatPaneKey(chat.chatId) : undefined)
      const ackPaneKey = done?.paneKey ?? (chat.run ? undefined : paneKey)
      const evidence = botChatCompletionEvidence(chat)
      const entry = (next ?? current)[rowId]
      const turn = entry?.versions.turn
      const entryPane = entry?.paneKey ?? turn?.paneKey
      const beforePane = beforeLedger[rowId]?.paneKey ?? beforeLedger[rowId]?.versions.turn?.paneKey
      const paneMoved = Boolean(entryPane && entryPane !== beforePane)
      const paneReplaced = Boolean(paneKey && entryPane && entryPane !== paneKey && !paneMoved)
      const doneUnread = Boolean(done && (acks[done.paneKey] ?? 0) < done.at)
      const unread =
        chat.unseen ||
        ((!chat.turnVerdict || chat.turnVerdict === 'success') &&
          (chat.unread || doneUnread || (!paneReplaced && turn?.unread)))
      const liveChat = liveChats?.find((c) => c.chatId === chat.chatId)
      const liveEntry = statuses?.get(ackPaneKey ?? '') ?? statuses?.get(paneKey ?? '')
      const evAt = evidence?.at ?? 0
      if (
        chat.live !== 'idle' ||
        chat.turnVerdict === 'failure' ||
        chat.turnVerdict === 'interruption' ||
        !unread ||
        (localHost && (evidence ? evidence.at : chat.lastActiveAt) > clickedAt) ||
        entry?.turnInProgress ||
        (!paneReplaced && (turn?.at ?? 0) > evAt) ||
        (paneKey &&
          (entry?.retiredPaneKeys?.includes(paneKey) || (paneMoved && entryPane !== paneKey))) ||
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
      if (
        evidence &&
        (paneReplaced || !turn || turn.at < evidence.at || (turn.unread && !entry?.stopped))
      ) {
        const { stopped: _stopped, ...base } = entry ?? { versions: {} }
        const baseTurn = !paneReplaced && turn?.at === evidence.at ? turn : { at: evidence.at }
        const read = {
          ...baseTurn,
          unread: false,
          manuallyRead: true as const,
          ...(paneKey ? { paneKey } : {})
        }
        const retired =
          paneReplaced && entryPane && !base.retiredPaneKeys?.includes(entryPane)
            ? [...(base.retiredPaneKeys ?? []), entryPane]
            : base.retiredPaneKeys
        next ??= { ...current }
        delete next[rowId]
        next[rowId] = {
          ...base,
          versions: { ...base.versions, turn: read },
          ...(paneKey ? { paneKey } : {}),
          ...(retired ? { retiredPaneKeys: retired } : {})
        }
      }
      sessionIds.add(chat.chatId)
      if (ackPaneKey) {
        paneKeys.add(ackPaneKey)
      }
    }
    return next ? { ...prefs, readLedger: next } : prefs
  })
  flushChatRead(bot, botKey, liveCache, paneKeys, sessionIds)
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
        row.attributedItems?.forEach((entry) => doneItems.push(entry.item))
        if (row.target.kind === 'chat') {
          collectChatMarks(row.target.chat, row.unread, sessionIds, paneKeys)
        }
      }
      group.unassignedItems?.forEach((entry) => doneItems.push(entry.item))
      const snapshot = liveCache.getSnapshot()
      const cachedChats = snapshot.chatsByBotKey.get(botKey) ?? []
      cachedChats.forEach((chat) => collectChatMarks(chat, false, sessionIds, paneKeys))
      if (doneItems.length > 0) {
        markDoneBotItemsRead(bot, doneItems, liveCache)
      }
      flushChatRead(bot, botKey, liveCache, paneKeys, sessionIds)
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

  const handleOpenBotSettings = useCallback((bot: Bot) => void openBotSettingsForEntity(bot), [])

  return {
    handleRenameBot,
    handleToggleBotPaused,
    handleMarkBotRead,
    handleMarkHomeChatRead,
    handleShareBot: onShareBot,
    handleOpenBotSettings
  }
}
