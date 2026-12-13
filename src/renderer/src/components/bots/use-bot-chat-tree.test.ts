import { describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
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
          chat({ unread: false, tab: false, turnVerdict, turnVerdictAt: 3_000 }),
          new Map()
        )
      ).toBe(false)
    }
  )

  it('keeps new failure unread on a 31m slow paired host after prior-turn local ack, and clears after re-ack without renewing (B4)', () => {
    vi.useFakeTimers()
    try {
      const t0 = Date.UTC(2026, 0, 15, 12, 0, 0)
      vi.setSystemTime(t0)
      const chatId = 'chat-b4-slow'
      const paneKey = chatPaneKey(chatId)
      useAppStore.setState({ acknowledgedAgentsByPaneKey: {} })

      // T0: user acknowledges previous turn via real store action (local clock).
      useAppStore.getState().acknowledgeAgents([paneKey])
      const ackAfterPrevTurn = () =>
        new Map([[paneKey, useAppStore.getState().acknowledgedAgentsByPaneKey[paneKey] ?? 0]])
      expect(ackAfterPrevTurn().get(paneKey)).toBe(t0)

      // T0+2m: paired host 31m behind emits a new failure (remote turnVerdictAt = T0-29m, no turnDone).
      const tFirstSeen = t0 + 2 * 60_000
      vi.setSystemTime(tFirstSeen)
      const slowFailedChat = chat({
        chatId,
        unread: true,
        tab: false,
        turnVerdict: 'failure',
        turnVerdictAt: t0 - 29 * 60_000
      })
      expect(
        resolveBotChatClientUnread(slowFailedChat, ackAfterPrevTurn(), {
          hostId: 'runtime:peer-b4-slow',
          sharedViewer: false
        })
      ).toBe(true)

      // T0+3m: user acknowledges the new failure via real store action.
      const tAcked = t0 + 3 * 60_000
      vi.setSystemTime(tAcked)
      useAppStore.getState().acknowledgeAgents([paneKey])
      expect(useAppStore.getState().acknowledgedAgentsByPaneKey[paneKey]).toBe(tAcked)
      expect(
        resolveBotChatClientUnread(slowFailedChat, ackAfterPrevTurn(), {
          hostId: 'runtime:peer-b4-slow',
          sharedViewer: false
        })
      ).toBe(false)

      // T0+10m: later re-render with identical evidence must NOT renew receipt back to unread.
      vi.setSystemTime(t0 + 10 * 60_000)
      expect(
        resolveBotChatClientUnread(slowFailedChat, ackAfterPrevTurn(), {
          hostId: 'runtime:peer-b4-slow',
          sharedViewer: false
        })
      ).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps real fault unread for Team Share viewer after host strips owner unread, clears on viewer ack, and suppresses cancellation (B4)', () => {
    const failedViewerChat = chat({
      chatId: 'chat-b4-shared',
      unread: false,
      turnVerdict: 'failure',
      turnVerdictAt: 4_000
    })
    const paneKey = chatPaneKey(failedViewerChat.chatId)

    expect(failedViewerChat.turnDone).toBeUndefined()
    // Direct viewer row (tab stripped by botChatTreeForViewer) is unread before viewer ack.
    expect(resolveBotChatClientUnread(failedViewerChat, new Map())).toBe(true)
    expect(resolveBotChatClientUnread(failedViewerChat, new Map([[paneKey, 4_000]]))).toBe(false)

    // After withViewerChatTabs fills viewer's own tab boolean, explicit sharedViewer option keeps fault unread until ack.
    const withViewerTab = { ...failedViewerChat, tab: false }
    expect(resolveBotChatClientUnread(withViewerTab, new Map(), { sharedViewer: true })).toBe(true)
    expect(
      resolveBotChatClientUnread(withViewerTab, new Map([[paneKey, 4_000]]), { sharedViewer: true })
    ).toBe(false)

    // Cancellation stays suppressed for shared viewer too.
    expect(
      resolveBotChatClientUnread(
        chat({
          chatId: 'chat-b4-shared-cancel',
          unread: false,
          tab: false,
          turnVerdict: 'cancellation',
          turnVerdictAt: 4_000
        }),
        new Map(),
        { sharedViewer: true }
      )
    ).toBe(false)
  })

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
