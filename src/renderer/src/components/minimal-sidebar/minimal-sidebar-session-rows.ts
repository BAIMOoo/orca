import type { MinimalSidebarCompletionEvidence } from './minimal-sidebar-read-ledger'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../shared/worktree/types'
import {
  resolveDeviceLabel,
  resolveWorktreeHostId,
  type MinimalSidebarRepoIndex
} from './minimal-sidebar-devices'
import type { MinimalSidebarWorktreeProjectInfo } from './minimal-sidebar-project-catalog'
import { isSessionSelected } from './minimal-sidebar-row-classification'
import type { MinimalSidebarActiveSelection } from './minimal-sidebar-rows'
import type { MinimalSidebarRow, MinimalSidebarStatus } from './minimal-sidebar-types'

export type MinimalSidebarWorkspaceTabSnapshot = {
  readonly tabId: string
  readonly worktreeId: string
  readonly hostId: ExecutionHostId
  readonly paneKey: string
  readonly sessionId: string | null
  readonly providerSessionId?: string | null
  readonly isStructuredChat: boolean
  readonly agent?: string
  readonly title: string
  readonly summary: string
  readonly isPinned: boolean
  readonly status: MinimalSidebarStatus
  readonly completionEvidence?: MinimalSidebarCompletionEvidence
  readonly observedEntry?: boolean
  readonly activityEventAt?: number
  readonly endedWithoutCompletion?: boolean
  readonly unread: boolean
  readonly lastActivityAt: number
}

export function collectAllOpenSessionKeys(
  workspaceTabsByIdentity: ReadonlyMap<string, readonly MinimalSidebarWorkspaceTabSnapshot[]>,
  projectInfoByWorktreeIdentity: ReadonlyMap<string, MinimalSidebarWorktreeProjectInfo>
): ReadonlySet<string> {
  const keys = new Set<string>()
  for (const [identity, tabs] of workspaceTabsByIdentity) {
    const scopeHost = projectInfoByWorktreeIdentity.get(identity)?.hostId
    for (const tab of tabs) {
      if (tab.sessionId) {
        keys.add(`${tab.hostId}\u0000${tab.sessionId}`)
        if (scopeHost) {
          keys.add(`${scopeHost}\u0000${tab.sessionId}`)
        }
      }
      if (tab.providerSessionId) {
        keys.add(`${tab.hostId}\u0000${tab.providerSessionId}`)
        if (scopeHost) {
          keys.add(`${scopeHost}\u0000${tab.providerSessionId}`)
        }
      }
    }
  }
  return keys
}

/**
 * Projects actual open manual agent/chat tabs across worktrees into flat Session rows.
 * - Zero-tab worktrees produce ZERO rows (no ghost `v0-1` placeholders — Invariant 1).
 * - Bot-owned Git worker worktrees are excluded so Mode A never leaks Bot workers into Sessions (B9).
 * - Paired-HUB SSH worktrees inherit their owning Project's `runtime:<hub>` scope host (B11).
 */
export function assembleWorkspaceSessionRows(input: {
  readonly worktrees: readonly Worktree[]
  readonly excludedWorktreeIdentities?: ReadonlySet<string>
  readonly workspaceTabsByIdentity: ReadonlyMap<
    string,
    readonly MinimalSidebarWorkspaceTabSnapshot[]
  >
  readonly projectInfoByWorktreeIdentity: ReadonlyMap<string, MinimalSidebarWorktreeProjectInfo>
  readonly repoIndex: MinimalSidebarRepoIndex
  readonly hostLabels: ReadonlyMap<ExecutionHostId, string>
  readonly deviceAliases?: Readonly<Record<string, string>>
  readonly active: MinimalSidebarActiveSelection
  readonly localDeviceLabel: string
}): readonly MinimalSidebarRow[] {
  const rows: MinimalSidebarRow[] = []

  for (const worktree of input.worktrees) {
    if (worktree.isArchived || (worktree.botOwner && !worktree.botOwner.released)) {
      continue
    }
    const physicalHostId = resolveWorktreeHostId(worktree, input.repoIndex)
    const identity = composeWorktreeHostIdentity(physicalHostId, worktree.id)
    if (input.excludedWorktreeIdentities?.has(identity)) {
      continue
    }
    const tabs = input.workspaceTabsByIdentity.get(identity)
    if (!tabs || tabs.length === 0) {
      continue
    }
    const projectInfo = input.projectInfoByWorktreeIdentity.get(identity)
    if (!projectInfo) {
      continue
    }
    const scopeHostId = projectInfo.hostId ?? physicalHostId
    const cleanBranch = worktree.branch.replace(/^refs\/heads\//, '').trim()
    const isChildBranch = !projectInfo.isFolder && !worktree.isMainWorktree
    const branchBadge = isChildBranch ? cleanBranch || worktree.displayName.trim() : undefined
    const hostLabel = resolveDeviceLabel(
      scopeHostId,
      input.hostLabels,
      input.localDeviceLabel,
      input.deviceAliases
    )

    const seenRowIds = new Set<string>()
    for (const tab of tabs) {
      // Include `paneKey` for non-session terminal panes so split panes in one tab have distinct identities & settlement keys (B5).
      const tabKey = `tab:${scopeHostId}\u0000${worktree.id}\u0000${tab.tabId}\u0000${tab.paneKey}`
      const baseKey = tab.sessionId ? `session:${scopeHostId}\u0000${tab.sessionId}` : tabKey
      const rowId = seenRowIds.has(baseKey) ? `${baseKey}\u0000${tab.paneKey}` : baseKey
      seenRowIds.add(rowId)
      rows.push({
        id: rowId,
        settlementKey: rowId,
        kind: 'session',
        isPinned: tab.isPinned,
        projectKey: projectInfo.projectKey,
        projectName: projectInfo.projectName,
        ...(branchBadge ? { branchBadge } : {}),
        sessionId: tab.sessionId,
        botKey: null,
        botId: null,
        botName: null,
        hostId: scopeHostId,
        hostLabel,
        title: tab.title,
        summary: tab.summary || worktree.comment.trim() || worktree.path,
        status: tab.status,
        ...(!tab.isStructuredChat && rowId !== tabKey ? { completionAlias: tabKey } : {}),
        ...(tab.observedEntry
          ? { completionEvidence: tab.completionEvidence ? [tab.completionEvidence] : [] }
          : {}),
        ...(tab.activityEventAt ? { activityEventAt: tab.activityEventAt } : {}),
        ...(tab.endedWithoutCompletion ? { endedWithoutCompletion: true } : {}),
        unread: tab.unread,
        lastActivityAt: tab.lastActivityAt || worktree.lastActivityAt,
        repoName: projectInfo.projectName,
        branch: cleanBranch,
        path: worktree.path,
        selected: isSessionSelected(
          {
            worktreeId: worktree.id,
            hostId: scopeHostId,
            tabId: tab.tabId,
            sessionId: tab.sessionId
          },
          input.active
        ),
        target: {
          kind: 'session',
          worktreeId: worktree.id,
          hostId: physicalHostId,
          tabId: tab.tabId,
          paneKey: tab.paneKey,
          sessionId: tab.sessionId,
          ...(tab.providerSessionId ? { providerSessionId: tab.providerSessionId } : {}),
          isStructuredChat: tab.isStructuredChat,
          ...(tab.agent ? { agent: tab.agent } : {}),
          worktree
        }
      })
    }
  }

  return rows
}
