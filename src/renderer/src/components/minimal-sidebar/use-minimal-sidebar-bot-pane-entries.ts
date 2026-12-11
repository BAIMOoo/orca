import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import { botRefKey } from '@/lib/bot-hosts'
import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'

export type MinimalSidebarBotPaneSnapshot = {
  readonly agentEntryByPaneKey: ReadonlyMap<string, AgentStatusEntry>
  readonly siblingChatHomeKeys: ReadonlySet<string>
}

const EMPTY_SNAPSHOT: MinimalSidebarBotPaneSnapshot = {
  agentEntryByPaneKey: new Map(),
  siblingChatHomeKeys: new Set()
}
const subscribeToNothing = (): (() => void) => () => {}
const getEmptySnapshot = (): MinimalSidebarBotPaneSnapshot => EMPTY_SNAPSHOT
const getAppStoreState = (): AppState => useAppStore.getState()
const subscribeAppStore = (listener: () => void): (() => void) => useAppStore.subscribe(listener)

function mapsShallowEqual(
  left: ReadonlyMap<string, AgentStatusEntry>,
  right: ReadonlyMap<string, AgentStatusEntry>
): boolean {
  if (left.size !== right.size) {
    return false
  }
  for (const [key, value] of left) {
    if (right.get(key) !== value) {
      return false
    }
  }
  return true
}

function setsShallowEqual(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left.size !== right.size) {
    return false
  }
  for (const value of left) {
    if (!right.has(value)) {
      return false
    }
  }
  return true
}

function createBotPaneSnapshotSelector(
  paneKeys: readonly string[],
  botHomeDescriptors: readonly {
    readonly botKey: string
    readonly homeWorkspaceId: string
    readonly chatSessionId: string | null | undefined
  }[]
) {
  let previous: MinimalSidebarBotPaneSnapshot = EMPTY_SNAPSHOT
  return (state: AppState): MinimalSidebarBotPaneSnapshot => {
    const nextEntries = new Map<string, AgentStatusEntry>()
    for (const paneKey of paneKeys) {
      const entry = state.agentStatusByPaneKey.get(paneKey)
      if (entry) {
        nextEntries.set(paneKey, entry)
      }
    }
    const nextSiblingHomes = new Set<string>()
    for (const desc of botHomeDescriptors) {
      const tabs = state.unifiedTabsByWorktree?.[desc.homeWorkspaceId]
      if (!tabs || tabs.length === 0) {
        continue
      }
      const hasSiblingChat = tabs.some(
        (tab) =>
          tab.contentType === 'agent-session' &&
          (!desc.chatSessionId || tab.entityId !== desc.chatSessionId)
      )
      if (hasSiblingChat) {
        nextSiblingHomes.add(desc.botKey)
      }
    }
    if (
      mapsShallowEqual(previous.agentEntryByPaneKey, nextEntries) &&
      setsShallowEqual(previous.siblingChatHomeKeys, nextSiblingHomes)
    ) {
      return previous
    }
    previous = {
      agentEntryByPaneKey: nextEntries,
      siblingChatHomeKeys: nextSiblingHomes
    }
    return previous
  }
}

/**
 * Keyed-only subscription reading authoritative local `AgentStatusEntry` records for loaded Bot chats
 * and Bot Home panes so local failures/Stops are preserved without whole-map selectors (B14).
 */
export function useMinimalSidebarBotPaneEntries(
  orderedBots: readonly Bot[],
  chatsByBotKey: ReadonlyMap<string, readonly BotChatTreeChat[]>
): MinimalSidebarBotPaneSnapshot {
  const { paneKeys, botHomeDescriptors } = useMemo(() => {
    const keySet = new Set<string>()
    const descriptors: {
      readonly botKey: string
      readonly homeWorkspaceId: string
      readonly chatSessionId: string | null | undefined
    }[] = []
    for (const bot of orderedBots) {
      const botKey = botRefKey(bot)
      descriptors.push({
        botKey,
        homeWorkspaceId: folderWorkspaceKey(bot.folderWorkspaceId),
        chatSessionId: bot.chatSessionId
      })
      if (bot.chatSessionId) {
        keySet.add(chatPaneKey(bot.chatSessionId))
      }
      const chats = chatsByBotKey.get(botKey)
      if (chats) {
        for (const chat of chats) {
          if (chat.turnDone?.paneKey) {
            keySet.add(chat.turnDone.paneKey)
          }
          if (chat.liveSessionId) {
            keySet.add(chatPaneKey(chat.liveSessionId))
          }
          keySet.add(chatPaneKey(chat.chatId))
        }
      }
    }
    return { paneKeys: [...keySet], botHomeDescriptors: descriptors }
  }, [orderedBots, chatsByBotKey])

  const active = paneKeys.length > 0 || botHomeDescriptors.length > 0
  const select = useMemo(
    () => (active ? createBotPaneSnapshotSelector(paneKeys, botHomeDescriptors) : null),
    [active, botHomeDescriptors, paneKeys]
  )
  const getSnapshot = useCallback(
    () => (select ? select(getAppStoreState()) : EMPTY_SNAPSHOT),
    [select]
  )
  return useSyncExternalStore(
    active ? subscribeAppStore : subscribeToNothing,
    getSnapshot,
    getEmptySnapshot
  )
}
