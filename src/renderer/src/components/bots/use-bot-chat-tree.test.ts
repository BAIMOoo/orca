import { describe, expect, it } from 'vitest'
import {
  botOwnChatTree,
  type BotChatTreeChat,
  type BotChatTurnVerdict
} from '../../../../shared/bots/bot-chat-tree'
import { resolveBotChatClientUnread } from './use-bot-chat-tree'

function chat(overrides: Partial<BotChatTreeChat> = {}): BotChatTreeChat {
  return {
    chatId: 'chat-1',
    title: 'Topic',
    origin: 'side',
    live: 'idle',
    lastActiveAt: 1_000,
    unread: false,
    closed: false,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0,
    ...overrides
  }
}

describe('resolveBotChatClientUnread', () => {
  it('stays 100% backward compatible when older hosts omit turnVerdict', () => {
    const ackOf = new Map<string, number>([['chat:chat-1', 1_500]])
    expect(
      resolveBotChatClientUnread(
        chat({ unread: false, turnDone: { paneKey: 'chat:chat-1', at: 2_000 } }),
        ackOf
      )
    ).toBe(true)
    expect(
      resolveBotChatClientUnread(
        chat({ unread: true, turnDone: { paneKey: 'chat:chat-1', at: 1_500 } }),
        ackOf
      )
    ).toBe(false)
    expect(resolveBotChatClientUnread(chat({ unread: true }), ackOf)).toBe(true)
    expect(resolveBotChatClientUnread(chat({ unread: false }), ackOf)).toBe(false)
  })

  it('uses client acks against turnDone for explicit success verdicts', () => {
    const ackOf = new Map<string, number>([['chat:chat-1', 2_000]])
    expect(
      resolveBotChatClientUnread(
        chat({
          turnVerdict: 'success',
          turnVerdictAt: 2_500,
          turnDone: { paneKey: 'chat:chat-1', at: 2_500 }
        }),
        ackOf
      )
    ).toBe(true)
    expect(
      resolveBotChatClientUnread(
        chat({
          turnVerdict: 'success',
          turnVerdictAt: 2_000,
          turnDone: { paneKey: 'chat:chat-1', at: 2_000 }
        }),
        ackOf
      )
    ).toBe(false)
  })

  it.each<BotChatTurnVerdict>([
    'failure',
    'interruption',
    'cancellation',
    'superseded',
    'unconfirmed',
    'sessionBoundary'
  ])('never marks non-success terminal verdict %s as completion unread', (turnVerdict) => {
    const ackOf = new Map<string, number>()
    expect(
      resolveBotChatClientUnread(
        chat({
          unread: true,
          turnVerdict,
          turnVerdictAt: 3_000,
          turnDone: { paneKey: 'chat:chat-1', at: 3_000 }
        }),
        ackOf
      )
    ).toBe(false)
  })
})

describe('botOwnChatTree', () => {
  it('preserves Home Chat turnVerdict and turnVerdictAt when folding group room sessions', () => {
    const home = chat({
      chatId: 'home-1',
      origin: 'home',
      turnVerdict: 'failure',
      turnVerdictAt: 4_000
    })
    const room = chat({
      chatId: 'bot-group-member-group-1-bot-1',
      origin: 'side',
      finishedTotal: 1,
      failedTotal: 0,
      finished: [
        {
          key: 'worker:w1',
          title: 'worker',
          state: 'done',
          startedAt: 1_000,
          settledAt: 2_000
        }
      ]
    })
    const owned = botOwnChatTree({ chats: [home, room], workspaceChats: {} })
    expect(owned.chats).toHaveLength(1)
    expect(owned.chats[0]).toMatchObject({
      chatId: 'home-1',
      turnVerdict: 'failure',
      turnVerdictAt: 4_000,
      finishedTotal: 1
    })
  })
})
