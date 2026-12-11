import {
  isAiVaultSessionResumableContent,
  type AiVaultSession
} from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { normalizeRuntimePathForComparison } from '../../../../shared/file-access/cross-platform-path'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../shared/worktree/types'
import { resolveWorktreeHostId, type MinimalSidebarRepoIndex } from './minimal-sidebar-devices'
import type {
  MinimalSidebarProjectDescriptor,
  MinimalSidebarWorktreeProjectInfo
} from './minimal-sidebar-project-catalog'
import type { MinimalSidebarClosedSession } from './minimal-sidebar-types'
import { buildVaultProjectLookup, type VaultProjectMatch } from './minimal-sidebar-vault-lookup'

export {
  buildVaultProjectLookup,
  chunkAiVaultScopePaths,
  type VaultProjectMatch
} from './minimal-sidebar-vault-lookup'
export {
  deleteTerminalAiVaultRecord,
  findExternallyDeletedClosedSessionKeys,
  mergeBatchedVaultResults,
  reconcileClosedSessionsAgainstVault,
  type MinimalSidebarVaultReconcileHostInfo,
  type MinimalSidebarVaultUnverifiedSession
} from './minimal-sidebar-vault-reconciliation'

export function mapAiVaultResultToClosedSessions(input: {
  readonly sessions: readonly AiVaultSession[]
  readonly projects: readonly MinimalSidebarProjectDescriptor[]
  readonly worktrees: readonly Worktree[]
  readonly repoIndex?: MinimalSidebarRepoIndex
  readonly projectInfoByWorktreeIdentity?: ReadonlyMap<string, MinimalSidebarWorktreeProjectInfo>
  readonly excludedWorktreeIdentities?: ReadonlySet<string>
  readonly deletedSessionKeys: ReadonlySet<string>
}): readonly MinimalSidebarClosedSession[] {
  const { byWorktreeIdentity, byHostPath, hostPathMatchers, excludedHostPathMatchers } =
    buildVaultProjectLookup(input)
  const botOwnedWorktreeIdentities = new Set<string>(input.excludedWorktreeIdentities ?? [])
  for (const wt of input.worktrees) {
    if (wt.botOwner && !wt.botOwner.released) {
      const wtHost = input.repoIndex
        ? resolveWorktreeHostId(wt, input.repoIndex)
        : (wt.hostId ?? 'local')
      botOwnedWorktreeIdentities.add(composeWorktreeHostIdentity(wtHost, wt.id))
      if (wt.runtimeOwnerEnvironmentId) {
        botOwnedWorktreeIdentities.add(
          composeWorktreeHostIdentity(`runtime:${wt.runtimeOwnerEnvironmentId}`, wt.id)
        )
      }
    }
  }
  const mapped: MinimalSidebarClosedSession[] = []

  for (const session of input.sessions) {
    const isStructured = Boolean(session.structuredSession)
    if (!isStructured && (!session.resumeCommand || !isAiVaultSessionResumableContent(session))) {
      continue
    }
    const sessionId = session.structuredSession?.sessionId ?? session.sessionId
    if (!sessionId) {
      continue
    }
    const key = `session:${session.executionHostId}\u0000${sessionId}`
    if (input.deletedSessionKeys.has(key)) {
      continue
    }

    let match: VaultProjectMatch | undefined
    if (session.structuredSession) {
      const { workspaceId } = session.structuredSession
      const hostIdentity = composeWorktreeHostIdentity(session.executionHostId, workspaceId)
      // Exclude Bot worker worktrees before fallback prefix matching so active/closed workers never leak into Sessions (N5).
      if (botOwnedWorktreeIdentities.has(hostIdentity)) {
        continue
      }
      match =
        byWorktreeIdentity.get(hostIdentity) ??
        (() => {
          const fallbackProject = input.projects.find(
            (candidate) =>
              candidate.hostId === session.executionHostId &&
              Boolean(candidate.repo && workspaceId.startsWith(`${candidate.repo.id}::`))
          )
          return fallbackProject ? { project: fallbackProject, workspaceId } : undefined
        })()
    } else {
      const candidatePaths = [session.cwd, ...(session.cwdAliases ?? [])].filter(
        (value): value is string => Boolean(value)
      )
      const excludedMatchers = excludedHostPathMatchers.get(session.executionHostId) ?? []
      const hostMatchers = hostPathMatchers.get(session.executionHostId) ?? []
      let isInsideExcludedWorker = false
      for (const candidatePath of candidatePaths) {
        const normPath = normalizeRuntimePathForComparison(candidatePath)
        if (!normPath) {
          continue
        }
        if (excludedMatchers.some((matchesExcluded) => matchesExcluded(normPath))) {
          isInsideExcludedWorker = true
          break
        }
        match =
          byHostPath.get(`${session.executionHostId}\u0000${normPath}`) ??
          hostMatchers.find((entry) => entry.matches(normPath))?.match
        if (match) {
          break
        }
      }
      if (isInsideExcludedWorker) {
        continue
      }
    }
    if (!match) {
      continue
    }

    const timestamp = Date.parse(session.updatedAt || session.modifiedAt || '') || Date.now()
    const branchBadge =
      match.branchBadge ??
      (session.branch && match.workspaceId !== match.project.primaryWorktreeId
        ? session.branch
        : undefined)
    mapped.push({
      sessionId,
      ...(!isStructured ? { providerSessionId: session.sessionId } : {}),
      workspaceId: match.workspaceId,
      hostId: match.project.hostId,
      ...(match.physicalHostId ? { physicalHostId: match.physicalHostId } : {}),
      projectKey: match.project.projectKey,
      projectName: match.project.name,
      ...(branchBadge ? { branchBadge } : {}),
      title: session.title.trim() || sessionId.slice(0, 8),
      agent: session.agent,
      isStructuredChat: isStructured,
      ...(session.filePath ? { filePath: session.filePath } : {}),
      ...(!isStructured && session.resumeCommand ? { resumeCommand: session.resumeCommand } : {}),
      ...(session.hostPairingRevision !== undefined
        ? { hostPairingRevision: session.hostPairingRevision }
        : {}),
      path: session.cwd || match.project.path,
      lastActivityAt: timestamp,
      closedAt: timestamp
    })
  }
  return mapped
}
