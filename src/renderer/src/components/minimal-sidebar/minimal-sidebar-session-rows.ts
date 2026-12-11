import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../shared/worktree/types'
import {
  resolveDeviceLabel,
  resolveWorktreeHostId,
  type MinimalSidebarRepoIndex
} from './minimal-sidebar-devices'
import { isSessionSelected } from './minimal-sidebar-row-classification'
import type { MinimalSidebarActiveSelection } from './minimal-sidebar-rows'
import type { MinimalSidebarRow, MinimalSidebarStatus } from './minimal-sidebar-types'

export type MinimalSidebarWorkspaceTabSnapshot = {
  readonly tabId: string
  readonly worktreeId: string
  readonly hostId: ExecutionHostId
  readonly paneKey: string
  readonly sessionId: string | null
  readonly isStructuredChat: boolean
  readonly agent?: string
  readonly title: string
  readonly summary: string
  readonly isPinned: boolean
  readonly status: MinimalSidebarStatus
  readonly unread: boolean
  readonly lastActivityAt: number
}

/**
 * Projects actual open agent/chat tabs across worktrees into flat Session rows.
 * Zero-tab worktrees produce ZERO rows (no ghost `v0-1` placeholders — Invariant 1).
 */
export function assembleWorkspaceSessionRows(input: {
  readonly worktrees: readonly Worktree[]
  readonly workspaceTabsByIdentity: ReadonlyMap<
    string,
    readonly MinimalSidebarWorkspaceTabSnapshot[]
  >
  readonly projectInfoByWorktreeIdentity: ReadonlyMap<
    string,
    { readonly projectKey: string; readonly projectName: string; readonly isFolder: boolean }
  >
  readonly repoIndex: MinimalSidebarRepoIndex
  readonly hostLabels: ReadonlyMap<ExecutionHostId, string>
  readonly deviceAliases?: Readonly<Record<string, string>>
  readonly active: MinimalSidebarActiveSelection
  readonly localDeviceLabel: string
}): readonly MinimalSidebarRow[] {
  const rows: MinimalSidebarRow[] = []

  for (const worktree of input.worktrees) {
    if (worktree.isArchived) {
      continue
    }
    const hostId = resolveWorktreeHostId(worktree, input.repoIndex)
    const identity = composeWorktreeHostIdentity(hostId, worktree.id)
    const tabs = input.workspaceTabsByIdentity.get(identity)
    if (!tabs || tabs.length === 0) {
      continue
    }
    const projectInfo = input.projectInfoByWorktreeIdentity.get(identity)
    if (!projectInfo) {
      continue
    }
    const cleanBranch = worktree.branch.replace(/^refs\/heads\//, '').trim()
    const isChildBranch = !projectInfo.isFolder && !worktree.isMainWorktree
    const branchBadge = isChildBranch ? cleanBranch || worktree.displayName.trim() : undefined
    const hostLabel = resolveDeviceLabel(
      hostId,
      input.hostLabels,
      input.localDeviceLabel,
      input.deviceAliases
    )

    for (const tab of tabs) {
      const settlementKey = tab.sessionId
        ? `session:${hostId}\u0000${tab.sessionId}`
        : `tab:${hostId}\u0000${worktree.id}\u0000${tab.tabId}`
      rows.push({
        id: settlementKey,
        settlementKey,
        kind: 'session',
        isPinned: tab.isPinned,
        projectKey: projectInfo.projectKey,
        projectName: projectInfo.projectName,
        ...(branchBadge ? { branchBadge } : {}),
        sessionId: tab.sessionId,
        botKey: null,
        botId: null,
        botName: null,
        hostId,
        hostLabel,
        title: tab.title,
        summary: tab.summary || worktree.comment.trim() || worktree.path,
        status: tab.status,
        unread: tab.unread,
        lastActivityAt: tab.lastActivityAt || worktree.lastActivityAt,
        repoName: projectInfo.projectName,
        branch: cleanBranch,
        path: worktree.path,
        selected: isSessionSelected(
          {
            worktreeId: worktree.id,
            hostId,
            tabId: tab.tabId,
            sessionId: tab.sessionId
          },
          input.active
        ),
        target: {
          kind: 'session',
          worktreeId: worktree.id,
          hostId,
          tabId: tab.tabId,
          paneKey: tab.paneKey,
          sessionId: tab.sessionId,
          isStructuredChat: tab.isStructuredChat,
          ...(tab.agent ? { agent: tab.agent } : {}),
          worktree
        }
      })
    }
  }

  return rows
}
