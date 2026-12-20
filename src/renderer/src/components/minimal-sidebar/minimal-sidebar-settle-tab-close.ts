import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import { canDragSettleRow } from './minimal-sidebar-settlement'
import type { MinimalSidebarRow } from './minimal-sidebar-types'

export type MinimalSidebarSettleTabIdentity = {
  readonly hostId: ExecutionHostId
  readonly workspaceId: string
  readonly sessionId: string
  readonly tabId: string
}

export type MinimalSidebarSettleTabCandidate = Omit<MinimalSidebarSettleTabIdentity, 'hostId'> & {
  readonly hostId: ExecutionHostId | null
  readonly contentType: Tab['contentType']
  readonly isPinned?: boolean
  readonly isHome?: boolean
  readonly isProvisional?: boolean
  readonly isViewedReplica?: boolean
  readonly isUnverifiedHost?: boolean
}

export type MinimalSidebarSettleOnlyReason =
  | 'no_open_tab'
  | 'pinned'
  | 'provisional'
  | 'non_chat_tab'
  | 'protected_workspace'
  | 'unverified_host'

export type MinimalSidebarSettlePlan =
  | { readonly kind: 'blocked' }
  | { readonly kind: 'settle_only'; readonly reason: MinimalSidebarSettleOnlyReason }
  | {
      readonly kind: 'close'
      readonly target: MinimalSidebarSettleTabIdentity
      readonly targets: readonly MinimalSidebarSettleTabIdentity[]
    }

export function planMinimalSidebarSettleTabClose(
  row: MinimalSidebarRow,
  tabs: readonly MinimalSidebarSettleTabCandidate[]
): MinimalSidebarSettlePlan {
  if (!canDragSettleRow(row).allowed) {
    return { kind: 'blocked' }
  }
  const { target } = row
  const hostId =
    target.kind === 'session'
      ? target.hostId
      : target.kind === 'chat'
        ? target.bot.hostId
        : row.hostId
  const expectedWorkspaceId =
    target.kind === 'session'
      ? target.worktreeId
      : target.kind === 'chat'
        ? folderWorkspaceKey(target.bot.folderWorkspaceId)
        : null
  const matches = tabs.filter((tab) => {
    if (target.kind === 'session') {
      return (
        (tab.hostId === hostId || tab.hostId === null) &&
        (target.isStructuredChat
          ? tab.sessionId === target.sessionId
          : tab.workspaceId === target.worktreeId && tab.tabId === target.tabId)
      )
    }
    return (
      target.kind === 'chat' &&
      (tab.hostId === hostId || tab.hostId === null) &&
      (tab.sessionId === target.chat.chatId || tab.sessionId === target.chat.liveSessionId)
    )
  })
  if (matches.some((candidate) => candidate.isHome)) {
    return { kind: 'blocked' }
  }
  if (matches.length === 0) {
    return { kind: 'settle_only', reason: 'no_open_tab' }
  }
  if (row.isPinned || matches.some((tab) => tab.isPinned)) {
    return { kind: 'settle_only', reason: 'pinned' }
  }
  if (matches.some((tab) => tab.isProvisional)) {
    return { kind: 'settle_only', reason: 'provisional' }
  }
  if (
    matches.some((tab) => tab.contentType !== 'agent-session') ||
    (target.kind === 'session' && !target.isStructuredChat) ||
    (target.kind === 'chat' && target.chat.run)
  ) {
    return { kind: 'settle_only', reason: 'non_chat_tab' }
  }
  if (
    matches.some((tab) => tab.workspaceId !== expectedWorkspaceId || tab.isViewedReplica) ||
    (target.kind === 'session' && !matches.some((tab) => tab.tabId === target.tabId)) ||
    new Set(matches.map((tab) => tab.tabId)).size !== matches.length
  ) {
    return { kind: 'settle_only', reason: 'protected_workspace' }
  }
  if (matches.some((tab) => tab.hostId === null || tab.isUnverifiedHost)) {
    return { kind: 'settle_only', reason: 'unverified_host' }
  }
  const targets = matches.map(({ workspaceId, sessionId, tabId }) => ({
    hostId,
    workspaceId,
    sessionId,
    tabId
  }))
  return { kind: 'close', target: targets[0]!, targets }
}

export async function executeMinimalSidebarSettle(
  plan: MinimalSidebarSettlePlan,
  close: (
    target: MinimalSidebarSettleTabIdentity,
    targets: readonly MinimalSidebarSettleTabIdentity[]
  ) => Promise<boolean>,
  settle: () => void
): Promise<boolean> {
  if (plan.kind === 'blocked') {
    return false
  }
  if (plan.kind === 'close') {
    try {
      if (!(await close(plan.target, plan.targets))) {
        return false
      }
    } catch {
      return false
    }
  }
  settle()
  return true
}
