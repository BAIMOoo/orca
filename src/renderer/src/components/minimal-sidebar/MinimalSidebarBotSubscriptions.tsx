import React, { useEffect, useLayoutEffect } from 'react'
import { useBotOwnChatTree } from '@/components/bots/use-bot-chat-tree'
import { useBotItems, type BotItemsRead } from '@/components/bots/items/use-bot-items'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChangeKind } from '../../../../shared/bots/bot-change-scope'
import {
  botChatTurnVerdictSuppressesUnread,
  type BotChatTreeChat
} from '../../../../shared/bots/bot-chat-tree'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { MinimalSidebarBotSummary } from './minimal-sidebar-types'

// Subscribe only to item push notices (zero polling, shared app-wide read store).
export const MINIMAL_SIDEBAR_ITEMS_KINDS: readonly BotChangeKind[] = ['items']

export type MinimalSidebarBotItemsEntry = {
  readonly items: readonly BotItem[]
  readonly seenEventId?: string
  readonly source?: BotItemsRead
}

export type MinimalSidebarLiveBotSnapshot = {
  readonly itemsByBotKey: ReadonlyMap<string, MinimalSidebarBotItemsEntry>
  readonly chatsByBotKey: ReadonlyMap<string, readonly BotChatTreeChat[]>
  readonly workspaceChatsByBotKey: ReadonlyMap<string, Readonly<Record<string, string>>>
  readonly liveChatBotKeys: ReadonlySet<string>
  readonly freshChatBotKeys: ReadonlySet<string>
  readonly liveItemBotKeys: ReadonlySet<string>
}

export type MinimalSidebarLiveBotCache = {
  readonly subscribe: (listener: () => void) => () => void
  readonly getSnapshot: () => MinimalSidebarLiveBotSnapshot
  readonly setItems: (botKey: string, entry: MinimalSidebarBotItemsEntry) => void
  readonly markItemsUnfresh: (botKey: string) => void
  readonly markItemsFolded: (botKey: string) => void
  readonly setChats: (
    botKey: string,
    chats: readonly BotChatTreeChat[],
    fresh?: boolean,
    workspaceChats?: Readonly<Record<string, string>>
  ) => void
  readonly markChatsUnfresh: (botKey: string) => void
  readonly markChatsFolded: (botKey: string) => void
  readonly markChatSeenOptimistic: (botKey: string, chatId: string) => void
}

