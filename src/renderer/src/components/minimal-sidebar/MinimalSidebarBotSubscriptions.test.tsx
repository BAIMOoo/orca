// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { MinimalSidebarBotSummary } from './minimal-sidebar-types'

const useBotItemsSpy = vi.fn<
  (bot: Bot | null) => { read: { items: readonly BotItem[]; seenEventId: string } | null }
>(() => ({ read: null }))
const useBotOwnChatTreeSpy = vi.fn<
  (bot: Bot | null) => { state: string; chats: readonly BotChatTreeChat[] }
>(() => ({
  state: 'ready',
  chats: []
}))

vi.mock('@/components/bots/items/use-bot-items', () => ({
  useBotItems: (bot: Bot | null) => useBotItemsSpy(bot)
}))

vi.mock('@/components/bots/use-bot-chat-tree', () => ({
  useBotOwnChatTree: (bot: Bot | null) => useBotOwnChatTreeSpy(bot)
}))

import {
  createMinimalSidebarLiveBotCache,
  MinimalSidebarBotSubscriptions
} from './MinimalSidebarBotSubscriptions'

function makeSummary(
  id: string,
  hostId: ExecutionHostId,
  listedNeedsOwner: number
): MinimalSidebarBotSummary {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal bot fixture for RPC-storm invariant test.
  const bot = { id, name: id, hostId, folderWorkspaceId: `fw-${id}` } as unknown as Bot
  return {
    botKey: botRefKey(bot),
    bot,
    name: id,
    hostId,
    hostLabel: hostId,
    offline: false,
    sidebarIndex: 0,
    listedNeedsOwner,
    fallbackStatus: 'idle',
    homeStatus: 'idle',
    fallbackUnread: false,
    active: false
  }
}

