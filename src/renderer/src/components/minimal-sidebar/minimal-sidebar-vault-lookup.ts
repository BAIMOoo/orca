import { AI_VAULT_SCOPE_PATHS_MAX_COUNT } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  createNormalizedPathInsideOrEqualMatcher,
  normalizeRuntimePathForComparison
} from '../../../../shared/file-access/cross-platform-path'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../shared/worktree/types'
import { resolveWorktreeHostId, type MinimalSidebarRepoIndex } from './minimal-sidebar-devices'
import type {
  MinimalSidebarProjectDescriptor,
  MinimalSidebarWorktreeProjectInfo
} from './minimal-sidebar-project-catalog'

export type VaultProjectMatch = {
  readonly project: MinimalSidebarProjectDescriptor
  readonly workspaceId: string
  readonly physicalHostId?: ExecutionHostId
  readonly branchBadge?: string
}

export type HostPathMatcherEntry = {
  readonly normPath: string
  readonly matches: (normalizedCwd: string) => boolean
  readonly match: VaultProjectMatch
}

function isExcludedBotWorktree(
  wt: Worktree,
  identity: string,
  excludedWorktreeIdentities?: ReadonlySet<string>
): boolean {
  return Boolean(
    (wt.botOwner && !wt.botOwner.released) || excludedWorktreeIdentities?.has(identity)
  )
}

/** Splits scope paths into <=64-item chunks (prioritizing current-device paths) so project #65+ is never dropped (B6). */
export function chunkAiVaultScopePaths(
  scopePaths: readonly string[],
  preferredPaths?: readonly string[],
  maxPerChunk = AI_VAULT_SCOPE_PATHS_MAX_COUNT
): readonly (readonly string[])[] {
  const ordered: string[] = []
  const seen = new Set<string>()
  for (const path of [...(preferredPaths ?? []), ...scopePaths]) {
    if (path && !seen.has(path)) {
      seen.add(path)
      ordered.push(path)
    }
  }
  const chunks: (readonly string[])[] = []
  for (let i = 0; i < ordered.length; i += maxPerChunk) {
    chunks.push(ordered.slice(i, i + maxPerChunk))
  }
  return chunks
}