/** Strips volatile live/unread/alert state when retaining folded chats, preserving non-completion suppression verdicts. */
export function stripLiveBotChatState(chat: BotChatTreeChat): BotChatTreeChat {
  const preserveSuppressedVerdict = botChatTurnVerdictSuppressesUnread(chat.turnVerdict)
  if (
    chat.live === 'idle' &&
    !chat.unread &&
    !chat.unseen &&
    (preserveSuppressedVerdict ||
      (chat.turnVerdict === undefined && chat.turnVerdictAt === undefined)) &&
    chat.running.length === 0 &&
    chat.runningTotal === 0 &&
    chat.failedTotal === 0
  ) {
    return chat
  }
  const { turnVerdict: _turnVerdict, turnVerdictAt: _turnVerdictAt, ...rest } = chat
  return {
    ...(preserveSuppressedVerdict ? chat : rest),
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
  const workspaceChatsByBotKey = new Map<string, Readonly<Record<string, string>>>()
  const liveChatBotKeys = new Set<string>()
  const freshChatBotKeys = new Set<string>()
  const liveItemBotKeys = new Set<string>()
  const listeners = new Set<() => void>()
  let snapshot: MinimalSidebarLiveBotSnapshot = {
    itemsByBotKey: new Map(),
    chatsByBotKey: new Map(),
    workspaceChatsByBotKey: new Map(),
    liveChatBotKeys: new Set(),
    freshChatBotKeys: new Set(),
    liveItemBotKeys: new Set()
  }

  const emit = (): void => {
    snapshot = {
      itemsByBotKey: new Map(itemsByBotKey),
      chatsByBotKey: new Map(chatsByBotKey),
      workspaceChatsByBotKey: new Map(workspaceChatsByBotKey),
      liveChatBotKeys: new Set(liveChatBotKeys),
      freshChatBotKeys: new Set(freshChatBotKeys),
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
        prev.seenEventId === entry.seenEventId &&
        prev.source === entry.source
      ) {
        return
      }
      liveItemBotKeys.add(botKey)
      itemsByBotKey.set(botKey, entry)
      emit()
    },
    markItemsUnfresh: (botKey) => {
      if (liveItemBotKeys.delete(botKey)) {
        emit()
      }
    },
    markItemsFolded: (botKey) => {
      if (liveItemBotKeys.delete(botKey)) {
        emit()
      }
    },
    setChats: (botKey, chats, fresh = true, workspaceChats) => {
      const alreadyLive = liveChatBotKeys.has(botKey)
      const alreadyFresh = freshChatBotKeys.has(botKey)
      const prevWorkspaceChats = workspaceChatsByBotKey.get(botKey)
      if (
        alreadyLive &&
        alreadyFresh === fresh &&
        chatsByBotKey.get(botKey) === chats &&
        prevWorkspaceChats === workspaceChats
      ) {
        return
      }
      liveChatBotKeys.add(botKey)
      if (fresh) {
        freshChatBotKeys.add(botKey)
      } else {
        freshChatBotKeys.delete(botKey)
      }
      chatsByBotKey.set(botKey, chats)
      if (workspaceChats) {
        workspaceChatsByBotKey.set(botKey, workspaceChats)
      }
      emit()
    },
    markChatsUnfresh: (botKey) => {
      // Refresh failure / non-landed state isolates stale yellow/blue by dropping BOTH fresh and live flags (A4).
      const wasFresh = freshChatBotKeys.delete(botKey)
      const wasLive = liveChatBotKeys.delete(botKey)
      if (wasFresh || wasLive) {
        emit()
      }
    },
    markChatsFolded: (botKey) => {
      const wasLive = liveChatBotKeys.delete(botKey)
      const wasFresh = freshChatBotKeys.delete(botKey)
      const cached = chatsByBotKey.get(botKey)
      let changed = wasLive || wasFresh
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
    },
    markChatSeenOptimistic: (botKey, chatId) => {
      const cached = chatsByBotKey.get(botKey)
      if (!cached) {
        return
      }
      let changed = false
      const next = cached.map((chat) => {
        if (chat.chatId !== chatId || (!chat.unread && !chat.unseen)) {
          return chat
        }
        changed = true
        return {
          ...chat,
          unread: false,
          ...(chat.unseen !== undefined ? { unseen: false } : {})
        }
      })
      if (changed) {
        chatsByBotKey.set(botKey, next)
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
  const { read, landed, refreshFailed } = useBotItems(bot, MINIMAL_SIDEBAR_ITEMS_KINDS)
  useEffect(() => {
    // Isolate stale last-good items when refresh fails or read has not yet landed (B15/A4).
    if (read !== null && landed && !refreshFailed) {
      cache.setItems(botKey, {
        items: read.items,
        seenEventId: read.seenEventId,
        source: read
      })
    } else {
      cache.markItemsUnfresh(botKey)
    }
  }, [botKey, cache, landed, read, refreshFailed])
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
    // Wait for a fresh landed read after re-expand before marking chatTree live/fresh (never trust kept pre-fold chats).
    if (tree.state === 'ready' && tree.landed && !tree.refreshFailed) {
      cache.setChats(botKey, tree.chats, !tree.changeUnread, tree.workspaceChats)
    } else {
      cache.markChatsUnfresh(botKey)
    }
  }, [
    botKey,
    cache,
    tree.changeUnread,
    tree.chats,
    tree.landed,
    tree.refreshFailed,
    tree.state,
    tree.workspaceChats
  ])
  useLayoutEffect(
    () => () => {
      cache.markChatsFolded(botKey)
    },
    [botKey, cache]
  )
  return null
}

/**
 * Two-tier per-bot subscriptions:
 * - Lightweight items (`['items']` notices only) for online, non-paused bots in scope (capped by KEPT_ITEM_LISTS)
 *   so collapsed bots keep live working/needs_you item status without remounting on fold/search.
 * - Heavy chat-tree subscriptions strictly for user-expanded bots (`chatSubscribedBotKeys`).
 */
export const MinimalSidebarBotSubscriptions = React.memo(function MinimalSidebarBotSubscriptions({
  bots,
  itemsSubscribedBotKeys,
  chatSubscribedBotKeys,
  cache
}: {
  bots: readonly MinimalSidebarBotSummary[]
  itemsSubscribedBotKeys: ReadonlySet<string>
  chatSubscribedBotKeys: ReadonlySet<string>
  cache: MinimalSidebarLiveBotCache
}): React.JSX.Element {
  return (
    <>
      {bots.map((entry) => {
        const paused = entry.paused ?? entry.bot.paused
        const mountItems = !paused && !entry.offline && itemsSubscribedBotKeys.has(entry.botKey)
        const mountChats = chatSubscribedBotKeys.has(entry.botKey)
        if (!mountItems && !mountChats) {
          return null
        }
        return (
          <React.Fragment key={entry.botKey}>
            {mountItems ? (
              <BotItemsSubscriber bot={entry.bot} botKey={entry.botKey} cache={cache} />
            ) : null}
            {mountChats ? (
              <BotChatsSubscriber bot={entry.bot} botKey={entry.botKey} cache={cache} />
            ) : null}
          </React.Fragment>
        )
      })}
    </>
  )
})
