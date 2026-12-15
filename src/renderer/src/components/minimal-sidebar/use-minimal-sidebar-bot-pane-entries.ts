import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import { botRefKey } from '@/lib/bot-hosts'
import { structuredAgentSessionOwnerForTab } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { findMinimalSidebarHomeChat } from './minimal-sidebar-row-classification'
import { isMinimalSidebarPaneUnread } from './use-minimal-sidebar-workspace-sessions'

export type MinimalSidebarHomePane = {
  readonly paneKey: string
  readonly entry?: AgentStatusEntry
  readonly unread: boolean
}

type MinimalSidebarBotPaneSnapshot = {
  readonly entriesByBotKey: ReadonlyMap<string, ReadonlyMap<string, AgentStatusEntry>>
  readonly homePanesByBotKey: ReadonlyMap<string, MinimalSidebarHomePane>
}

const EMPTY_SNAPSHOT: MinimalSidebarBotPaneSnapshot = {
  entriesByBotKey: new Map(),
  homePanesByBotKey: new Map()
}
const getEmptySnapshot = () => EMPTY_SNAPSHOT
const getAppStoreState = (): AppState => useAppStore.getState()
const subscribeAppStore = (listener: () => void) => useAppStore.subscribe(listener)

export function createBotPaneSnapshotSelector(
  bots: readonly Bot[],
  chatsByBotKey: ReadonlyMap<string, readonly BotChatTreeChat[]>
) {
  const descriptors = bots.map((bot) => {
    const botKey = botRefKey(bot)
    const chats = chatsByBotKey.get(botKey)
    const home = findMinimalSidebarHomeChat(chats)
    const homeSessionId = home?.liveSessionId || home?.chatId || bot.chatSessionId
    const sessions = new Set(chats?.map((chat) => chat.liveSessionId || chat.chatId))
    if (homeSessionId) {
      sessions.add(homeSessionId)
    }
    return {
      bot,
      botKey,
      homeSessionId,
      sessions,
      workspaceId: folderWorkspaceKey(bot.folderWorkspaceId)
    }
  })
  let previous = EMPTY_SNAPSHOT
  return (state: AppState): MinimalSidebarBotPaneSnapshot => {
    const entriesByBotKey = new Map<string, ReadonlyMap<string, AgentStatusEntry>>()
    const homePanesByBotKey = new Map<string, MinimalSidebarHomePane>()
    let changed = false
    for (const { bot, botKey, workspaceId, homeSessionId, sessions } of descriptors) {
      const matches = new Map<string, number>()
      for (const tab of state.unifiedTabsByWorktree?.[workspaceId] ?? []) {
        if (
          tab.worktreeId === workspaceId &&
          tab.contentType === 'agent-session' &&
          sessions.has(tab.entityId) &&
          structuredAgentSessionOwnerForTab(state, tab) === bot.hostId
        ) {
          matches.set(tab.entityId, (matches.get(tab.entityId) ?? 0) + 1)
        }
      }
      const entries = new Map<string, AgentStatusEntry>()
      for (const [sessionId, count] of matches) {
        if (count !== 1) {
          continue
        }
        const paneKey = chatPaneKey(sessionId)
        const raw = state.agentStatusByPaneKey.get(paneKey)
        const entry = !raw?.worktreeId || raw.worktreeId === workspaceId ? raw : undefined
        if (entry) {
          entries.set(paneKey, entry)
        }
        if (sessionId === homeSessionId) {
          const unread = Boolean(entry && isMinimalSidebarPaneUnread(state, paneKey))
          const prior = previous.homePanesByBotKey.get(botKey)
          homePanesByBotKey.set(
            botKey,
            prior && prior.paneKey === paneKey && prior.entry === entry && prior.unread === unread
              ? prior
              : { paneKey, entry, unread }
          )
        }
      }
      const prior = previous.entriesByBotKey.get(botKey)
      if (
        prior?.size === entries.size &&
        [...entries].every(([key, entry]) => prior.get(key) === entry)
      ) {
        entriesByBotKey.set(botKey, prior)
      } else {
        changed = true
        entriesByBotKey.set(botKey, entries)
      }
      changed ||= homePanesByBotKey.get(botKey) !== previous.homePanesByBotKey.get(botKey)
    }
    if (changed) {
      previous = { entriesByBotKey, homePanesByBotKey }
    }
    return previous
  }
}

export function useMinimalSidebarBotPaneEntries(
  orderedBots: readonly Bot[],
  chatsByBotKey: ReadonlyMap<string, readonly BotChatTreeChat[]>
): MinimalSidebarBotPaneSnapshot {
  const select = useMemo(
    () => createBotPaneSnapshotSelector(orderedBots, chatsByBotKey),
    [orderedBots, chatsByBotKey]
  )
  const getSnapshot = useCallback(() => select(getAppStoreState()), [select])
  return useSyncExternalStore(subscribeAppStore, getSnapshot, getEmptySnapshot)
}