describe('MinimalSidebarBotSubscriptions (Invariant 2 + B1/B2)', () => {
  afterEach(() => {
    cleanup()
    useBotItemsSpy.mockReset()
    useBotItemsSpy.mockReturnValue({ read: null })
    useBotOwnChatTreeSpy.mockReset()
    useBotOwnChatTreeSpy.mockReturnValue({ state: 'ready', chats: [] })
  })

  it('never mounts useBotOwnChatTree or useBotItems for collapsed bots with zero listedNeedsOwner', () => {
    const expandedBot = makeSummary('bot-expanded', 'local', 0)
    const needsOwnerBot = makeSummary('bot-needs-owner', 'runtime:mac-mini', 2)
    const collapsedIdleBot = makeSummary('bot-idle-collapsed', 'runtime:sih-d-2114', 0)
    const cache = createMinimalSidebarLiveBotCache()

    render(
      <MinimalSidebarBotSubscriptions
        bots={[expandedBot, needsOwnerBot, collapsedIdleBot]}
        subscribedBotKeys={new Set([expandedBot.botKey])}
        cache={cache}
      />
    )

    const itemBotIds = useBotItemsSpy.mock.calls.map(([bot]) => bot?.id)
    const chatBotIds = useBotOwnChatTreeSpy.mock.calls.map(([bot]) => bot?.id)

    expect(itemBotIds).toEqual(['bot-expanded', 'bot-needs-owner'])
    expect(chatBotIds).toEqual(['bot-expanded'])
    expect(itemBotIds).not.toContain('bot-idle-collapsed')
    expect(chatBotIds).not.toContain('bot-idle-collapsed')
    expect(chatBotIds).not.toContain('bot-needs-owner')
  })

  it('retains already-read chats and items in cache after a bot folds instead of wiping them (B2)', () => {
    const expandedBot = makeSummary('bot-foldable', 'local', 0)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal item fixture verifying cache retention.
    const item = {
      uid: 'item-1',
      number: 1,
      title: 'Review PR',
      status: 'needs_you'
    } as unknown as BotItem
    const chat: BotChatTreeChat = {
      chatId: 'topic-1',
      title: 'Release checklist',
      origin: 'side',
      live: 'idle',
      lastActiveAt: 1000,
      unread: false,
      closed: false,
      running: [],
      runningTotal: 0,
      finished: [],
      finishedTotal: 0,
      failedTotal: 0
    }
    useBotItemsSpy.mockReturnValue({ read: { items: [item], seenEventId: 'e10' } })
    useBotOwnChatTreeSpy.mockReturnValue({ state: 'ready', chats: [chat] })

    const cache = createMinimalSidebarLiveBotCache()
    const { rerender } = render(
      <MinimalSidebarBotSubscriptions
        bots={[expandedBot]}
        subscribedBotKeys={new Set([expandedBot.botKey])}
        cache={cache}
      />
    )

    expect(cache.getSnapshot().itemsByBotKey.get(expandedBot.botKey)).toEqual({
      items: [item],
      seenEventId: 'e10'
    })
    expect(cache.getSnapshot().chatsByBotKey.get(expandedBot.botKey)).toEqual([chat])

    // Folding the bot unmounts its subscribers, but previously read data stays cached for instant search & re-expand.
    rerender(
      <MinimalSidebarBotSubscriptions
        bots={[expandedBot]}
        subscribedBotKeys={new Set()}
        cache={cache}
      />
    )

    expect(cache.getSnapshot().itemsByBotKey.get(expandedBot.botKey)).toEqual({
      items: [item],
      seenEventId: 'e10'
    })
    expect(cache.getSnapshot().chatsByBotKey.get(expandedBot.botKey)).toEqual([chat])
  })

  it('bounds subscriptions across 12 bots strictly to subscribedBotKeys plus listedNeedsOwner > 0 (B1)', () => {
    const bots = Array.from({ length: 12 }, (_, index) =>
      makeSummary(`bot-${index}`, index % 2 === 0 ? 'local' : 'runtime:mac-mini', 0)
    )
    const cache = createMinimalSidebarLiveBotCache()

    render(
      <MinimalSidebarBotSubscriptions
        bots={bots}
        subscribedBotKeys={new Set([bots[0]!.botKey])}
        cache={cache}
      />
    )

    expect(useBotItemsSpy).toHaveBeenCalledTimes(1)
    expect(useBotOwnChatTreeSpy).toHaveBeenCalledTimes(1)
  })

  it('tracks live chat/item subscriptions and strips stale live/unread flags on fold (N1)', () => {
    const bot = makeSummary('bot-live', 'local', 0)
    const activeChat: BotChatTreeChat = {
      chatId: 'topic-urgent',
      title: 'Deploy approval',
      origin: 'side',
      live: 'needs-you',
      lastActiveAt: 1_500,
      unread: true,
      unseen: true,
      closed: false,
      running: [{ key: 'w1', title: 'Worker', state: 'needs-you', startedAt: 1_400 }],
      runningTotal: 1,
      finished: [],
      finishedTotal: 0,
      failedTotal: 1
    }
    useBotOwnChatTreeSpy.mockReturnValue({ state: 'ready', chats: [activeChat] })

    const cache = createMinimalSidebarLiveBotCache()
    const { rerender } = render(
      <MinimalSidebarBotSubscriptions
        bots={[bot]}
        subscribedBotKeys={new Set([bot.botKey])}
        cache={cache}
      />
    )

    expect(cache.getSnapshot().liveChatBotKeys.has(bot.botKey)).toBe(true)
    expect(cache.getSnapshot().chatsByBotKey.get(bot.botKey)?.[0]?.live).toBe('needs-you')

    // Folding unmounts BotChatsSubscriber: live flag clears and cached entry becomes silent history.
    rerender(
      <MinimalSidebarBotSubscriptions bots={[bot]} subscribedBotKeys={new Set()} cache={cache} />
    )

    expect(cache.getSnapshot().liveChatBotKeys.has(bot.botKey)).toBe(false)
    expect(cache.getSnapshot().chatsByBotKey.get(bot.botKey)).toEqual([
      {
        ...activeChat,
        live: 'idle',
        unread: false,
        unseen: false,
        running: [],
        runningTotal: 0,
        failedTotal: 0
      }
    ])

    // Re-expanding while loading keeps liveChatBotKeys false until fresh ready data lands.
    useBotOwnChatTreeSpy.mockReturnValue({ state: 'loading', chats: [] })
    rerender(
      <MinimalSidebarBotSubscriptions
        bots={[bot]}
        subscribedBotKeys={new Set([bot.botKey])}
        cache={cache}
      />
    )
    expect(cache.getSnapshot().liveChatBotKeys.has(bot.botKey)).toBe(false)

    const refreshedChat: BotChatTreeChat = {
      ...activeChat,
      live: 'idle',
      unread: false,
      unseen: false,
      running: [],
      runningTotal: 0,
      failedTotal: 0
    }
    useBotOwnChatTreeSpy.mockReturnValue({ state: 'ready', chats: [refreshedChat] })
    rerender(
      <MinimalSidebarBotSubscriptions
        bots={[bot]}
        subscribedBotKeys={new Set([bot.botKey])}
        cache={cache}
      />
    )
    expect(cache.getSnapshot().liveChatBotKeys.has(bot.botKey)).toBe(true)
    expect(cache.getSnapshot().chatsByBotKey.get(bot.botKey)).toEqual([refreshedChat])
  })
})
