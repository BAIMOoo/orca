import { describe, expect, it, vi } from 'vitest'
import { acknowledgeViewedAutoAckTarget } from '@/attention/agent-auto-ack-surfaces'
import { projectStatus } from '@/components/native-chat/session/status/structured-agent-session-status-projection'
import type { StructuredTab } from '@/components/native-chat/session/status/structured-agent-session-tabs'
import { applyReceivedActivityMarks } from '@/runtime/activity-marks/activity-mark-host-sync'
import { useAppStore } from '@/store'
import type { AgentSessionStatusSummary } from '../../../../shared/agent-session/agent-session-wire'
import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type { BotChatTurnVerdict } from '../../../../shared/bots/bot-chat-tree'
import {
  clearBotChatLocalAcknowledgement,
  moveBotChatLocalAcknowledgement,
  recordBotChatLocalAcknowledgement
} from '../../../../shared/bots/bot-chat-client-unread'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { resolveBotChatClientUnread } from './use-bot-chat-tree'
import { chat, makeRemoteStructuredTab } from './use-bot-chat-tree.test-fixture'

function projectRemoteSummary(
  tab: StructuredTab,
  summary: Partial<AgentSessionStatusSummary> | null
): void {
  useAppStore.getState().transactAgentStatuses((transaction) => {
    projectStatus(
      transaction,
      tab,
      summary === null
        ? null
        : {
            sessionId: tab.entityId,
            workspaceId: tab.worktreeId,
            agent: 'claude',
            status: 'idle',
            latestPrompt: 'run task',
            updatedAt: Date.now(),
            ...summary
          },
      'live',
      null
    )
  })
}

