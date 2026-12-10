// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { MinimalSidebarBotSummary } from './minimal-sidebar-types'

const useBotItemsSpy = vi.fn<(bot: Bot | null) => { read: null }>(() => ({ read: null }))
const useBotOwnChatTreeSpy = vi.fn<(bot: Bot | null) => { state: string; chats: never[] }>(() => ({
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
    fallbackUnread: false,
    active: false
  }
}

describe('MinimalSidebarBotSubscriptions (Invariant 2: zero RPC storm)', () => {
  afterEach(() => {
    cleanup()
    useBotItemsSpy.mockClear()
    useBotOwnChatTreeSpy.mockClear()
  })

  it('never mounts useBotOwnChatTree or useBotItems for collapsed bots with zero listedNeedsOwner', () => {
    const expandedBot = makeSummary('bot-expanded', 'local', 0)
    const needsOwnerBot = makeSummary('bot-needs-owner', 'runtime:mac-mini', 2)
    const collapsedIdleBot = makeSummary('bot-idle-collapsed', 'runtime:sih-d-2114', 0)
    const cache = createMinimalSidebarLiveBotCache()

    render(
      <MinimalSidebarBotSubscriptions
        bots={[expandedBot, needsOwnerBot, collapsedIdleBot]}
        expandedBotKeys={new Set([expandedBot.botKey])}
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
})
