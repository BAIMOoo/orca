// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChangeKind } from '../../../../shared/bots/bot-change-scope'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { MinimalSidebarBotSummary } from './minimal-sidebar-types'

const useBotItemsSpy = vi.fn<
  (
    bot: Bot | null,
    kinds?: readonly BotChangeKind[]
  ) => { read: { items: readonly BotItem[]; seenEventId: string } | null }
>(() => ({ read: null }))
const useBotOwnChatTreeSpy = vi.fn<
  (bot: Bot | null) => { state: string; chats: readonly BotChatTreeChat[] }
>(() => ({
  state: 'ready',
  chats: []
}))

vi.mock('@/components/bots/items/use-bot-items', () => ({
  KEPT_ITEM_LISTS: 20,
  useBotItems: (bot: Bot | null, kinds?: readonly BotChangeKind[]) => useBotItemsSpy(bot, kinds)
}))

vi.mock('@/components/bots/use-bot-chat-tree', () => ({
  useBotOwnChatTree: (bot: Bot | null) => useBotOwnChatTreeSpy(bot)
}))

import {
  resolveMinimalSidebarItemSubscribedBotKeys,
  resolveMinimalSidebarSubscribedBotKeys
} from './minimal-sidebar-bot-groups'
import {
  createMinimalSidebarLiveBotCache,
  MINIMAL_SIDEBAR_ITEMS_KINDS,
  MinimalSidebarBotSubscriptions
} from './MinimalSidebarBotSubscriptions'

function makeSummary(
  id: string,
  hostId: ExecutionHostId,
  listedNeedsOwner: number,
  overrides: Partial<MinimalSidebarBotSummary> & { readonly botPaused?: boolean } = {}
): MinimalSidebarBotSummary {
  const paused = overrides.paused ?? overrides.botPaused ?? false
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal bot fixture for RPC-storm invariant test.
  const bot = { id, name: id, hostId, folderWorkspaceId: `fw-${id}`, paused } as unknown as Bot
  return {
    botKey: botRefKey(bot),
    bot,
    name: id,
    hostId,
    hostLabel: hostId,
    offline: overrides.offline ?? false,
    paused,
    sidebarIndex: overrides.sidebarIndex ?? 0,
    listedNeedsOwner,
    fallbackStatus: 'idle',
    homeStatus: 'idle',
    fallbackUnread: false,
    active: false,
    ...overrides
  }
}

