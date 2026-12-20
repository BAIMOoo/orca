import { useAppStore } from '@/store/index'
import { isExecutionHostForWorktree } from '@/lib/workspace/ownership/qualified-worktree-execution-owner'
import { shouldRetainStructuredAgentSessionLaunchTab } from '@/lib/agent-session/launch/structured-agent-session-launch-registry'
import { isBotChatTab } from '@/components/bots/bot-workspace'
import { structuredAgentSessionTargetForTab } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { isPendingTab } from '@/runtime/workspace-layout/intents/layout-owner-pending-tabs'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import {
  pinRuntimePairingRevision,
  isPinnedRuntimePairingStillValid
} from './minimal-sidebar-terminal-pane-close'
import type { MinimalSidebarRow } from './minimal-sidebar-types'
import {
  planMinimalSidebarSettleTabClose,
  type MinimalSidebarSettleTabCandidate
} from './minimal-sidebar-settle-tab-close'
import {
  captureMinimalSidebarClosedSession,
  minimalSidebarHeldCloses
} from './minimal-sidebar-close-recovery'
import {
  buildSettledBotChatMetaEntry,
  recordMinimalSidebarClosedSessions,
  recordMinimalSidebarSettledBotChats,
  settleMinimalSidebarRow
} from './minimal-sidebar-prefs'
import { clearMinimalSidebarTargetUnread } from './minimal-sidebar-settle-unread'
import { minimalSidebarRowSettlementKey } from './minimal-sidebar-row-classification'
import type { MinimalSidebarLiveBotCache } from './MinimalSidebarBotSubscriptions'
import {
  closeMinimalSidebarSettledTab,
  countOpenChatTabs,
  tabBucketsForSettleCheck,
  verifiedSettleTabHost
} from './minimal-sidebar-settle-target-close'
import { showMinimalSidebarSettleNotice } from './minimal-sidebar-settle-notice'

export { closeMinimalSidebarSettledTab }

export function planMinimalSidebarNativeSettle(row: MinimalSidebarRow) {
  const state = useAppStore.getState()
  const { target } = row
  const workspaceId =
    target.kind === 'session'
      ? target.worktreeId
      : target.kind === 'chat'
        ? folderWorkspaceKey(target.bot.folderWorkspaceId)
        : null
  const tabs = workspaceId ? (state.unifiedTabsByWorktree[workspaceId] ?? []) : []
  const sessionTab =
    target.kind === 'session'
      ? tabs.find((tab) => tab.id === target.tabId && tab.entityId === target.sessionId)
      : undefined
  const owner = sessionTab ? verifiedSettleTabHost(state, sessionTab) : null
  const qualifiedRow =
    target.kind === 'session' &&
    owner &&
    owner !== target.hostId &&
    isExecutionHostForWorktree(state, target.worktreeId, target.hostId, owner)
      ? { ...row, target: { ...target, hostId: owner } }
      : row
  const sessionIds =
    target.kind === 'session'
      ? [target.sessionId]
      : target.kind === 'chat'
        ? [target.chat.chatId, target.chat.liveSessionId]
        : []
  const expectedHost =
    qualifiedRow.target.kind === 'session'
      ? qualifiedRow.target.hostId
      : target.kind === 'chat'
        ? target.bot.hostId
        : null
  const candidates: MinimalSidebarSettleTabCandidate[] = tabBucketsForSettleCheck(state).flatMap(
    ({ workspaceId: key, tabs, viewed }) =>
      tabs.flatMap((tab) => {
        const isRowTab = target.kind === 'session' && key === workspaceId && tab.id === target.tabId
        if (!sessionIds.includes(tab.entityId) && !isRowTab) {
          return []
        }
        const owner = verifiedSettleTabHost(state, tab)
        const hostId = isRowTab && owner !== expectedHost ? null : owner
        return [
          {
            hostId,
            workspaceId: key,
            sessionId: tab.entityId,
            tabId: tab.id,
            contentType: tab.contentType,
            isPinned: tab.isPinned,
            isHome: isBotChatTab(tab, state),
            isProvisional:
              isPendingTab(tab.id) ||
              shouldRetainStructuredAgentSessionLaunchTab(tab.worktreeId, tab.entityId),
            isViewedReplica: viewed || tab.worktreeId !== key,
            isUnverifiedHost:
              !hostId ||
              !structuredAgentSessionTargetForTab(state, tab) ||
              !isPinnedRuntimePairingStillValid(pinRuntimePairingRevision(hostId))
          }
        ]
      })
  )
  const plan = planMinimalSidebarSettleTabClose(qualifiedRow, candidates)
  if (plan.kind === 'close') {
    // The native duplicate-close guard compares the original host stamp.
    const group = tabs.filter((tab) => plan.targets.some((item) => item.tabId === tab.id))
    if (
      group.some((tab) =>
        group.some(
          (other) =>
            tab.entityId === other.entityId && tab.executionHostId !== other.executionHostId
        )
      )
    ) {
      return { kind: 'settle_only', reason: 'unverified_host' } as const
    }
  }
  return plan
}

export async function settleMinimalSidebarConversation(
  row: MinimalSidebarRow,
  liveCache: MinimalSidebarLiveBotCache,
  openRowSettlementKeys?: ReadonlySet<string>,
  onCommitted?: () => void
): Promise<boolean> {
  const key = minimalSidebarRowSettlementKey(row)
  const stamped = Date.now()
  const plan = planMinimalSidebarNativeSettle(row)
  const committed = await minimalSidebarHeldCloses.settle(
    row,
    plan,
    closeMinimalSidebarSettledTab,
    (closedTab) => {
      onCommitted?.()
      if (
        closedTab &&
        row.target.kind === 'session' &&
        countOpenChatTabs(useAppStore.getState(), closedTab) === 0
      ) {
        const snapshot = captureMinimalSidebarClosedSession(row)
        if (snapshot) {
          recordMinimalSidebarClosedSessions([[key, { ...snapshot, closedAt: Date.now() }]])
          return
        }
      }
      settleMinimalSidebarRow(key, stamped, openRowSettlementKeys, {
        activityEventAt: row.activityEventAt,
        versions: row.readVersions
      })
      const settledBotEntry = buildSettledBotChatMetaEntry(row, stamped)
      if (settledBotEntry) {
        recordMinimalSidebarSettledBotChats([settledBotEntry])
      }
      if (!closedTab || row.target.kind !== 'session') {
        clearMinimalSidebarTargetUnread(row.target, {
          status: row.status,
          unread: row.unread,
          attributedItems: row.attributedItems,
          liveCache
        })
      }
    }
  )
  if (committed && plan.kind === 'settle_only') {
    showMinimalSidebarSettleNotice(plan.reason)
  }
  return committed
}
