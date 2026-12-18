import { useAppStore } from '@/store/index'
import { createWorkspaceTabCloseCommands } from '@/lib/workspace/tabs/close/workspace-tab-close-commands'
import { captureWorkspaceEmptiedReaction } from '@/lib/workspace/tabs/close/workspace-emptied-reaction'
import { isExecutionHostForWorktree } from '@/lib/workspace/ownership/qualified-worktree-execution-owner'
import {
  ownWorkspaceEntries,
  viewedWorkspaceEntries
} from '@/lib/workspace/ownership/own-workspace-entries'
import { admitStructuredAgentSession } from '@/lib/agent-session/structured-agent-session-busy'
import { shouldRetainStructuredAgentSessionLaunchTab } from '@/lib/agent-session/launch/structured-agent-session-launch-registry'
import { isBotChatTab } from '@/components/bots/bot-workspace'
import { useRunningTerminalCloseConfirmStore } from '@/store/slices/tabs/closing/running-terminal-close-confirm'
import {
  afterPendingTab,
  isPendingTab
} from '@/runtime/workspace-layout/intents/layout-owner-pending-tabs'
import {
  structuredAgentSessionOwnerForTab,
  structuredAgentSessionTargetForTab
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { retireStructuredAgentSessionTab } from '@/runtime/native-chat/tab-retirement/structured-agent-session-host-tab-retirement'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import {
  pinRuntimePairingRevision,
  isPinnedRuntimePairingStillValid
} from './minimal-sidebar-terminal-pane-close'
import type { MinimalSidebarRow } from './minimal-sidebar-types'
import {
  planMinimalSidebarSettleTabClose,
  type MinimalSidebarSettleTabIdentity
} from './minimal-sidebar-settle-tab-close'
import {
  captureMinimalSidebarClosedSession,
  minimalSidebarHeldCloses,
  type MinimalSidebarCloseResult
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

function tabBucketsForSettleCheck(state: ReturnType<typeof useAppStore.getState>) {
  // A viewed replica can veto retirement even though the sidebar cannot close it.
  return [
    ...ownWorkspaceEntries(state.unifiedTabsByWorktree),
    ...viewedWorkspaceEntries(state.unifiedTabsByWorktree)
  ]
}

export function planMinimalSidebarNativeSettle(row: MinimalSidebarRow) {
  const state = useAppStore.getState()
  const { target } = row
  const workspaceId =
    target.kind === 'session'
      ? target.worktreeId
      : target.kind === 'chat'
        ? folderWorkspaceKey(target.bot.folderWorkspaceId)
        : null
  if (viewedWorkspaceEntries(state.unifiedTabsByWorktree).some(([key]) => key === workspaceId)) {
    return { kind: 'blocked' } as const
  }
  const tabs = workspaceId ? (state.unifiedTabsByWorktree[workspaceId] ?? []) : []
  const sessionTab =
    target.kind === 'session'
      ? tabs.find((tab) => tab.id === target.tabId && tab.entityId === target.sessionId)
      : undefined
  const owner = sessionTab ? structuredAgentSessionOwnerForTab(state, sessionTab) : null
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
  return planMinimalSidebarSettleTabClose(
    qualifiedRow,
    tabBucketsForSettleCheck(state)
      .flatMap(([, tabs]) => tabs)
      .flatMap((tab) => {
        if (!sessionIds.includes(tab.entityId)) {
          return []
        }
        const hostId = structuredAgentSessionOwnerForTab(state, tab)
        return hostId
          ? [
              {
                hostId,
                workspaceId: tab.worktreeId,
                sessionId: tab.entityId,
                tabId: tab.id,
                contentType: tab.contentType,
                isPinned: tab.isPinned,
                isHome: isBotChatTab(tab, state),
                isProvisional: shouldRetainStructuredAgentSessionLaunchTab(
                  tab.worktreeId,
                  tab.entityId
                )
              }
            ]
          : []
      })
  )
}

function countOpenChatTabs(
  state: ReturnType<typeof useAppStore.getState>,
  identity: MinimalSidebarSettleTabIdentity
): number {
  return tabBucketsForSettleCheck(state)
    .flatMap(([, tabs]) => tabs)
    .filter(
      (tab) =>
        tab.contentType === 'agent-session' &&
        tab.entityId === identity.sessionId &&
        structuredAgentSessionOwnerForTab(state, tab) === identity.hostId
    ).length
}

export async function closeMinimalSidebarSettledTab(
  identity: MinimalSidebarSettleTabIdentity
): Promise<MinimalSidebarCloseResult> {
  const { hostId, workspaceId, sessionId, tabId } = identity
  const pinned = pinRuntimePairingRevision(hostId)
  const readTab = () => {
    const state = useAppStore.getState()
    const tabs =
      ownWorkspaceEntries(state.unifiedTabsByWorktree).find(([key]) => key === workspaceId)?.[1] ??
      []
    const tab = tabs.find((item) => item.id === tabId)
    if (
      !tab ||
      tab.worktreeId !== workspaceId ||
      tab.entityId !== sessionId ||
      tab.contentType !== 'agent-session' ||
      tab.isPinned ||
      isBotChatTab(tab, state) ||
      shouldRetainStructuredAgentSessionLaunchTab(workspaceId, sessionId) ||
      isPendingTab(tabId) ||
      structuredAgentSessionOwnerForTab(state, tab) !== hostId ||
      !isPinnedRuntimePairingStillValid(pinned) ||
      countOpenChatTabs(state, identity) !== 1
    ) {
      return null
    }
    if (
      tabBucketsForSettleCheck(state).some(
        ([key, items]) => key !== workspaceId && items.some((item) => item.id === tabId)
      )
    ) {
      return null
    }
    const target = structuredAgentSessionTargetForTab(state, tab)
    return target ? { tab, tabs, target } : null
  }
  const initial = readTab()
  if (!initial) {
    return 'not_started'
  }
  const whenEmptied = captureWorkspaceEmptiedReaction(workspaceId)
  const close = async (): Promise<MinimalSidebarCloseResult> => {
    const live = readTab()
    if (!live) {
      return 'not_started'
    }
    let started = false
    const tabPresent = () =>
      useAppStore
        .getState()
        .unifiedTabsByWorktree[workspaceId]?.some(
          (item) => item.id === tabId && item.entityId === sessionId
        )
    try {
      createWorkspaceTabCloseCommands({ worktreeId: workspaceId, groupTabs: live.tabs }).closeItem(
        tabId,
        {
          skipRunningProcessConfirm: true,
          whenEmptied: () => {
            started = true
          }
        }
      )
      if (started) {
        // The native command starts this retirement synchronously. Join its host result before settling.
        const [retired, layout] = await Promise.all([
          retireStructuredAgentSessionTab({
            target: live.target,
            worktreeId: workspaceId,
            sessionId
          }),
          new Promise<string | null>((resolve) => afterPendingTab(tabId, resolve))
        ])
        if (
          retired &&
          layout === tabId &&
          isPinnedRuntimePairingStillValid(pinned) &&
          !tabPresent()
        ) {
          whenEmptied()
          return 'closed'
        }
      }
    } catch {
      // Even a thrown close may have removed the renderer's tab.
    }
    return tabPresent() ? 'not_started' : 'unconfirmed'
  }
  if (useAppStore.getState().settings?.skipCloseTerminalWithRunningProcessConfirm === true) {
    return close()
  }
  let closing: Promise<MinimalSidebarCloseResult> | undefined
  await admitStructuredAgentSession(workspaceId, initial.tab, 'close', async (busy, attempt) => {
    if (busy) {
      const confirmed = await new Promise<boolean>((resolve) => {
        useRunningTerminalCloseConfirmStore.getState().requestRunningTerminalCloseConfirm({
          terminalTabId: createNonSecureContextUuid(),
          copyKind: 'chat-agent',
          onConfirm: () => resolve(true),
          onCancel: () => resolve(false)
        })
      })
      if (!confirmed) {
        return
      }
    }
    if (attempt.current()) {
      closing = close()
    }
  })
  // Retiring the read owner ends admission before the host reply arrives.
  return closing ?? 'not_started'
}

export async function settleMinimalSidebarConversation(
  row: MinimalSidebarRow,
  liveCache: MinimalSidebarLiveBotCache,
  openRowSettlementKeys?: ReadonlySet<string>,
  onCommitted?: () => void
): Promise<boolean> {
  const key = minimalSidebarRowSettlementKey(row)
  const stamped = Date.now()
  return minimalSidebarHeldCloses.settle(
    row,
    planMinimalSidebarNativeSettle(row),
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
}
