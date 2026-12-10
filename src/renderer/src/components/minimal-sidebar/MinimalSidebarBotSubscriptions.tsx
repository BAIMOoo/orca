import React, { useEffect, useLayoutEffect } from 'react'
import { useBotOwnChatTree } from '@/components/bots/use-bot-chat-tree'
import { useBotItems } from '@/components/bots/items/use-bot-items'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { MinimalSidebarBotSummary } from './minimal-sidebar-types'

export type MinimalSidebarBotItemsEntry = {
  readonly items: readonly BotItem[]
  readonly seenEventId?: string
}

export type MinimalSidebarLiveBotSnapshot = {
  readonly itemsByBotKey: ReadonlyMap<string, MinimalSidebarBotItemsEntry>
  readonly chatsByBotKey: ReadonlyMap<string, readonly BotChatTreeChat[]>
  readonly liveChatBotKeys: ReadonlySet<string>
  readonly liveItemBotKeys: ReadonlySet<string>
}

export type MinimalSidebarLiveBotCache = {
  readonly subscribe: (listener: () => void) => () => void
  readonly getSnapshot: () => MinimalSidebarLiveBotSnapshot
  readonly setItems: (botKey: string, entry: MinimalSidebarBotItemsEntry) => void
  readonly markItemsFolded: (botKey: string) => void
  readonly setChats: (botKey: string, chats: readonly BotChatTreeChat[]) => void
  readonly markChatsFolded: (botKey: string) => void
}

/** Strips volatile live/unread flags when retaining folded chat entries as searchable history. */
export function stripLiveBotChatState(chat: BotChatTreeChat): BotChatTreeChat {
  if (
    chat.live === 'idle' &&
    !chat.unread &&
    !chat.unseen &&
    chat.running.length === 0 &&
    chat.runningTotal === 0 &&
    chat.failedTotal === 0
  ) {
    return chat
  }
  return {
    ...chat,
    live: 'idle',
    unread: false,
    ...(chat.unseen !== undefined ? { unseen: false } : {}),
    running: [],
    runningTotal: 0,
    failedTotal: 0
  }
}

function sanitizeFoldedChats(chats: readonly BotChatTreeChat[]): readonly BotChatTreeChat[] {
  let changed = false
  const next = chats.map((chat) => {
    const stripped = stripLiveBotChatState(chat)
    if (stripped !== chat) {
      changed = true
    }
    return stripped
  })
  return changed ? next : chats
}

export function createMinimalSidebarLiveBotCache(): MinimalSidebarLiveBotCache {
  const itemsByBotKey = new Map<string, MinimalSidebarBotItemsEntry>()
  const chatsByBotKey = new Map<string, readonly BotChatTreeChat[]>()
  const liveChatBotKeys = new Set<string>()
  const liveItemBotKeys = new Set<string>()
  const listeners = new Set<() => void>()
  let snapshot: MinimalSidebarLiveBotSnapshot = {
    itemsByBotKey: new Map(),
    chatsByBotKey: new Map(),
    liveChatBotKeys: new Set(),
    liveItemBotKeys: new Set()
  }

  const emit = (): void => {
    snapshot = {
      itemsByBotKey: new Map(itemsByBotKey),
      chatsByBotKey: new Map(chatsByBotKey),
      liveChatBotKeys: new Set(liveChatBotKeys),
      liveItemBotKeys: new Set(liveItemBotKeys)
    }
    listeners.forEach((listener) => listener())
  }

  return {
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot: () => snapshot,
    setItems: (botKey, entry) => {
      const prev = itemsByBotKey.get(botKey)
      const alreadyLive = liveItemBotKeys.has(botKey)
      if (
        alreadyLive &&
        prev &&
        prev.items === entry.items &&
        prev.seenEventId === entry.seenEventId
      ) {
        return
      }
      liveItemBotKeys.add(botKey)
      itemsByBotKey.set(botKey, entry)
      emit()
    },
    markItemsFolded: (botKey) => {
      if (liveItemBotKeys.delete(botKey)) {
        emit()
      }
    },
    setChats: (botKey, chats) => {
      const alreadyLive = liveChatBotKeys.has(botKey)
      if (alreadyLive && chatsByBotKey.get(botKey) === chats) {
        return
      }
      liveChatBotKeys.add(botKey)
      chatsByBotKey.set(botKey, chats)
      emit()
    },
    markChatsFolded: (botKey) => {
      const wasLive = liveChatBotKeys.delete(botKey)
      const cached = chatsByBotKey.get(botKey)
      let changed = wasLive
      if (cached) {
        const sanitized = sanitizeFoldedChats(cached)
        if (sanitized !== cached) {
          chatsByBotKey.set(botKey, sanitized)
          changed = true
        }
      }
      if (changed) {
        emit()
      }
    }
  }
}

function BotItemsSubscriber({
  bot,
  botKey,
  cache
}: {
  bot: Bot
  botKey: string
  cache: MinimalSidebarLiveBotCache
}): null {
  const { read } = useBotItems(bot)
  useEffect(() => {
    if (read !== null) {
      cache.setItems(botKey, { items: read.items, seenEventId: read.seenEventId })
    }
  }, [botKey, cache, read])
  useLayoutEffect(
    () => () => {
      cache.markItemsFolded(botKey)
    },
    [botKey, cache]
  )
  return null
}

function BotChatsSubscriber({
  bot,
  botKey,
  cache
}: {
  bot: Bot
  botKey: string
  cache: MinimalSidebarLiveBotCache
}): null {
  const tree = useBotOwnChatTree(bot)
  useEffect(() => {
    if (tree.state === 'ready') {
      cache.setChats(botKey, tree.chats)
    }
  }, [botKey, cache, tree.chats, tree.state])
  useLayoutEffect(
    () => () => {
      cache.markChatsFolded(botKey)
    },
    [botKey, cache]
  )
  return null
}

/** Lazily mounts per-bot RPC subscribers only for explicitly expanded bots or bots with listed needs-owner items. */
export const MinimalSidebarBotSubscriptions = React.memo(function MinimalSidebarBotSubscriptions({
  bots,
  subscribedBotKeys,
  cache
}: {
  bots: readonly MinimalSidebarBotSummary[]
  subscribedBotKeys: ReadonlySet<string>
  cache: MinimalSidebarLiveBotCache
}): React.JSX.Element {
  return (
    <>
      {bots.map((entry) => {
        const isSubscribed = subscribedBotKeys.has(entry.botKey)
        const needsItems = isSubscribed || entry.listedNeedsOwner > 0
        if (!needsItems) {
          return null
        }
        return (
          <React.Fragment key={entry.botKey}>
            <BotItemsSubscriber bot={entry.bot} botKey={entry.botKey} cache={cache} />
            {isSubscribed ? (
              <BotChatsSubscriber bot={entry.bot} botKey={entry.botKey} cache={cache} />
            ) : null}
          </React.Fragment>
        )
      })}
    </>
  )
})
