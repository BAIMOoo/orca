// @vitest-environment happy-dom
import { render } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { makeBot } from '@/components/automations/automations-page-fixtures'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import {
  createMinimalSidebarLiveBotCache,
  MinimalSidebarBotSubscriptions
} from './MinimalSidebarBotSubscriptions'
import type { MinimalSidebarBotSummary } from './minimal-sidebar-types'

const useBotItems = vi.fn()
const useBotOwnChatTree = vi.fn()
vi.mock('@/components/bots/items/use-bot-items', () => ({ useBotItems: () => useBotItems() }))
vi.mock('@/components/bots/use-bot-chat-tree', () => ({
  useBotOwnChatTree: () => useBotOwnChatTree()
}))

it('revokes stale Bot cache authority on fold, pending reads, and failed refreshes', () => {
  const bot = makeBot({ id: 'bot', hostId: 'local' })
  const key = 'local\u0000bot'
  const bots: MinimalSidebarBotSummary[] = [
    {
      botKey: key,
      bot,
      name: bot.name,
      hostId: 'local',
      hostLabel: 'Local',
      offline: false,
      sidebarIndex: 0,
      listedNeedsOwner: 0,
      fallbackStatus: 'idle',
      homeStatus: 'idle',
      fallbackUnread: false,
      active: false
    }
  ]
  const topic: BotChatTreeChat = {
    chatId: 'topic',
    title: 'Topic',
    origin: 'side',
    live: 'replying',
    lastActiveAt: 1_000,
    unread: true,
    unseen: true,
    closed: false,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0
  }
  const tree = {
    state: 'ready',
    chats: [topic],
    changeUnread: false,
    landed: true,
    refreshFailed: false
  }
  const items = { read: { items: [] }, landed: true, refreshFailed: false }
  useBotOwnChatTree.mockReturnValue(tree)
  useBotItems.mockReturnValue(items)

  const cache = createMinimalSidebarLiveBotCache()
  const view = (open: boolean) => (
    <MinimalSidebarBotSubscriptions
      bots={bots}
      itemsSubscribedBotKeys={new Set([key])}
      chatSubscribedBotKeys={new Set(open ? [key] : [])}
      cache={cache}
    />
  )
  const { rerender } = render(view(true))
  const authority = () => {
    const snap = cache.getSnapshot()
    return [
      snap.freshChatBotKeys.has(key),
      snap.liveChatBotKeys.has(key),
      snap.liveItemBotKeys.has(key)
    ]
  }
  expect(authority()).toEqual([true, true, true])
  cache.markChatSeenOptimistic(key, 'topic')
  expect(cache.getSnapshot().chatsByBotKey.get(key)?.[0]).toMatchObject({
    chatId: 'topic',
    unread: false,
    unseen: false,
    live: 'replying'
  })

  rerender(view(false))
  expect(authority()).toEqual([false, false, true])
  expect(cache.getSnapshot().chatsByBotKey.get(key)?.[0]).toMatchObject({
    chatId: 'topic',
    unread: false,
    unseen: false,
    live: 'idle'
  })

  useBotOwnChatTree.mockReturnValue({ ...tree, landed: false })
  rerender(view(true))
  expect(authority()).toEqual([false, false, true])

  useBotOwnChatTree.mockReturnValue(tree)
  rerender(view(true))
  expect(authority()).toEqual([true, true, true])

  useBotOwnChatTree.mockReturnValue({ ...tree, refreshFailed: true })
  useBotItems.mockReturnValue({ ...items, refreshFailed: true })
  rerender(view(true))
  expect(authority()).toEqual([false, false, false])
})