describe('MinimalSidebarBotSubscriptions (Two-tier subscriptions + Req 5 & Req 7)', () => {
  afterEach(() => {
    cleanup()
    useBotItemsSpy.mockReset()
    useBotItemsSpy.mockReturnValue({ read: null })
    useBotOwnChatTreeSpy.mockReset()
    useBotOwnChatTreeSpy.mockReturnValue({ state: 'ready', chats: [] })
  })

  it('mounts lightweight ["items"] subscription for collapsed online bots while keeping chatTree strictly lazy (Req 7)', () => {
    const doutaBot = makeSummary('douta2-cto', 'local', 0, { sidebarIndex: 0 })
    const expandedBot = makeSummary('bot-expanded', 'local', 0, { sidebarIndex: 1 })
    const pausedBot = makeSummary('bot-paused', 'local', 0, { sidebarIndex: 2, paused: true })
    const offlineBot = makeSummary('bot-offline', 'runtime:offline', 0, {
      sidebarIndex: 3,
      offline: true
    })
    const bots = [doutaBot, expandedBot, pausedBot, offlineBot]
    const itemsSubscribedBotKeys = resolveMinimalSidebarItemSubscribedBotKeys(bots)
    const chatSubscribedBotKeys = new Set([expandedBot.botKey])
    const cache = createMinimalSidebarLiveBotCache()

    const { rerender } = render(
      <MinimalSidebarBotSubscriptions
        bots={bots}
        itemsSubscribedBotKeys={itemsSubscribedBotKeys}
        chatSubscribedBotKeys={chatSubscribedBotKeys}
        cache={cache}
      />
    )

    expect(useBotItemsSpy.mock.calls.map(([bot, kinds]) => [bot?.id, kinds])).toEqual([
      ['douta2-cto', MINIMAL_SIDEBAR_ITEMS_KINDS],
      ['bot-expanded', MINIMAL_SIDEBAR_ITEMS_KINDS]
    ])
    expect(useBotOwnChatTreeSpy.mock.calls.map(([bot]) => bot?.id)).toEqual(['bot-expanded'])
    expect(useBotItemsSpy.mock.calls.map(([bot]) => bot?.id)).not.toContain('bot-paused')
    expect(useBotItemsSpy.mock.calls.map(([bot]) => bot?.id)).not.toContain('bot-offline')

    // Expanding and re-collapsing douta2-cto only toggles chatTree and never unmounts its items subscription.
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal working BotItem fixture.
    const workingItem = { uid: 'item-231', number: 231, status: 'working' } as unknown as BotItem
    useBotItemsSpy.mockImplementation((bot) =>
      bot?.id === 'douta2-cto'
        ? { read: { items: [workingItem], seenEventId: 'e1' } }
        : { read: null }
    )
    useBotItemsSpy.mockClear()
    useBotOwnChatTreeSpy.mockClear()

    rerender(
      <MinimalSidebarBotSubscriptions
        bots={bots}
        itemsSubscribedBotKeys={itemsSubscribedBotKeys}
        chatSubscribedBotKeys={new Set([expandedBot.botKey, doutaBot.botKey])}
        cache={cache}
      />
    )
    expect(cache.getSnapshot().liveItemBotKeys.has(doutaBot.botKey)).toBe(true)
    expect(useBotOwnChatTreeSpy.mock.calls.map(([bot]) => bot?.id)).toContain('douta2-cto')

    rerender(
      <MinimalSidebarBotSubscriptions
        bots={bots}
        itemsSubscribedBotKeys={itemsSubscribedBotKeys}
        chatSubscribedBotKeys={new Set([expandedBot.botKey])}
        cache={cache}
      />
    )
    // After re-collapsing, liveItemBotKeys stays true so working item status never flickers back to idle.
    expect(cache.getSnapshot().liveItemBotKeys.has(doutaBot.botKey)).toBe(true)
    expect(cache.getSnapshot().itemsByBotKey.get(doutaBot.botKey)?.items).toEqual([workingItem])
  })

  it('caps lightweight items subscriptions at KEPT_ITEM_LISTS (20) and blocks collapsed inactive bots from chatTree (Req 5 + Req 7)', () => {
    const bots = Array.from({ length: 24 }, (_, index) =>
      makeSummary(`bot-${index}`, 'local', 0, { sidebarIndex: index })
    )
    const itemKeys = resolveMinimalSidebarItemSubscribedBotKeys(bots)
    expect(itemKeys.size).toBe(20)
    expect(itemKeys.has(bots[0]!.botKey)).toBe(true)
    expect(itemKeys.has(bots[19]!.botKey)).toBe(true)
    expect(itemKeys.has(bots[20]!.botKey)).toBe(false)

    // Even if an inactive bot was previously expanded in prefs, collapsing the Inactive Bots drawer excludes it from chatTree.
    const inactiveKey = bots[2]!.botKey
    const activeKey = bots[0]!.botKey
    const collapsedKeys = resolveMinimalSidebarSubscribedBotKeys({
      botsInDeviceScope: bots.slice(0, 4),
      inactiveBotKeys: new Set([inactiveKey]),
      inactiveDrawerOpen: false,
      folds: {
        needs: true,
        done: true,
        working: false,
        archive: false,
        inactiveBots: false,
        openBotKeys: { [activeKey]: true, [inactiveKey]: true },
        hasExplicitBotFolds: true
      },
      defaultOpenBotKey: activeKey
    })
    expect(collapsedKeys.has(activeKey)).toBe(true)
    expect(collapsedKeys.has(inactiveKey)).toBe(false)

    const openedKeys = resolveMinimalSidebarSubscribedBotKeys({
      botsInDeviceScope: bots.slice(0, 4),
      inactiveBotKeys: new Set([inactiveKey]),
      inactiveDrawerOpen: true,
      folds: {
        needs: true,
        done: true,
        working: false,
        archive: false,
        inactiveBots: true,
        openBotKeys: { [activeKey]: true, [inactiveKey]: true },
        hasExplicitBotFolds: true
      },
      defaultOpenBotKey: activeKey
    })
    expect(openedKeys.has(inactiveKey)).toBe(true)
  })

  it('tracks live chat subscriptions, strips stale flags on fold, and supports markChatSeenOptimistic', () => {
    const bot = makeSummary('bot-live', 'local', 0)
    const activeChat: BotChatTreeChat = {
      chatId: 'topic-urgent',
      title: 'Deploy approval',
      origin: 'side',
      live: 'idle',
      lastActiveAt: 1_500,
      unread: true,
      unseen: true,
      closed: false,
      running: [],
      runningTotal: 0,
      finished: [],
      finishedTotal: 0,
      failedTotal: 0
    }
    useBotOwnChatTreeSpy.mockReturnValue({ state: 'ready', chats: [activeChat] })

    const cache = createMinimalSidebarLiveBotCache()
    const listener = vi.fn()
    const unsub = cache.subscribe(listener)

    const { rerender } = render(
      <MinimalSidebarBotSubscriptions
        bots={[bot]}
        itemsSubscribedBotKeys={new Set([bot.botKey])}
        chatSubscribedBotKeys={new Set([bot.botKey])}
        cache={cache}
      />
    )

    expect(cache.getSnapshot().liveChatBotKeys.has(bot.botKey)).toBe(true)
    listener.mockClear()
    cache.markChatSeenOptimistic(bot.botKey, 'topic-urgent')
    expect(listener).toHaveBeenCalledTimes(1)
    expect(cache.getSnapshot().chatsByBotKey.get(bot.botKey)?.[0]).toMatchObject({
      chatId: 'topic-urgent',
      unread: false,
      unseen: false
    })

    // Folding unmounts BotChatsSubscriber: liveChatBotKeys clears while cache retains history.
    rerender(
      <MinimalSidebarBotSubscriptions
        bots={[bot]}
        itemsSubscribedBotKeys={new Set([bot.botKey])}
        chatSubscribedBotKeys={new Set()}
        cache={cache}
      />
    )
    expect(cache.getSnapshot().liveChatBotKeys.has(bot.botKey)).toBe(false)
    expect(cache.getSnapshot().chatsByBotKey.get(bot.botKey)?.[0]?.chatId).toBe('topic-urgent')
    unsub()
  })
})
