import {
  isAiVaultAgent,
  isAiVaultSessionResumableContent,
  type AiVaultListResult,
  type AiVaultSession
} from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { normalizeRuntimePathForComparison } from '../../../../shared/file-access/cross-platform-path'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../shared/worktree/types'
import { resolveWorktreeHostId, type MinimalSidebarRepoIndex } from './minimal-sidebar-devices'
import type { MinimalSidebarProjectDescriptor } from './minimal-sidebar-project-catalog'
import type { MinimalSidebarClosedSession } from './minimal-sidebar-types'

export type VaultProjectMatch = {
  readonly project: MinimalSidebarProjectDescriptor
  readonly workspaceId: string
  readonly branchBadge?: string
}

export function buildVaultProjectLookup(input: {
  readonly projects: readonly MinimalSidebarProjectDescriptor[]
  readonly worktrees: readonly Worktree[]
  readonly repoIndex?: MinimalSidebarRepoIndex
}): {
  readonly byWorktreeIdentity: ReadonlyMap<string, VaultProjectMatch>
  readonly byHostPath: ReadonlyMap<string, VaultProjectMatch>
  readonly scopePaths: readonly string[]
} {
  const byWorktreeIdentity = new Map<string, VaultProjectMatch>()
  const byHostPath = new Map<string, VaultProjectMatch>()
  const pathSet = new Set<string>()

  for (const project of input.projects) {
    const primaryMatch: VaultProjectMatch = {
      project,
      workspaceId: project.primaryWorktreeId
    }
    byWorktreeIdentity.set(
      composeWorktreeHostIdentity(project.hostId, project.primaryWorktreeId),
      primaryMatch
    )
    if (project.path) {
      pathSet.add(project.path)
      byHostPath.set(
        `${project.hostId}\u0000${normalizeRuntimePathForComparison(project.path)}`,
        primaryMatch
      )
    }
  }

  for (const wt of input.worktrees) {
    if (wt.isArchived) {
      continue
    }
    const wtHost = input.repoIndex
      ? resolveWorktreeHostId(wt, input.repoIndex)
      : (wt.hostId ?? 'local')
    const identity = composeWorktreeHostIdentity(wtHost, wt.id)
    const project =
      byWorktreeIdentity.get(identity)?.project ??
      input.projects.find(
        (candidate) =>
          candidate.hostId === wtHost && candidate.repo && candidate.repo.id === wt.repoId
      ) ??
      input.projects.find(
        (candidate) =>
          candidate.repo &&
          candidate.repo.id === wt.repoId &&
          wt.runtimeOwnerEnvironmentId &&
          candidate.hostId === `runtime:${wt.runtimeOwnerEnvironmentId}`
      )
    if (!project) {
      continue
    }
    const cleanBranch = wt.branch.replace(/^refs\/heads\//, '').trim()
    const branchBadge =
      project.sourceKind === 'repo' && !wt.isMainWorktree
        ? cleanBranch || wt.displayName.trim() || undefined
        : undefined
    const match: VaultProjectMatch = {
      project,
      workspaceId: wt.id,
      ...(branchBadge ? { branchBadge } : {})
    }
    byWorktreeIdentity.set(composeWorktreeHostIdentity(project.hostId, wt.id), match)
    byWorktreeIdentity.set(identity, match)
    if (wt.path) {
      pathSet.add(wt.path)
      const normPath = normalizeRuntimePathForComparison(wt.path)
      byHostPath.set(`${project.hostId}\u0000${normPath}`, match)
      byHostPath.set(`${wtHost}\u0000${normPath}`, match)
    }
  }

  return { byWorktreeIdentity, byHostPath, scopePaths: [...pathSet] }
}

export function mapAiVaultResultToClosedSessions(input: {
  readonly sessions: readonly AiVaultSession[]
  readonly projects: readonly MinimalSidebarProjectDescriptor[]
  readonly worktrees: readonly Worktree[]
  readonly repoIndex?: MinimalSidebarRepoIndex
  readonly deletedSessionKeys: ReadonlySet<string>
}): readonly MinimalSidebarClosedSession[] {
  const { byWorktreeIdentity, byHostPath } = buildVaultProjectLookup(input)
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
      match =
        byWorktreeIdentity.get(composeWorktreeHostIdentity(session.executionHostId, workspaceId)) ??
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
      for (const candidatePath of candidatePaths) {
        match = byHostPath.get(
          `${session.executionHostId}\u0000${normalizeRuntimePathForComparison(candidatePath)}`
        )
        if (match) {
          break
        }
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
      workspaceId: match.workspaceId,
      hostId: match.project.hostId,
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
      closedAt: timestamp
    })
  }
  return mapped
}

