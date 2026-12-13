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

export type MinimalSidebarSettleTabCandidate = MinimalSidebarSettleTabIdentity & {
  readonly contentType: Tab['contentType']
  readonly isPinned?: boolean
  readonly isHome?: boolean
  readonly isProvisional?: boolean
}

export type MinimalSidebarSettlePlan =
  | { readonly kind: 'blocked' }
  | { readonly kind: 'settle_only' }
  | { readonly kind: 'close'; readonly target: MinimalSidebarSettleTabIdentity }

export function planMinimalSidebarSettleTabClose(
  row: MinimalSidebarRow,
  tabs: readonly MinimalSidebarSettleTabCandidate[]
): MinimalSidebarSettlePlan {
  if (!canDragSettleRow(row).allowed) {
    return { kind: 'blocked' }
  }
  const { target } = row
  const matches = tabs.filter((tab) => {
    if (target.kind === 'session') {
      return (
        target.isStructuredChat &&
        tab.hostId === target.hostId &&
        tab.sessionId === target.sessionId
      )
    }
    return (
      target.kind === 'chat' &&
      !target.chat.run &&
      tab.hostId === target.bot.hostId &&
      (tab.sessionId === target.chat.chatId || tab.sessionId === target.chat.liveSessionId)
    )
  })
  const [tab] = matches
  if (matches.some((candidate) => candidate.isHome)) {
    return { kind: 'blocked' }
  }
  if (
    matches.length !== 1 ||
    !tab ||
    tab.contentType !== 'agent-session' ||
    row.isPinned ||
    tab.isPinned ||
    tab.isProvisional ||
    (target.kind === 'session' &&
      (tab.workspaceId !== target.worktreeId || tab.tabId !== target.tabId)) ||
    (target.kind === 'chat' && tab.workspaceId !== folderWorkspaceKey(target.bot.folderWorkspaceId))
  ) {
    return { kind: 'settle_only' }
  }
  const { hostId, workspaceId, sessionId, tabId } = tab
  return { kind: 'close', target: { hostId, workspaceId, sessionId, tabId } }
}

export async function executeMinimalSidebarSettle(
  plan: MinimalSidebarSettlePlan,
  close: (target: MinimalSidebarSettleTabIdentity) => Promise<boolean>,
  settle: () => void
): Promise<boolean> {
  if (plan.kind === 'blocked') {
    return false
  }
  if (plan.kind === 'close') {
    try {
      if (!(await close(plan.target))) {
        return false
      }
    } catch {
      return false
    }
  }
  settle()
  return true
}