function ackMapFor(paneKey: string): Map<string, number> {
  return new Map([[paneKey, useAppStore.getState().acknowledgedAgentsByPaneKey[paneKey] ?? 0]])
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

  it('removes acknowledgedAgentsLocalAtByPaneKey alongside acknowledgedAgentsByPaneKey on removeAgentStatus without zombie revival (B4)', () => {
    vi.useFakeTimers()
    const offsetMs = 30_000
    const worktreeId = 'wt-b4-retire'
    const hostId: ExecutionHostId = 'runtime:peer-b4-retire'
    try {
      const t0 = Date.UTC(2026, 0, 15, 12, 0, 0)
      vi.setSystemTime(t0)
      useAppStore.setState({
        acknowledgedAgentsByPaneKey: {},
        acknowledgedAgentsLocalAtByPaneKey: {},
        unifiedTabsByWorktree: {}
      })

      let firstPaneKey = ''
      let firstPriorHostAt = 0
      for (let i = 0; i < 40; i += 1) {
        const chatId = `chat-b4-retire-${i}`
        const paneKey = chatPaneKey(chatId)
        const tab = makeRemoteStructuredTab(chatId, worktreeId, hostId)
        const priorHostAt = t0 - 1_000 + offsetMs + i
        if (i === 0) {
          firstPaneKey = paneKey
          firstPriorHostAt = priorHostAt
        }
        useAppStore.setState({ unifiedTabsByWorktree: { [worktreeId]: [tab] } })
        projectRemoteSummary(tab, {
          status: 'idle',
          turnOutcome: 'success',
          statusStartedAt: priorHostAt,
          updatedAt: priorHostAt
        })
        useAppStore.getState().acknowledgeAgents([paneKey])
        expect(useAppStore.getState().acknowledgedAgentsByPaneKey[paneKey]).toBe(priorHostAt)
        expect(useAppStore.getState().acknowledgedAgentsLocalAtByPaneKey[paneKey]).toEqual({
          mixedAck: priorHostAt,
          localAck: t0
        })

        // Same retirement path as StructuredAgentSessionStatusBridge when the last tab closes.
        useAppStore.getState().transactAgentStatuses((tx) => {
          tx.getState().removeAgentStatus(paneKey)
        })
        expect(useAppStore.getState().agentStatusByPaneKey.get(paneKey)).toBeUndefined()
        expect(useAppStore.getState().acknowledgedAgentsByPaneKey[paneKey]).toBeUndefined()
        expect(useAppStore.getState().acknowledgedAgentsLocalAtByPaneKey[paneKey]).toBeUndefined()
      }

      expect(Object.keys(useAppStore.getState().acknowledgedAgentsByPaneKey)).toHaveLength(0)
      expect(Object.keys(useAppStore.getState().acknowledgedAgentsLocalAtByPaneKey)).toHaveLength(0)

      // Restoring the same mixed ack via host sync must not revive a retired local ack entry.
      applyReceivedActivityMarks({
        acknowledgedAgentsByPaneKey: { [firstPaneKey]: firstPriorHostAt }
      })
      expect(useAppStore.getState().acknowledgedAgentsByPaneKey[firstPaneKey]).toBe(
        firstPriorHostAt
      )
      expect(
        useAppStore.getState().acknowledgedAgentsLocalAtByPaneKey[firstPaneKey]
      ).toBeUndefined()
      // Because the retired local ack was also cleared from module cache, mixedAck is used directly (not stale T0).
      vi.setSystemTime(t0 + 10_000)
      expect(
        resolveBotChatClientUnread(
          chat({
            chatId: 'chat-b4-retire-0',
            unread: true,
            tab: false,
            turnVerdict: 'failure',
            turnVerdictAt: t0 + 40_000
          }),
          ackMapFor(firstPaneKey),
          { hostId, sharedViewer: false }
        )
      ).toBe(false)
    } finally {
      useAppStore.setState({
        acknowledgedAgentsByPaneKey: {},
        acknowledgedAgentsLocalAtByPaneKey: {},
        unifiedTabsByWorktree: {}
      })
      vi.useRealTimers()
    }
  })

  it('retains sleep-preserved marks on delayed PTY exit while pruning only orphan local acks (B4)', () => {
    vi.useFakeTimers()
    const t0 = Date.UTC(2026, 0, 15, 12, 0, 0)
    const priorHostAt = t0 - 1_000 + 30_000
    const worktreeId = 'wt-b4-sleep-delay-exit'
    const tabId = 'tab-b4-sleep-delay-exit'
    const paneKey = `${tabId}:leaf-1`
    const orphanKey = 'tab-b4-orphan-local:leaf-1'
    const sleepProbeId = 'chat-b4-sleep-delay-probe'
    const orphanProbeId = 'chat-b4-orphan-local-probe'
    const hasModuleLocalAck = (sourceKey: string, probeId: string): boolean => {
      const probeKey = chatPaneKey(probeId)
      moveBotChatLocalAcknowledgement(sourceKey, probeKey)
      vi.setSystemTime(t0 + 10_000)
      return resolveBotChatClientUnread(
        chat({
          chatId: probeId,
          unread: true,
          tab: false,
          turnVerdict: 'failure',
          turnVerdictAt: t0 + 40_000
        }),
        new Map([[probeKey, priorHostAt]]),
        { hostId: 'runtime:peer-b4-sleep-delay-exit', sharedViewer: false }
      )
    }
    try {
      vi.setSystemTime(t0)
      useAppStore.setState({
        acknowledgedAgentsByPaneKey: {},
        acknowledgedAgentsLocalAtByPaneKey: {},
        activityClearedAtByPaneKey: {},
        tabsByWorktree: {
          [worktreeId]: [
            {
              id: tabId,
              ptyId: 'pty-b4-sleep-1',
              worktreeId,
              title: 'Claude',
              customTitle: null,
              color: null,
              isPinned: false,
              sortOrder: 0,
              createdAt: t0 - 10_000
            }
          ]
        },
        unifiedTabsByWorktree: {}
      })
      const store = useAppStore.getState()
      store.setAgentStatus(
        paneKey,
        { state: 'done', agentType: 'claude', prompt: 'finish task' },
        'Claude',
        { updatedAt: priorHostAt, stateStartedAt: priorHostAt, turnEndedAt: priorHostAt },
        { tabId, worktreeId }
      )
      store.acknowledgeAgents([paneKey])
      store.applyActivityClearedAt({ [paneKey]: priorHostAt })
      // Manual sleep drops the ordinary non-paneSleep row while retaining read/clear marks; delayed PTY exit must keep them.
      store.dropAgentStatusByWorktree(worktreeId, { shutdownReason: 'manual-sleep' })
      expect(useAppStore.getState().agentStatusByPaneKey.get(paneKey)).toBeUndefined()
      store.retireAgentStatusProcess(paneKey, 'pty-b4-sleep-1')
      store.removeAgentStatus(paneKey)

      const afterSleepExit = useAppStore.getState()
      expect(afterSleepExit.acknowledgedAgentsByPaneKey[paneKey]).toBe(priorHostAt)
      expect(afterSleepExit.acknowledgedAgentsLocalAtByPaneKey[paneKey]).toEqual({
        mixedAck: priorHostAt,
        localAck: t0
      })
      expect(afterSleepExit.activityClearedAtByPaneKey[paneKey]).toBe(priorHostAt)
      expect(hasModuleLocalAck(paneKey, sleepProbeId)).toBe(true)

      // An orphan local ack without a paired mixed ack is pruned alone without clearing surviving activityClearedAt.
      vi.setSystemTime(t0)
      useAppStore.setState({
        acknowledgedAgentsLocalAtByPaneKey: {
          [orphanKey]: { mixedAck: priorHostAt, localAck: t0 }
        },
        activityClearedAtByPaneKey: { [orphanKey]: t0 }
      })
      recordBotChatLocalAcknowledgement(orphanKey, { mixedAck: priorHostAt, localAck: t0 })
      store.removeAgentStatus(orphanKey)
      expect(useAppStore.getState().acknowledgedAgentsLocalAtByPaneKey[orphanKey]).toBeUndefined()
      expect(useAppStore.getState().activityClearedAtByPaneKey[orphanKey]).toBe(t0)
      expect(hasModuleLocalAck(orphanKey, orphanProbeId)).toBe(false)
    } finally {
      clearBotChatLocalAcknowledgement(paneKey)
      clearBotChatLocalAcknowledgement(orphanKey)
      clearBotChatLocalAcknowledgement(chatPaneKey(sleepProbeId))
      clearBotChatLocalAcknowledgement(chatPaneKey(orphanProbeId))
      useAppStore.setState({
        acknowledgedAgentsByPaneKey: {},
        acknowledgedAgentsLocalAtByPaneKey: {},
        activityClearedAtByPaneKey: {},
        tabsByWorktree: {},
        unifiedTabsByWorktree: {}
      })
      vi.useRealTimers()
    }
  })

  it('purges acknowledgedAgentsLocalAtByPaneKey alongside acknowledgedAgentsByPaneKey on worktree purge (B4)', () => {
    vi.useFakeTimers()
    const offsetMs = 30_000
    const worktreeId = 'wt-b4-purge'
    const survivingWorktreeId = 'wt-b4-keep'
    const hostId: ExecutionHostId = 'runtime:peer-b4-purge'
    const doomedChatId = 'chat-b4-purge-doomed'
    const survivingChatId = 'chat-b4-purge-keep'
    const doomedPaneKey = chatPaneKey(doomedChatId)
    const survivingPaneKey = chatPaneKey(survivingChatId)
    const doomedTab = makeRemoteStructuredTab(doomedChatId, worktreeId, hostId)
    const survivingTab = makeRemoteStructuredTab(survivingChatId, survivingWorktreeId, hostId)
    try {
      const t0 = Date.UTC(2026, 0, 15, 12, 0, 0)
      vi.setSystemTime(t0)
      useAppStore.setState({
        acknowledgedAgentsByPaneKey: {},
        acknowledgedAgentsLocalAtByPaneKey: {},
        activityClearedAtByPaneKey: {},
        unifiedTabsByWorktree: {
          [worktreeId]: [doomedTab],
          [survivingWorktreeId]: [survivingTab]
        }
      })

      const priorHostAt = t0 - 1_000 + offsetMs
      projectRemoteSummary(doomedTab, {
        status: 'idle',
        turnOutcome: 'success',
        statusStartedAt: priorHostAt,
        updatedAt: priorHostAt
      })
      projectRemoteSummary(survivingTab, {
        status: 'idle',
        turnOutcome: 'success',
        statusStartedAt: priorHostAt,
        updatedAt: priorHostAt
      })
      useAppStore.getState().acknowledgeAgents([doomedPaneKey, survivingPaneKey])
      useAppStore.getState().applyActivityClearedAt({
        [doomedPaneKey]: priorHostAt,
        [survivingPaneKey]: priorHostAt
      })
      expect(useAppStore.getState().acknowledgedAgentsLocalAtByPaneKey[doomedPaneKey]).toBeDefined()
      expect(
        useAppStore.getState().acknowledgedAgentsLocalAtByPaneKey[survivingPaneKey]
      ).toBeDefined()

      useAppStore.getState().purgeWorktreeTerminalState([worktreeId])

      expect(useAppStore.getState().acknowledgedAgentsByPaneKey[doomedPaneKey]).toBeUndefined()
      expect(
        useAppStore.getState().acknowledgedAgentsLocalAtByPaneKey[doomedPaneKey]
      ).toBeUndefined()
      expect(useAppStore.getState().acknowledgedAgentsByPaneKey[survivingPaneKey]).toBe(priorHostAt)
      expect(useAppStore.getState().acknowledgedAgentsLocalAtByPaneKey[survivingPaneKey]).toEqual({
        mixedAck: priorHostAt,
        localAck: t0
      })
      expect(useAppStore.getState().activityClearedAtByPaneKey).toEqual({
        [survivingPaneKey]: priorHostAt
      })
      expect(useAppStore.getState().agentStatusByPaneKey.has(doomedPaneKey)).toBe(false)

      applyReceivedActivityMarks({ acknowledgedAgentsByPaneKey: { [doomedPaneKey]: priorHostAt } })
      vi.setSystemTime(t0 + 10_000)
      const isTreeFaultUnread = (chatId: string) =>
        resolveBotChatClientUnread(
          chat({
            chatId,
            unread: true,
            tab: false,
            turnVerdict: 'failure',
            turnVerdictAt: t0 + 40_000
          }),
          ackMapFor(chatPaneKey(chatId)),
          { hostId, sharedViewer: false }
        )
      expect(isTreeFaultUnread(doomedChatId)).toBe(false)
      expect(isTreeFaultUnread(survivingChatId)).toBe(true)
    } finally {
      projectRemoteSummary(survivingTab, null)
      useAppStore.setState({
        acknowledgedAgentsByPaneKey: {},
        acknowledgedAgentsLocalAtByPaneKey: {},
        activityClearedAtByPaneKey: {},
        unifiedTabsByWorktree: {}
      })
      vi.useRealTimers()
    }
  })

  it.each([
    { label: '+30s fast host', offsetMs: 30_000, failDelayMs: 10_000, reAckDelayMs: 20_000 },
    {
      label: '+31m fast host',
      offsetMs: 31 * 60_000,
      failDelayMs: 2 * 60_000,
      reAckDelayMs: 3 * 60_000
    },
    { label: '0s same clock', offsetMs: 0, failDelayMs: 2 * 60_000, reAckDelayMs: 3 * 60_000 },
    {
      label: '-31m slow host',
      offsetMs: -31 * 60_000,
      failDelayMs: 2 * 60_000,
      reAckDelayMs: 3 * 60_000
    }
  ])(
    'keeps new failure unread after real prior-turn projection and ack across $label, then clears on re-ack without renewing (B4)',
    ({ offsetMs, failDelayMs, reAckDelayMs }) => {
      vi.useFakeTimers()
      const chatId = `chat-b4-skew-${offsetMs}`
      const worktreeId = `wt-b4-skew-${offsetMs}`
      const hostId: ExecutionHostId = `runtime:peer-b4-skew-${offsetMs}`
      const paneKey = chatPaneKey(chatId)
      const tab = makeRemoteStructuredTab(chatId, worktreeId, hostId)
      try {
        const t0 = Date.UTC(2026, 0, 15, 12, 0, 0)
        vi.setSystemTime(t0)
        useAppStore.setState({
          acknowledgedAgentsByPaneKey: {},
          unifiedTabsByWorktree: { [worktreeId]: [tab] }
        })

        // T0: prior turn ended 1s ago locally, so host timestamps include the host clock offset.
        const priorHostAt = t0 - 1_000 + offsetMs
        projectRemoteSummary(tab, {
          status: 'idle',
          turnOutcome: 'success',
          statusStartedAt: priorHostAt,
          updatedAt: priorHostAt
        })
        useAppStore.getState().acknowledgeAgents([paneKey])
        if (offsetMs > 1_000) {
          expect(useAppStore.getState().acknowledgedAgentsByPaneKey[paneKey]).toBe(priorHostAt)
        }

        // Next turn starts working, then fails without turnDone.
        const workLocal = t0 + Math.floor(failDelayMs / 2)
        vi.setSystemTime(workLocal)
        projectRemoteSummary(tab, {
          status: 'working',
          statusStartedAt: workLocal + offsetMs,
          updatedAt: workLocal + offsetMs
        })

        const failLocal = t0 + failDelayMs
        const failHostAt = failLocal + offsetMs
        vi.setSystemTime(failLocal)
        projectRemoteSummary(tab, {
          status: 'idle',
          turnOutcome: 'failure',
          statusStartedAt: failHostAt,
          updatedAt: failHostAt
        })

        const failedChat = chat({
          chatId,
          unread: true,
          tab: true,
          turnVerdict: 'failure',
          turnVerdictAt: failHostAt
        })
        expect(failedChat.turnDone).toBeUndefined()
        expect(
          resolveBotChatClientUnread(failedChat, ackMapFor(paneKey), {
            hostId,
            sharedViewer: false
          })
        ).toBe(true)

        // Real store re-ack clears unread and later re-renders stay read.
        const reAckLocal = t0 + reAckDelayMs
        vi.setSystemTime(reAckLocal)
        useAppStore.getState().acknowledgeAgents([paneKey])
        expect(
          resolveBotChatClientUnread(failedChat, ackMapFor(paneKey), {
            hostId,
            sharedViewer: false
          })
        ).toBe(false)

        vi.setSystemTime(reAckLocal + 7 * 60_000)
        expect(
          resolveBotChatClientUnread(failedChat, ackMapFor(paneKey), {
            hostId,
            sharedViewer: false
          })
        ).toBe(false)
      } finally {
        projectRemoteSummary(tab, null)
        vi.useRealTimers()
      }
    }
  )

  it('clears unread on re-ack for a +31m fast paired host even after the live row disappears while retaining the prior future ack (B4)', () => {
    vi.useFakeTimers()
    const offsetMs = 31 * 60_000
    const chatId = 'chat-b4-fast-closed'
    const worktreeId = 'wt-b4-fast-closed'
    const hostId: ExecutionHostId = 'runtime:peer-b4-fast-closed'
    const paneKey = chatPaneKey(chatId)
    const tab = makeRemoteStructuredTab(chatId, worktreeId, hostId)
    try {
      const t0 = Date.UTC(2026, 0, 15, 12, 0, 0)
      vi.setSystemTime(t0)
      useAppStore.setState({
        acknowledgedAgentsByPaneKey: {},
        acknowledgedAgentsLocalAtByPaneKey: {},
        unifiedTabsByWorktree: { [worktreeId]: [tab] }
      })

      const priorHostAt = t0 - 1_000 + offsetMs
      projectRemoteSummary(tab, {
        status: 'idle',
        turnOutcome: 'success',
        statusStartedAt: priorHostAt,
        updatedAt: priorHostAt
      })
      useAppStore.getState().acknowledgeAgents([paneKey])
      expect(useAppStore.getState().acknowledgedAgentsByPaneKey[paneKey]).toBe(priorHostAt)
      expect(useAppStore.getState().acknowledgedAgentsLocalAtByPaneKey[paneKey]).toEqual({
        mixedAck: priorHostAt,
        localAck: t0
      })

      // Live row drops (e.g. sleeping pane) while retaining persisted read mark; BotChatTree delivers the failure alone.
      vi.setSystemTime(t0 + 30_000)
      useAppStore.setState((s) => ({
        agentStatusByPaneKey: s.agentStatusByPaneKey.replace([[paneKey, null]])
      }))
      expect(useAppStore.getState().agentStatusByPaneKey.get(paneKey)).toBeUndefined()
      expect(useAppStore.getState().acknowledgedAgentsByPaneKey[paneKey]).toBe(priorHostAt)

      const failLocal = t0 + 2 * 60_000
      const failedChat = chat({
        chatId,
        unread: true,
        tab: false,
        turnVerdict: 'failure',
        turnVerdictAt: failLocal + offsetMs
      })
      const localAckMap = () => {
        const record = useAppStore.getState().acknowledgedAgentsLocalAtByPaneKey[paneKey]
        return record ? new Map([[paneKey, record]]) : new Map()
      }
      vi.setSystemTime(failLocal)
      expect(
        resolveBotChatClientUnread(failedChat, ackMapFor(paneKey), {
          hostId,
          sharedViewer: false,
          localAckOf: localAckMap()
        })
      ).toBe(true)

      const reAckLocal = t0 + 3 * 60_000
      vi.setSystemTime(reAckLocal)
      useAppStore.getState().acknowledgeAgents([paneKey])
      // Mixed ack stays untouched (no redundant persisted write), while local ack advances for reactive re-render.
      expect(useAppStore.getState().acknowledgedAgentsByPaneKey[paneKey]).toBe(priorHostAt)
      expect(useAppStore.getState().acknowledgedAgentsLocalAtByPaneKey[paneKey]).toEqual({
        mixedAck: priorHostAt,
        localAck: reAckLocal
      })
      expect(
        resolveBotChatClientUnread(failedChat, ackMapFor(paneKey), {
          hostId,
          sharedViewer: false,
          localAckOf: localAckMap()
        })
      ).toBe(false)
      expect(
        resolveBotChatClientUnread(failedChat, ackMapFor(paneKey), {
          hostId,
          sharedViewer: false
        })
      ).toBe(false)

      vi.setSystemTime(t0 + 10 * 60_000)
      expect(
        resolveBotChatClientUnread(failedChat, ackMapFor(paneKey), {
          hostId,
          sharedViewer: false,
          localAckOf: localAckMap()
        })
      ).toBe(false)

      // Marking unread clears both mixed and local acks so the fault returns to unread.
      useAppStore.getState().unacknowledgeAgents([paneKey])
      expect(useAppStore.getState().acknowledgedAgentsLocalAtByPaneKey[paneKey]).toBeUndefined()
      expect(
        resolveBotChatClientUnread(failedChat, ackMapFor(paneKey), {
          hostId,
          sharedViewer: false,
          localAckOf: localAckMap()
        })
      ).toBe(true)
    } finally {
      projectRemoteSummary(tab, null)
      vi.useRealTimers()
    }
  })

  it.each([
    { label: '0s same clock', offsetMs: 0 },
    { label: '-31m slow host', offsetMs: -31 * 60_000 },
    { label: '+30s fast host', offsetMs: 30_000 },
    { label: '+31m fast host', offsetMs: 31 * 60_000 }
  ])(
    'keeps unread false when live fault status lands at +50ms, viewed auto-ack runs at +75ms, and tree arrives at +200ms ($label) (B4)',
    ({ offsetMs }) => {
      vi.useFakeTimers()
      const chatId = `chat-b4-early-ack-${offsetMs}`
      const worktreeId = `wt-b4-early-ack-${offsetMs}`
      const hostId: ExecutionHostId = `runtime:peer-b4-early-ack-${offsetMs}`
      const paneKey = chatPaneKey(chatId)
      const tab = makeRemoteStructuredTab(chatId, worktreeId, hostId)
      try {
        const t0 = Date.UTC(2026, 0, 15, 12, 0, 0)
        const hostFaultAt = t0 + offsetMs
        const inFlightTreeChat = chat({
          chatId,
          unread: true,
          tab: true,
          turnVerdict: 'failure',
          turnVerdictAt: hostFaultAt
        })
        useAppStore.setState({
          acknowledgedAgentsByPaneKey: {},
          manuallyUnreadTurnsByPaneKey: {},
          unreadAgentCompletionPanes: {},
          unifiedTabsByWorktree: { [worktreeId]: [tab] }
        })

        // +50ms: structured fault status projects into the store before the in-flight tree arrives.
        vi.setSystemTime(t0 + 50)
        projectRemoteSummary(tab, {
          status: 'idle',
          turnOutcome: 'failure',
          statusStartedAt: hostFaultAt,
          updatedAt: hostFaultAt
        })
        expect(
          useAppStore.getState().agentStatusByPaneKey.get(paneKey)?.mirroredEvidenceReceivedAt
        ).toBe(t0 + 50)

        // +75ms: real viewed auto-ack acknowledges the live fault on the viewed tab.
        vi.setSystemTime(t0 + 75)
        acknowledgeViewedAutoAckTarget(useAppStore.getState(), {
          worktreeId,
          tabId: tab.id,
          surfaceKind: 'structured',
          sessionId: chatId
        })
        expect(useAppStore.getState().acknowledgedAgentsByPaneKey[paneKey]).toBeGreaterThan(0)

        // +200ms: in-flight tree arrives for its first evaluation; must stay read.
        vi.setSystemTime(t0 + 200)
        expect(
          resolveBotChatClientUnread(inFlightTreeChat, ackMapFor(paneKey), {
            hostId,
            sharedViewer: false
          })
        ).toBe(false)

        // +1s: repeated evaluation of the same tree stays read.
        vi.setSystemTime(t0 + 1_000)
        expect(
          resolveBotChatClientUnread(inFlightTreeChat, ackMapFor(paneKey), {
            hostId,
            sharedViewer: false
          })
        ).toBe(false)
      } finally {
        projectRemoteSummary(tab, null)
        vi.useRealTimers()
      }
    }
  )

  it.each<BotChatTurnVerdict>(['failure', 'interruption'])(
    'handles Team Share remote %s with and without viewer tab across real store ack and re-read (B4)',
    (turnVerdict) => {
      vi.useFakeTimers()
      try {
        const t0 = Date.UTC(2026, 0, 15, 12, 0, 0)
        const hostId: ExecutionHostId = 'runtime:shared-peer-b4'
        for (const tabOpen of [true, false]) {
          vi.setSystemTime(t0)
          const chatId = `chat-b4-team-${turnVerdict}-${tabOpen ? 'tab' : 'notab'}`
          const paneKey = chatPaneKey(chatId)
          useAppStore.setState({ acknowledgedAgentsByPaneKey: {} })
          const viewerRow = chat({
            chatId,
            unread: false,
            tab: tabOpen,
            turnVerdict,
            turnVerdictAt: t0 - 31 * 60_000
          })
          expect(viewerRow.turnDone).toBeUndefined()
          expect(
            resolveBotChatClientUnread(viewerRow, ackMapFor(paneKey), {
              hostId,
              sharedViewer: true
            })
          ).toBe(true)

          vi.setSystemTime(t0 + 10_000)
          useAppStore.getState().acknowledgeAgents([paneKey])
          expect(
            resolveBotChatClientUnread(viewerRow, ackMapFor(paneKey), {
              hostId,
              sharedViewer: true
            })
          ).toBe(false)

          vi.setSystemTime(t0 + 60_000)
          expect(
            resolveBotChatClientUnread(viewerRow, ackMapFor(paneKey), {
              hostId,
              sharedViewer: true
            })
          ).toBe(false)
        }
      } finally {
        vi.useRealTimers()
      }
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