export function buildVaultProjectLookup(input: {
  readonly projects: readonly MinimalSidebarProjectDescriptor[]
  readonly worktrees: readonly Worktree[]
  readonly repoIndex?: MinimalSidebarRepoIndex
  readonly projectInfoByWorktreeIdentity?: ReadonlyMap<string, MinimalSidebarWorktreeProjectInfo>
  readonly excludedWorktreeIdentities?: ReadonlySet<string>
}): {
  readonly byWorktreeIdentity: ReadonlyMap<string, VaultProjectMatch>
  readonly byHostPath: ReadonlyMap<string, VaultProjectMatch>
  readonly hostPathMatchers: ReadonlyMap<ExecutionHostId, readonly HostPathMatcherEntry[]>
  readonly excludedHostPathMatchers: ReadonlyMap<
    ExecutionHostId,
    readonly ((normalizedCwd: string) => boolean)[]
  >
  readonly scopePaths: readonly string[]
  readonly scopePathsByHost: ReadonlyMap<ExecutionHostId, readonly string[]>
} {
  const byWorktreeIdentity = new Map<string, VaultProjectMatch>()
  const byHostPath = new Map<string, VaultProjectMatch>()
  const hostPathRaw = new Map<ExecutionHostId, Map<string, VaultProjectMatch>>()
  const excludedPathRaw = new Map<ExecutionHostId, Set<string>>()
  const pathSet = new Set<string>()
  const pathsByHost = new Map<ExecutionHostId, Set<string>>()
  const projectByKey = new Map(input.projects.map((project) => [project.projectKey, project]))

  const addHostScopePath = (hostId: ExecutionHostId, rawPath: string): void => {
    if (!rawPath) {
      return
    }
    pathSet.add(rawPath)
    const set = pathsByHost.get(hostId)
    if (set) {
      set.add(rawPath)
    } else {
      pathsByHost.set(hostId, new Set([rawPath]))
    }
  }

  const registerHostPath = (
    hostId: ExecutionHostId,
    rawPath: string,
    match: VaultProjectMatch
  ): void => {
    const normPath = rawPath ? normalizeRuntimePathForComparison(rawPath) : ''
    if (!normPath) {
      return
    }
    byHostPath.set(`${hostId}\u0000${normPath}`, match)
    let perHost = hostPathRaw.get(hostId)
    if (!perHost) {
      perHost = new Map()
      hostPathRaw.set(hostId, perHost)
    }
    perHost.set(normPath, match)
  }

  const registerExcludedPath = (hostId: ExecutionHostId, rawPath: string): void => {
    if (!rawPath) {
      return
    }
    const set = excludedPathRaw.get(hostId)
    if (set) {
      set.add(rawPath)
    } else {
      excludedPathRaw.set(hostId, new Set([rawPath]))
    }
  }

  for (const project of input.projects) {
    const primaryMatch: VaultProjectMatch = { project, workspaceId: project.primaryWorktreeId }
    byWorktreeIdentity.set(
      composeWorktreeHostIdentity(project.hostId, project.primaryWorktreeId),
      primaryMatch
    )
    addHostScopePath(project.hostId, project.path)
    registerHostPath(project.hostId, project.path, primaryMatch)
  }

  // Reuse catalog's deduped folder aliases so same-path FolderWorkspace history maps to its Repo project (B6).
  if (input.projectInfoByWorktreeIdentity) {
    for (const [identity, info] of input.projectInfoByWorktreeIdentity) {
      if (byWorktreeIdentity.has(identity) || input.excludedWorktreeIdentities?.has(identity)) {
        continue
      }
      const project = projectByKey.get(info.projectKey)
      if (project && info.workspaceId) {
        byWorktreeIdentity.set(identity, { project, workspaceId: info.workspaceId })
      }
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
    if (isExcludedBotWorktree(wt, identity, input.excludedWorktreeIdentities)) {
      registerExcludedPath(wtHost, wt.path)
      if (wt.runtimeOwnerEnvironmentId) {
        registerExcludedPath(`runtime:${wt.runtimeOwnerEnvironmentId}`, wt.path)
      }
      continue
    }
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
      ...(wtHost !== project.hostId ? { physicalHostId: wtHost } : {}),
      ...(branchBadge ? { branchBadge } : {})
    }
    byWorktreeIdentity.set(composeWorktreeHostIdentity(project.hostId, wt.id), match)
    byWorktreeIdentity.set(identity, match)
    addHostScopePath(project.hostId, wt.path)
    registerHostPath(project.hostId, wt.path, match)
    if (wtHost !== project.hostId) {
      registerHostPath(wtHost, wt.path, match)
    }
  }

  const hostPathMatchers = new Map<ExecutionHostId, readonly HostPathMatcherEntry[]>()
  for (const [hostId, entries] of hostPathRaw) {
    // Longest normalized path first so nested child worktrees win over their parent directory (B6).
    hostPathMatchers.set(
      hostId,
      [...entries.entries()]
        .sort((left, right) => right[0].length - left[0].length)
        .map(([normPath, match]) => ({
          normPath,
          matches: createNormalizedPathInsideOrEqualMatcher(normPath),
          match
        }))
    )
  }

  const excludedHostPathMatchers = new Map<
    ExecutionHostId,
    readonly ((normalizedCwd: string) => boolean)[]
  >()
  for (const [hostId, rawPaths] of excludedPathRaw) {
    excludedHostPathMatchers.set(
      hostId,
      [...rawPaths].map((rawPath) => createNormalizedPathInsideOrEqualMatcher(rawPath))
    )
  }

  const scopePathsByHost = new Map<ExecutionHostId, readonly string[]>()
  for (const [hostId, set] of pathsByHost) {
    scopePathsByHost.set(hostId, [...set])
  }

  return {
    byWorktreeIdentity,
    byHostPath,
    hostPathMatchers,
    excludedHostPathMatchers,
    scopePaths: [...pathSet],
    scopePathsByHost
  }
}
