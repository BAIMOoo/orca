import React, { useEffect } from 'react'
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
}

export type MinimalSidebarLiveBotCache = {
  readonly subscribe: (listener: () => void) => () => void
  readonly getSnapshot: () => MinimalSidebarLiveBotSnapshot
  readonly setItems: (botKey: string, entry: MinimalSidebarBotItemsEntry) => void
  readonly setChats: (botKey: string, chats: readonly BotChatTreeChat[]) => void
}

export function createMinimalSidebarLiveBotCache(): MinimalSidebarLiveBotCache {
  const itemsByBotKey = new Map<string, MinimalSidebarBotItemsEntry>()
  const chatsByBotKey = new Map<string, readonly BotChatTreeChat[]>()
  const listeners = new Set<() => void>()
  let snapshot: MinimalSidebarLiveBotSnapshot = {
    itemsByBotKey: new Map(),
    chatsByBotKey: new Map()
  }

  const emit = (): void => {
    snapshot = {
      itemsByBotKey: new Map(itemsByBotKey),
      chatsByBotKey: new Map(chatsByBotKey)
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
      if (prev && prev.items === entry.items && prev.seenEventId === entry.seenEventId) {
        return
      }
      itemsByBotKey.set(botKey, entry)
      emit()
    },
    setChats: (botKey, chats) => {
      if (chatsByBotKey.get(botKey) === chats) {
        return
      }
      chatsByBotKey.set(botKey, chats)
      emit()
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
    if (tree.state !== 'loading') {
      cache.setChats(botKey, tree.chats)
    }
  }, [botKey, cache, tree.chats, tree.state])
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