/** Reconciles persisted local closedSessions against a clean authoritative AI Vault scan so externally deleted sessions vanish (B7). */
export function findExternallyDeletedClosedSessionKeys(input: {
  readonly storedClosedSessions: Readonly<Record<string, MinimalSidebarClosedSession>>
  readonly authoritativeResult: AiVaultListResult
  readonly limit: number
}): readonly string[] {
  if (
    input.authoritativeResult.cancelled ||
    input.authoritativeResult.wslReaderPreparing ||
    input.authoritativeResult.sessions.length >= input.limit
  ) {
    return []
  }
  const failedHosts = new Set<string>()
  for (const issue of input.authoritativeResult.issues) {
    if (issue.kind !== 'notice' && issue.executionHostId) {
      failedHosts.add(issue.executionHostId)
    }
  }
  const liveVaultKeys = new Set<string>()
  for (const session of input.authoritativeResult.sessions) {
    const sid = session.structuredSession?.sessionId ?? session.sessionId
    if (sid) {
      liveVaultKeys.add(`session:${session.executionHostId}\u0000${sid}`)
    }
  }
  const stale: string[] = []
  for (const [key, stored] of Object.entries(input.storedClosedSessions)) {
    if (failedHosts.has(stored.hostId)) {
      continue
    }
    if (!liveVaultKeys.has(key)) {
      stale.push(key)
    }
  }
  return stale
}

/** Deletes a non-structured CLI session's persisted AI Vault record (looking it up first when `filePath` is not yet cached — B5). */
export async function deleteTerminalAiVaultRecord(args: {
  readonly sessionId: string
  readonly hostId: ExecutionHostId
  readonly path: string
  readonly agent?: string
  readonly filePath?: string
  readonly hostPairingRevision?: number
}): Promise<boolean> {
  if (typeof window === 'undefined' || typeof window.api?.aiVault?.deleteSession !== 'function') {
    return true
  }
  let agent = args.agent && isAiVaultAgent(args.agent) ? args.agent : undefined
  let filePath = args.filePath
  let pairingRevision = args.hostPairingRevision

  if ((!agent || !filePath) && typeof window.api.aiVault.listSessions === 'function') {
    try {
      const listed = await window.api.aiVault.listSessions({
        executionHostScope: args.hostId,
        ...(args.path ? { scopePaths: [args.path], scopeOnly: true } : {}),
        limit: 100
      })
      const match = listed.sessions.find((candidate) => candidate.sessionId === args.sessionId)
      if (!match) {
        return true
      }
      agent = match.agent
      filePath = match.filePath
      pairingRevision = match.hostPairingRevision
    } catch {
      return true
    }
  }
  if (!agent || !filePath) {
    return true
  }
  try {
    const result = await window.api.aiVault.deleteSession({
      agent,
      sessionId: args.sessionId,
      filePath,
      executionHostId: args.hostId,
      ...(pairingRevision !== undefined
        ? { expectedEnvironmentPairingRevision: pairingRevision }
        : {})
    })
    return result.outcome === 'deleted'
  } catch {
    return false
  }
}
