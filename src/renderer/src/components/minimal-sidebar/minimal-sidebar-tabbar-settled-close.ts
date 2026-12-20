import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import { isBotChatTab } from '@/components/bots/bot-workspace'
import { createWorkspaceTabCloseCommands } from '@/lib/workspace/tabs/close/workspace-tab-close-commands'
import { captureWorkspaceEmptiedReaction } from '@/lib/workspace/tabs/close/workspace-emptied-reaction'
import { closeTerminalTab } from '@/components/terminal/tab-lifecycle/terminal-tab-actions'
import { resolveTerminalCloseTarget } from '@/components/terminal/tab-lifecycle/terminal-close-target'
import {
  ownWorkspaceEntries,
  viewedWorkspaceEntries
} from '@/lib/workspace/ownership/own-workspace-entries'
import {
  afterPendingTab,
  isPendingTab
} from '@/runtime/workspace-layout/intents/layout-owner-pending-tabs'
import { structuredAgentSessionTargetForTab } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { shouldRetainStructuredAgentSessionLaunchTab } from '@/lib/agent-session/launch/structured-agent-session-launch-registry'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import {
  lookupMinimalTabStatus,
  type MinimalSidebarTabStatusIndex
} from './minimal-sidebar-tab-status'
import { confirmMinimalSidebarChatClose } from './minimal-sidebar-settle-confirm'
import {
  pinRuntimePairingRevision,
  isPinnedRuntimePairingStillValid
} from './minimal-sidebar-terminal-pane-close'
import type { MinimalTabStatusSource } from './use-minimal-sidebar-tab-status'
import {
  tabBucketsForSettleCheck,
  verifiedSettleTabHost
} from './minimal-sidebar-settle-target-close'
import { resolveVerifiedTabHost } from './minimal-sidebar-tab-status-targets'

export function selectClosableSettledTabsInGroup(
  state: AppState,
  index: MinimalSidebarTabStatusIndex | null,
  worktreeId: string,
  groupId: string
): Tab[] {
  if (!index) {
    return []
  }
  const [owned] = ownWorkspaceEntries({
    [worktreeId]: state.unifiedTabsByWorktree[worktreeId] ?? []
  })
  return (owned?.[1] ?? []).filter(
    (tab) =>
      tab.worktreeId === worktreeId &&
      tab.groupId === groupId &&
      !tab.isPinned &&
      (tab.contentType === 'agent-session' || tab.contentType === 'terminal') &&
      lookupMinimalTabStatus(index, worktreeId, tab.contentType, tab.id, tab.entityId) ===
        'settled' &&
      !isBotChatTab(tab, state)
  )
}

export async function closeSettledTabsInGroup(
  source: MinimalTabStatusSource,
  worktreeId: string,
  groupId: string
): Promise<void> {
  const select = () =>
    selectClosableSettledTabsInGroup(
      useAppStore.getState(),
      source.getSnapshot(),
      worktreeId,
      groupId
    )
  const whenEmptied = captureWorkspaceEmptiedReaction(worktreeId)
  for (const requested of select()) {
    const read = () => {
      const state = useAppStore.getState()
      const tab = select().find(
        (item) =>
          item.id === requested.id &&
          item.entityId === requested.entityId &&
          item.contentType === requested.contentType &&
          item.executionHostId === requested.executionHostId
      )
      if (
        !tab ||
        isPendingTab(tab.id) ||
        tabBucketsForSettleCheck(state).some(({ tabs }) =>
          tabs.some(
            (other) =>
              other !== tab &&
              (other.id === tab.id ||
                (tab.contentType === 'terminal' &&
                  other.contentType === 'terminal' &&
                  (other.id === tab.entityId || other.entityId === tab.entityId)))
          )
        )
      ) {
        return null
      }
      return tab
    }
    const tab = read()
    if (!tab) {
      continue
    }
    if (tab.contentType === 'terminal') {
      const before = useAppStore.getState()
      const host = resolveVerifiedTabHost(before, tab, new Map())
      if (!host) {
        continue
      }
      const pairing = pinRuntimePairingRevision(host)
      const canClose = () => {
        const current = useAppStore.getState()
        const live = read()
        return (
          live !== null &&
          resolveVerifiedTabHost(current, live, new Map()) === host &&
          isPinnedRuntimePairingStillValid(pairing) &&
          resolveTerminalCloseTarget(current, live.entityId, undefined)?.worktreeId ===
            worktreeId &&
          ![
            ...ownWorkspaceEntries(current.tabsByWorktree),
            ...viewedWorkspaceEntries(current.tabsByWorktree)
          ].some(
            ([key, tabs]) => key !== worktreeId && tabs.some((other) => other.id === live.entityId)
          )
        )
      }
      if (!canClose()) {
        continue
      }
      // The terminal command exposes a final guard after the native process/pin prompts.
      await new Promise<void>((resolve) => {
        closeTerminalTab(tab.entityId, {
          reason: 'user',
          beforeClose: canClose,
          onClosed: () => {
            afterPendingTab(tab.id, () => {
              whenEmptied()
              resolve()
            })
          },
          onCancel: resolve
        })
      })
      continue
    }
    const initial = useAppStore.getState()
    const host = verifiedSettleTabHost(initial, tab)
    if (
      !host ||
      !structuredAgentSessionTargetForTab(initial, tab) ||
      shouldRetainStructuredAgentSessionLaunchTab(worktreeId, tab.entityId)
    ) {
      continue
    }
    const pairing = pinRuntimePairingRevision(host)
    if (
      !isPinnedRuntimePairingStillValid(pairing) ||
      !(await confirmMinimalSidebarChatClose(tab))
    ) {
      continue
    }
    const live = read()
    const state = useAppStore.getState()
    if (
      !live ||
      verifiedSettleTabHost(state, live) !== host ||
      !isPinnedRuntimePairingStillValid(pairing) ||
      shouldRetainStructuredAgentSessionLaunchTab(worktreeId, live.entityId)
    ) {
      continue
    }
    const siblings = tabBucketsForSettleCheck(state)
      .flatMap(({ tabs }) => tabs)
      .filter(
        (other) =>
          other !== live &&
          other.contentType === 'agent-session' &&
          other.entityId === live.entityId &&
          (verifiedSettleTabHost(state, other) === host || !verifiedSettleTabHost(state, other))
      )
    let started = false
    if (siblings.length) {
      if (
        !siblings.some(
          (other) =>
            other.worktreeId === worktreeId && other.executionHostId === live.executionHostId
        )
      ) {
        continue
      }
      started = Boolean(state.closeUnifiedTab(live.id, { preserveAgentSession: true }))
    } else {
      createWorkspaceTabCloseCommands({
        worktreeId,
        groupTabs: state.unifiedTabsByWorktree[worktreeId] ?? []
      }).closeItem(live.id, {
        skipRunningProcessConfirm: true,
        whenEmptied: () => {
          started = true
        }
      })
    }
    if (started) {
      await new Promise<void>((resolve) =>
        afterPendingTab(live.id, (outcome) => {
          if (outcome === live.id) {
            whenEmptied()
          }
          resolve()
        })
      )
    }
  }
}
