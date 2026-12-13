import { describe, expect, it } from 'vitest'
import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type { BotChatTreeChat, BotChatTurnVerdict } from '../../../../shared/bots/bot-chat-tree'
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

  it.each<BotChatTurnVerdict>(['failure', 'interruption'])(
    'preserves real fault %s unread until locally acknowledged on desktop (B4)',
    (turnVerdict) => {
      // Unacknowledged failure keeps host unread without requiring turnDone.
      expect(
        resolveBotChatClientUnread(
          chat({ unread: true, turnVerdict, turnVerdictAt: 3_000 }),
          new Map()
        )
      ).toBe(true)

      // Older ack predating this failure keeps it unread.
      expect(
        resolveBotChatClientUnread(
          chat({ unread: true, turnVerdict, turnVerdictAt: 3_000 }),
          new Map([[chatPaneKey('chat-1'), 2_500]])
        )
      ).toBe(true)

      // Local ack at or after turnVerdictAt clears unread (including /clear liveSessionId).
      expect(
        resolveBotChatClientUnread(
          chat({
            chatId: 'root-1',
            liveSessionId: 'succ-1',
            unread: true,
            turnVerdict,
            turnVerdictAt: 3_000
          }),
          new Map([[chatPaneKey('succ-1'), 3_000]])
        )
      ).toBe(false)

      // Persisted historical failure with host unread: false stays read.
      expect(
        resolveBotChatClientUnread(
          chat({ unread: false, turnVerdict, turnVerdictAt: 3_000 }),
          new Map()
        )
      ).toBe(false)
    }
  )

  it.each<BotChatTurnVerdict>(['cancellation', 'superseded', 'unconfirmed', 'sessionBoundary'])(
    'suppresses unread for non-fault terminal verdict %s',
    (turnVerdict) => {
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
    }
  )
})
