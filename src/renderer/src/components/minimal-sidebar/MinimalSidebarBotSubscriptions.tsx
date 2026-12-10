import React, { useEffect } from 'react'
import { useBotOwnChatTree } from '@/components/bots/use-bot-chat-tree'
import { useBotItems } from '@/components/bots/items/use-bot-items'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { MinimalSidebarBotSummary } from './minimal-sidebar-types'

export type MinimalSidebarLiveBotSnapshot = {
  readonly itemsByBotKey: ReadonlyMap<string, readonly BotItem[]>
  readonly chatsByBotKey: ReadonlyMap<string, readonly BotChatTreeChat[]>
}

export type MinimalSidebarLiveBotCache = {
  readonly subscribe: (listener: () => void) => () => void
  readonly getSnapshot: () => MinimalSidebarLiveBotSnapshot
  readonly setItems: (botKey: string, items: readonly BotItem[]) => void
  readonly deleteItems: (botKey: string) => void
  readonly setChats: (botKey: string, chats: readonly BotChatTreeChat[]) => void
  readonly deleteChats: (botKey: string) => void
}

const EMPTY_ITEMS: readonly BotItem[] = []

export function createMinimalSidebarLiveBotCache(): MinimalSidebarLiveBotCache {
  const itemsByBotKey = new Map<string, readonly BotItem[]>()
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
    setItems: (botKey, items) => {
      if (itemsByBotKey.get(botKey) === items) {
        return
      }
      itemsByBotKey.set(botKey, items)
      emit()
    },
    deleteItems: (botKey) => {
      if (!itemsByBotKey.delete(botKey)) {
        return
      }
      emit()
    },
    setChats: (botKey, chats) => {
      if (chatsByBotKey.get(botKey) === chats) {
        return
      }
      chatsByBotKey.set(botKey, chats)
      emit()
    },
    deleteChats: (botKey) => {
      if (!chatsByBotKey.delete(botKey)) {
        return
      }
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
  const items = read?.items ?? EMPTY_ITEMS
  useEffect(() => {
    cache.setItems(botKey, items)
    return () => {
      cache.deleteItems(botKey)
    }
  }, [botKey, cache, items])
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
    return () => {
      cache.deleteChats(botKey)
    }
  }, [botKey, cache, tree.chats, tree.state])
  return null
}

/** Lazily mounts per-bot RPC subscribers only for expanded bots or bots with listed needs-owner items. */
export const MinimalSidebarBotSubscriptions = React.memo(function MinimalSidebarBotSubscriptions({
  bots,
  expandedBotKeys,
  cache
}: {
  bots: readonly MinimalSidebarBotSummary[]
  expandedBotKeys: ReadonlySet<string>
  cache: MinimalSidebarLiveBotCache
}): React.JSX.Element {
  return (
    <>
      {bots.map((entry) => {
        const isExpanded = expandedBotKeys.has(entry.botKey)
        const needsItems = isExpanded || entry.listedNeedsOwner > 0
        if (!needsItems && !isExpanded) {
          return null
        }
        return (
          <React.Fragment key={entry.botKey}>
            {needsItems ? (
              <BotItemsSubscriber bot={entry.bot} botKey={entry.botKey} cache={cache} />
            ) : null}
            {isExpanded ? (
              <BotChatsSubscriber bot={entry.bot} botKey={entry.botKey} cache={cache} />
            ) : null}
          </React.Fragment>
        )
      })}
    </>
  )
})
