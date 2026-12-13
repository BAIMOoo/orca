import { useAppStore } from '@/store/index'
import { createWorkspaceTabCloseCommands } from '@/lib/workspace/tabs/close/workspace-tab-close-commands'
import { captureWorkspaceEmptiedReaction } from '@/lib/workspace/tabs/close/workspace-emptied-reaction'
import { isExecutionHostForWorktree } from '@/lib/workspace/ownership/qualified-worktree-execution-owner'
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
  executeMinimalSidebarSettle,
  planMinimalSidebarSettleTabClose,
  type MinimalSidebarSettleTabIdentity
} from './minimal-sidebar-settle-tab-close'
import { holdMinimalSidebarSettlingRow } from './use-minimal-sidebar-closed-sessions'
import {
  buildSettledBotChatMetaEntry,
  recordMinimalSidebarSettledBotChats,
  settleMinimalSidebarRow
} from './minimal-sidebar-prefs'
import { clearMinimalSidebarTargetUnread } from './minimal-sidebar-settle-unread'
import { minimalSidebarRowSettlementKey } from './minimal-sidebar-row-classification'
import type { MinimalSidebarLiveBotCache } from './MinimalSidebarBotSubscriptions'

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
  const owner = sessionTab ? structuredAgentSessionOwnerForTab(state, sessionTab) : null
  const qualifiedRow =
    target.kind === 'session' &&
    owner &&
    owner !== target.hostId &&
    isExecutionHostForWorktree(state, target.worktreeId, target.hostId, owner)
      ? { ...row, target: { ...target, hostId: owner } }
      : row
  return planMinimalSidebarSettleTabClose(
    qualifiedRow,
    tabs.flatMap((tab) => {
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

export function hasOpenMinimalSidebarChat(identity: MinimalSidebarSettleTabIdentity): boolean {
  const state = useAppStore.getState()
  return Object.values(state.unifiedTabsByWorktree).some((tabs) =>
    tabs.some(
      (tab) =>
        tab.contentType === 'agent-session' &&
        tab.entityId === identity.sessionId &&
        structuredAgentSessionOwnerForTab(state, tab) === identity.hostId
    )
  )
}

export async function closeMinimalSidebarSettledTab(
  identity: MinimalSidebarSettleTabIdentity
): Promise<boolean> {
  const { hostId, workspaceId, sessionId, tabId } = identity
  const pinned = pinRuntimePairingRevision(hostId)
  const readTab = () => {
    const state = useAppStore.getState()
    const tabs = state.unifiedTabsByWorktree[workspaceId] ?? []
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
      !isPinnedRuntimePairingStillValid(pinned)
    ) {
      return null
    }
    if (
      Object.entries(state.unifiedTabsByWorktree).some(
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
    return false
  }
  const whenEmptied = captureWorkspaceEmptiedReaction(workspaceId)
  const close = async (): Promise<boolean> => {
    const live = readTab()
    if (!live) {
      return false
    }
    let started = false
    createWorkspaceTabCloseCommands({ worktreeId: workspaceId, groupTabs: live.tabs }).closeItem(
      tabId,
      {
        skipRunningProcessConfirm: true,
        whenEmptied: () => {
          started = true
        }
      }
    )
    if (!started) {
      return false
    }
    // The native command starts this retirement synchronously. Join its host result before settling.
    const [retired, layout] = await Promise.all([
      retireStructuredAgentSessionTab({ target: live.target, worktreeId: workspaceId, sessionId }),
      new Promise<string | null>((resolve) => afterPendingTab(tabId, resolve))
    ])
    const closed =
      retired &&
      layout === tabId &&
      isPinnedRuntimePairingStillValid(pinned) &&
      !useAppStore.getState().unifiedTabsByWorktree[workspaceId]?.some((item) => item.id === tabId)
    if (closed) {
      whenEmptied()
    }
    return closed
  }
  if (useAppStore.getState().settings?.skipCloseTerminalWithRunningProcessConfirm === true) {
    return close()
  }
  let closing: Promise<boolean> | undefined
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
  return closing ?? false
}

export async function settleMinimalSidebarConversation(
  row: MinimalSidebarRow,
  liveCache: MinimalSidebarLiveBotCache,
  openRowSettlementKeys?: ReadonlySet<string>
): Promise<boolean> {
  const key = minimalSidebarRowSettlementKey(row)
  const stamped = Math.max(row.lastActivityAt, Date.now())
  const plan = planMinimalSidebarNativeSettle(row)
  const finishClose = plan.kind === 'close' ? holdMinimalSidebarSettlingRow(row) : null
  if (plan.kind === 'close' && !finishClose) {
    return false
  }
  let stillOpen = false
  const settled = await executeMinimalSidebarSettle(plan, closeMinimalSidebarSettledTab, () => {
    stillOpen = plan.kind === 'close' && hasOpenMinimalSidebarChat(plan.target)
    if (plan.kind !== 'close' || row.target.kind !== 'session' || stillOpen) {
      settleMinimalSidebarRow(key, stamped, openRowSettlementKeys)
    }
    const settledBotEntry = buildSettledBotChatMetaEntry(row, stamped)
    if (settledBotEntry) {
      recordMinimalSidebarSettledBotChats([settledBotEntry])
    }
    if (plan.kind === 'close' && row.target.kind === 'session') {
      return
    }
    clearMinimalSidebarTargetUnread(row.target, {
      status: row.status,
      unread: row.unread,
      attributedItems: row.attributedItems,
      liveCache
    })
  })
  finishClose?.(settled, stillOpen)
  return settled
}
