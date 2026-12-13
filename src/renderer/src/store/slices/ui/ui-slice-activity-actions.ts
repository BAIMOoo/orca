import type { StoredAgentAttentionUnread } from '@/attention/agent-attention-contract'
import { emitAgentSubjectReads } from '@/attention/agent-subject-read-actions'
import { readManualUnreadProtectionTurn } from '@/attention/agent-attention-acknowledgement'
import { recordDraft } from '@/store/record-transitions/keyed-record-transitions'
import {
  deleteChatReadMark,
  deleteChatReadMarkAliases,
  readWebChatMark
} from '../agent-status/structured-sessions/chat-read-mark-aliases'
import type { UISlice, UISliceGet, UISliceSet } from './ui-slice-contract'
import {
  clearBotChatLocalAcknowledgement,
  latestBotChatFaultReceiptAt,
  recordBotChatLocalAcknowledgement,
  type BotChatLiveFaultSource,
  type BotChatLocalAckRecord
} from '../../../../../shared/bots/bot-chat-client-unread'
import {
  collectAcknowledgedAgentNotificationId,
  latestAgentTurnTimestamp,
  resolvePaneKeyWorktreeIdFromTabs,
  usableTimestamp
} from './ui-slice-agent-notification-acknowledgement'

type ActivityActions = Pick<
  UISlice,
  | 'acknowledgedAgentsByPaneKey'
  | 'acknowledgedAgentsLocalAtByPaneKey'
  | 'acknowledgeAgents'
  | 'unacknowledgeAgents'
  | 'activityClearedAtByPaneKey'
  | 'applyActivityClearedAt'
  | 'manuallyUnreadTurnsByPaneKey'
  | 'clearManuallyUnreadTurns'
>

const ACKNOWLEDGEMENT_REFRESH_MS = 24 * 60 * 60 * 1000
const EMPTY_LOCAL_ACKS: Record<string, BotChatLocalAckRecord> = {}

