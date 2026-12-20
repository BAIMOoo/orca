import { useAppStore } from '@/store/index'
import { createWorkspaceTabCloseCommands } from '@/lib/workspace/tabs/close/workspace-tab-close-commands'
import { captureWorkspaceEmptiedReaction } from '@/lib/workspace/tabs/close/workspace-emptied-reaction'
import {
  ownWorkspaceEntries,
  viewedWorkspaceEntries
} from '@/lib/workspace/ownership/own-workspace-entries'
import { shouldRetainStructuredAgentSessionLaunchTab } from '@/lib/agent-session/launch/structured-agent-session-launch-registry'
import { isBotChatTab } from '@/components/bots/bot-workspace'
import {
  afterPendingTab,
  isPendingTab
} from '@/runtime/workspace-layout/intents/layout-owner-pending-tabs'
import {
  structuredAgentSessionOwnerForTab,
  structuredAgentSessionTargetForTab
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { retireStructuredAgentSessionTab } from '@/runtime/native-chat/tab-retirement/structured-agent-session-host-tab-retirement'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import { resolveVerifiedTabHost } from './minimal-sidebar-tab-status-targets'
import {
  pinRuntimePairingRevision,
  isPinnedRuntimePairingStillValid
} from './minimal-sidebar-terminal-pane-close'
import { confirmMinimalSidebarChatClose } from './minimal-sidebar-settle-confirm'
import type { MinimalSidebarSettleTabIdentity } from './minimal-sidebar-settle-tab-close'
import type { MinimalSidebarCloseResult } from './minimal-sidebar-close-recovery'

type AppState = ReturnType<typeof useAppStore.getState>

export function tabBucketsForSettleCheck(state: AppState) {
  return [
    ...ownWorkspaceEntries(state.unifiedTabsByWorktree).map(([workspaceId, tabs]) => ({
      workspaceId,
      tabs,
      viewed: false
    })),
    ...viewedWorkspaceEntries(state.unifiedTabsByWorktree).map(([workspaceId, tabs]) => ({
      workspaceId,
      tabs,
      viewed: true
    }))
  ]
}

export function verifiedSettleTabHost(state: AppState, tab: Tab) {
  const host = resolveVerifiedTabHost(state, tab, new Map())
  return host === structuredAgentSessionOwnerForTab(state, tab) ? host : null
}

function sameSession(
  left: MinimalSidebarSettleTabIdentity,
  right: MinimalSidebarSettleTabIdentity
): boolean {
  return left.hostId === right.hostId && left.sessionId === right.sessionId
}

export function countOpenChatTabs(
  state: AppState,
  identity: MinimalSidebarSettleTabIdentity
): number {
  return tabBucketsForSettleCheck(state)
    .flatMap(({ tabs }) => tabs)
    .filter((tab) => {
      if (tab.entityId !== identity.sessionId) {
        return false
      }
      const host = verifiedSettleTabHost(state, tab)
      // An unqualified view cannot prove that retiring the conversation is safe.
      return host === null || host === identity.hostId
    }).length
}

function readTab(state: AppState, identity: MinimalSidebarSettleTabIdentity) {
  const { workspaceId, tabId, sessionId, hostId } = identity
  const tabs =
    ownWorkspaceEntries(state.unifiedTabsByWorktree).find(([key]) => key === workspaceId)?.[1] ?? []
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
    verifiedSettleTabHost(state, tab) !== hostId ||
    tabBucketsForSettleCheck(state)
      .flatMap(({ tabs }) => tabs)
      .filter((item) => item.id === tabId).length !== 1
  ) {
    return null
  }
  const target = structuredAgentSessionTargetForTab(state, tab)
  return target ? { tab, tabs, target } : null
}

export async function closeMinimalSidebarSettledTab(
  identity: MinimalSidebarSettleTabIdentity,
  targets: readonly MinimalSidebarSettleTabIdentity[] = [identity]
): Promise<MinimalSidebarCloseResult> {
  const { workspaceId } = identity
  const pinned = pinRuntimePairingRevision(identity.hostId)
  if (
    !targets.length ||
    targets[0]?.tabId !== identity.tabId ||
    !sameSession(targets[0], identity) ||
    new Set(targets.map((target) => target.tabId)).size !== targets.length ||
    targets.some(
      (target) => target.workspaceId !== workspaceId || target.hostId !== identity.hostId
    )
  ) {
    return 'not_started'
  }
  const remaining = [...targets]
  const readBatch = () => {
    const state = useAppStore.getState()
    if (
      !isPinnedRuntimePairingStillValid(pinned) ||
      targets.some(
        (target) =>
          countOpenChatTabs(state, target) !==
          remaining.filter((item) => sameSession(item, target)).length
      ) ||
      targets.some((target) => !remaining.includes(target) && tabPresent(target))
    ) {
      return null
    }
    const live = remaining.map((target) => readTab(state, target))
    if (
      live.some(
        (entry, index) =>
          !entry ||
          live.some(
            (other, otherIndex) =>
              sameSession(remaining[index]!, remaining[otherIndex]!) &&
              entry.tab.executionHostId !== other?.tab.executionHostId
          )
      )
    ) {
      // preserveAgentSession requires an identically stamped sibling.
      return null
    }
    return live
  }
  const tabPresent = (target: MinimalSidebarSettleTabIdentity) =>
    tabBucketsForSettleCheck(useAppStore.getState()).some(({ tabs }) =>
      tabs.some((tab) => tab.id === target.tabId)
    )
  const whenEmptied = captureWorkspaceEmptiedReaction(workspaceId)
  const initial = readBatch()
  if (!initial) {
    return 'not_started'
  }
  let removed = false
  const failure = (): MinimalSidebarCloseResult =>
    removed || targets.some((target) => !tabPresent(target)) ? 'unconfirmed' : 'not_started'
  try {
    const confirmedSessions = new Set<string>()
    for (const entry of initial) {
      if (!entry || confirmedSessions.has(entry.tab.entityId)) {
        continue
      }
      if (!(await confirmMinimalSidebarChatClose(entry.tab))) {
        return 'not_started'
      }
      confirmedSessions.add(entry.tab.entityId)
    }
    while (remaining.length) {
      const live = readBatch()?.[0]
      if (!live) {
        return failure()
      }
      const current = remaining[0]!
      const { tabId, sessionId } = current
      let started = false
      let retirement: Promise<boolean> = Promise.resolve(true)
      if (remaining.some((other) => other !== current && sameSession(current, other))) {
        started = Boolean(
          useAppStore.getState().closeUnifiedTab(tabId, { preserveAgentSession: true })
        )
      } else {
        createWorkspaceTabCloseCommands({
          worktreeId: workspaceId,
          groupTabs: live.tabs
        }).closeItem(tabId, {
          skipRunningProcessConfirm: true,
          whenEmptied: () => {
            started = true
          }
        })
        if (started) {
          retirement = retireStructuredAgentSessionTab({
            target: live.target,
            worktreeId: workspaceId,
            sessionId
          })
        }
      }
      if (!started) {
        return failure()
      }
      const [retired, layout] = await Promise.all([
        retirement,
        new Promise<string | null>((resolve) => afterPendingTab(tabId, resolve))
      ])
      if (!tabPresent(current)) {
        removed = true
      }
      if (!retired || layout !== tabId || tabPresent(current)) {
        return failure()
      }
      remaining.shift()
    }
    if (!readBatch() || targets.some(tabPresent)) {
      return failure()
    }
    whenEmptied()
    return 'closed'
  } catch {
    return failure()
  }
}