export function createUiActivityActions(set: UISliceSet, _get: UISliceGet): ActivityActions {
  return {
    acknowledgedAgentsByPaneKey: {},
    acknowledgedAgentsLocalAtByPaneKey: {},
    acknowledgeAgents: (paneKeys, reads, intent) => {
      emitAgentSubjectReads(paneKeys, reads, intent)
      const notificationIdsToDismiss = new Set<string>()
      const recordedLocalAcks: {
        paneKey: string
        record: BotChatLocalAckRecord | null
        liveEntry: BotChatLiveFaultSource | undefined
      }[] = []
      set((s) => {
        if (paneKeys.length === 0) {
          return s
        }
        const now = Date.now()
        const migrationUnsupported = Object.values(s.migrationUnsupportedByPtyId ?? {})
        const ack = recordDraft(s.acknowledgedAgentsByPaneKey)
        const baseLocalAck = s.acknowledgedAgentsLocalAtByPaneKey ?? EMPTY_LOCAL_ACKS
        const localAck = recordDraft(baseLocalAck)
        const manual = recordDraft(s.manuallyUnreadTurnsByPaneKey)
        let nextUnreadCompletions: Record<string, StoredAgentAttentionUnread> | null = null
        for (const key of paneKeys) {
          deleteChatReadMarkAliases(ack, 'acknowledgedAgentsByPaneKey', key)
          deleteChatReadMark(manual, 'manuallyUnreadTurnsByPaneKey', key)
          if (s.unreadAgentCompletionPanes[key]) {
            nextUnreadCompletions ??= { ...s.unreadAgentCompletionPanes }
            delete nextUnreadCompletions[key]
          }
          const hadMixedAck = s.acknowledgedAgentsByPaneKey[key] !== undefined
          const prev = s.acknowledgedAgentsByPaneKey[key] ?? 0
          const liveEntry = s.agentStatusByPaneKey.get(key)
          const localKnown = Math.max(
            latestBotChatFaultReceiptAt(key),
            usableTimestamp(liveEntry?.mirroredEvidenceReceivedAt)
          )
          let known = localKnown
          if (liveEntry) {
            collectAcknowledgedAgentNotificationId({
              state: s,
              ids: notificationIdsToDismiss,
              worktreeId: resolvePaneKeyWorktreeIdFromTabs(s, key) ?? liveEntry.worktreeId,
              paneKey: key,
              stateStartedAt: liveEntry.stateStartedAt,
              previousAckAt: prev
            })
            known = Math.max(known, latestAgentTurnTimestamp(liveEntry))
          }
          for (const unsupported of migrationUnsupported) {
            if (unsupported.paneKey === key) {
              known = Math.max(known, usableTimestamp(unsupported.updatedAt))
            }
          }
          let nextMixedAck = prev
          // A stamp already covering every known turn changes no reader; re-stamping costs a persisted UI write per click.
          // Refresh it once a day anyway so hydration's newest-entries cap can't drop a stamp the user keeps renewing.
          if (!hadMixedAck || prev < known || now - prev >= ACKNOWLEDGEMENT_REFRESH_MS) {
            const stamp = Math.max(now, known)
            if (prev < stamp) {
              ack.set(key, stamp)
              nextMixedAck = stamp
            }
          }
          const prevLocalEntry = baseLocalAck[key]
          const prevLocal =
            hadMixedAck && prevLocalEntry?.mixedAck === prev ? prevLocalEntry.localAck : 0
          const needsLocalAck =
            !hadMixedAck ||
            prevLocalEntry === undefined ||
            prevLocalEntry.mixedAck !== nextMixedAck ||
            prevLocal < localKnown ||
            prev > now
          if (needsLocalAck && nextMixedAck > 0) {
            const nextLocalRecord: BotChatLocalAckRecord = {
              mixedAck: nextMixedAck,
              localAck: Math.max(prevLocal, now, localKnown)
            }
            if (
              prevLocalEntry?.mixedAck !== nextLocalRecord.mixedAck ||
              prevLocalEntry.localAck !== nextLocalRecord.localAck
            ) {
              localAck.set(key, nextLocalRecord)
            }
            recordedLocalAcks.push({ paneKey: key, record: nextLocalRecord, liveEntry })
          } else if (liveEntry?.mirroredEvidenceReceivedAt !== undefined) {
            recordedLocalAcks.push({ paneKey: key, record: null, liveEntry })
          }
        }
        const nextAck = ack.finish()
        for (const existingKey of Object.keys(baseLocalAck)) {
          if (!Object.hasOwn(nextAck, existingKey)) {
            localAck.delete(existingKey)
          }
        }
        const nextLocalAck = localAck.finish()
        const nextManual = manual.finish()
        if (
          nextAck === s.acknowledgedAgentsByPaneKey &&
          nextLocalAck === baseLocalAck &&
          nextManual === s.manuallyUnreadTurnsByPaneKey &&
          !nextUnreadCompletions
        ) {
          return s
        }
        return {
          acknowledgedAgentsByPaneKey: nextAck,
          ...(nextLocalAck !== baseLocalAck
            ? { acknowledgedAgentsLocalAtByPaneKey: nextLocalAck }
            : {}),
          manuallyUnreadTurnsByPaneKey: nextManual,
          ...(nextUnreadCompletions ? { unreadAgentCompletionPanes: nextUnreadCompletions } : {})
        }
      })
      for (const entry of recordedLocalAcks) {
        recordBotChatLocalAcknowledgement(entry.paneKey, entry.record, entry.liveEntry)
      }
      // Dismiss main’s announced subjects; rebuilt IDs cover restart-empty notification records.
      if (paneKeys.length > 0 && typeof window !== 'undefined') {
        void window.api?.notifications?.dismiss?.([...notificationIdsToDismiss], paneKeys)
      }
    },
    unacknowledgeAgents: (paneKeys) => {
      if (paneKeys.length === 0) {
        return
      }
      for (const key of paneKeys) {
        clearBotChatLocalAcknowledgement(key)
      }
      set((s) => {
        const ack = recordDraft(s.acknowledgedAgentsByPaneKey)
        const baseLocalAck = s.acknowledgedAgentsLocalAtByPaneKey ?? EMPTY_LOCAL_ACKS
        const localAck = recordDraft(baseLocalAck)
        const manual = recordDraft(s.manuallyUnreadTurnsByPaneKey)
        for (const key of paneKeys) {
          deleteChatReadMark(ack, 'acknowledgedAgentsByPaneKey', key)
          localAck.delete(key)
          const turn = readManualUnreadProtectionTurn({ liveTurns: s.agentStatusByPaneKey }, key)
          const protection = turn ?? readWebChatMark(s, 'manuallyUnreadTurnsByPaneKey', key)
          deleteChatReadMarkAliases(manual, 'manuallyUnreadTurnsByPaneKey', key)
          if (protection !== undefined) {
            manual.set(key, protection)
          }
        }
        const nextAck = ack.finish()
        for (const existingKey of Object.keys(baseLocalAck)) {
          if (!Object.hasOwn(nextAck, existingKey)) {
            localAck.delete(existingKey)
          }
        }
        const nextLocalAck = localAck.finish()
        const nextManual = manual.finish()
        return nextAck === s.acknowledgedAgentsByPaneKey &&
          nextLocalAck === baseLocalAck &&
          nextManual === s.manuallyUnreadTurnsByPaneKey
          ? s
          : {
              acknowledgedAgentsByPaneKey: nextAck,
              ...(nextLocalAck !== baseLocalAck
                ? { acknowledgedAgentsLocalAtByPaneKey: nextLocalAck }
                : {}),
              manuallyUnreadTurnsByPaneKey: nextManual
            }
      })
    },
    manuallyUnreadTurnsByPaneKey: {},
    clearManuallyUnreadTurns: (paneKeys) =>
      set((s) => {
        const manual = recordDraft(s.manuallyUnreadTurnsByPaneKey)
        for (const key of paneKeys) {
          deleteChatReadMark(manual, 'manuallyUnreadTurnsByPaneKey', key)
        }
        const next = manual.finish()
        return next === s.manuallyUnreadTurnsByPaneKey ? s : { manuallyUnreadTurnsByPaneKey: next }
      }),
    activityClearedAtByPaneKey: {},
    applyActivityClearedAt: (patch) =>
      set((s) => {
        const cleared = recordDraft(s.activityClearedAtByPaneKey)
        for (const [key, value] of Object.entries(patch)) {
          if (value === null) {
            deleteChatReadMark(cleared, 'activityClearedAtByPaneKey', key)
          } else {
            deleteChatReadMarkAliases(cleared, 'activityClearedAtByPaneKey', key)
            cleared.set(key, value)
          }
        }
        const next = cleared.finish()
        return next === s.activityClearedAtByPaneKey ? s : { activityClearedAtByPaneKey: next }
      })
  }
}
