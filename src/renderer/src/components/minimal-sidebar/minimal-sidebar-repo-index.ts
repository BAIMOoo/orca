import {
  canonicalExecutionHostId,
  getRepoExecutionHostId,
  getWorktreeExecutionHostId,
  normalizeHostPart,
  parseExecutionHostId,
  toRuntimeExecutionHostId,
  toSshExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { LineageChildRef } from '../../../../shared/sidebar-list/row-types'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../shared/worktree/types'

export type MinimalSidebarRepoIndex = {
  readonly byHostAndId: ReadonlyMap<string, Repo>
  readonly byRuntimeSshAndId: ReadonlyMap<string, Repo>
  readonly fallbackById: ReadonlyMap<string, Repo>
}

export function repoHostKey(hostId: ExecutionHostId, repoId: string): string {
  return `${canonicalExecutionHostId(hostId) ?? hostId}\u0000${repoId}`
}

function runtimeSshRepoKey(
  runtimeHostId: ExecutionHostId,
  sshHostId: ExecutionHostId,
  repoId: string
): string {
  return `${canonicalExecutionHostId(runtimeHostId) ?? runtimeHostId}\u0000${canonicalExecutionHostId(sshHostId) ?? sshHostId}\u0000${repoId}`
}

export function buildMinimalSidebarRepoIndex(repos: readonly Repo[]): MinimalSidebarRepoIndex {
  const byHostAndId = new Map<string, Repo>()
  const byRuntimeSshAndId = new Map<string, Repo>()
  const ownStoreById = new Map<string, Repo | null>()
  const uniqueById = new Map<string, Repo | null>()

  for (const repo of repos) {
    const hostId = getRepoExecutionHostId(repo)
    const parsedHost = parseExecutionHostId(hostId)
    const nestedSshTarget =
      parsedHost?.kind === 'runtime' ? normalizeHostPart(repo.connectionId) : null
    if (nestedSshTarget) {
      byRuntimeSshAndId.set(
        runtimeSshRepoKey(hostId, toSshExecutionHostId(nestedSshTarget), repo.id),
        repo
      )
      const runtimeKey = repoHostKey(hostId, repo.id)
      if (!byHostAndId.has(runtimeKey)) {
        byHostAndId.set(runtimeKey, repo)
      }
    } else {
      byHostAndId.set(repoHostKey(hostId, repo.id), repo)
    }
    uniqueById.set(repo.id, uniqueById.has(repo.id) ? null : repo)
    if (parsedHost?.kind !== 'runtime') {
      ownStoreById.set(repo.id, ownStoreById.has(repo.id) ? null : repo)
    }
  }

  const fallbackById = new Map<string, Repo>()
  for (const [repoId, repo] of uniqueById) {
    if (repo) {
      fallbackById.set(repoId, repo)
    } else {
      const own = ownStoreById.get(repoId)
      if (own) {
        fallbackById.set(repoId, own)
      }
    }
  }

  return { byHostAndId, byRuntimeSshAndId, fallbackById }
}

export function resolveWorktreeHostId(
  worktree: Pick<Worktree, 'hostId' | 'repoId' | 'runtimeOwnerEnvironmentId'>,
  repoIndex: MinimalSidebarRepoIndex
): ExecutionHostId {
  if (worktree.hostId) {
    const exactRepo = repoIndex.byHostAndId.get(repoHostKey(worktree.hostId, worktree.repoId))
    return getWorktreeExecutionHostId(worktree, exactRepo)
  }
  const runtimeOwnerEnvId = normalizeHostPart(worktree.runtimeOwnerEnvironmentId)
  if (runtimeOwnerEnvId) {
    return toRuntimeExecutionHostId(runtimeOwnerEnvId)
  }
  const fallbackRepo = repoIndex.fallbackById.get(worktree.repoId)
  return getWorktreeExecutionHostId(worktree, fallbackRepo)
}

export function lookupWorktreeRepo(
  worktree: Pick<Worktree, 'hostId' | 'repoId' | 'runtimeOwnerEnvironmentId'>,
  hostId: ExecutionHostId,
  repoIndex: MinimalSidebarRepoIndex
): Repo | undefined {
  const exact = repoIndex.byHostAndId.get(repoHostKey(hostId, worktree.repoId))
  if (exact) {
    return exact
  }
  // Paired HUB SSH worktrees keep physical ssh:* hostId while their repo record lives under runtime:<hubEnvId>.
  const runtimeOwnerEnvId = normalizeHostPart(worktree.runtimeOwnerEnvironmentId)
  if (runtimeOwnerEnvId && parseExecutionHostId(hostId)?.kind === 'ssh') {
    const runtimeOwnerHostId = toRuntimeExecutionHostId(runtimeOwnerEnvId)
    return (
      repoIndex.byRuntimeSshAndId.get(
        runtimeSshRepoKey(runtimeOwnerHostId, hostId, worktree.repoId)
      ) ?? repoIndex.byHostAndId.get(repoHostKey(runtimeOwnerHostId, worktree.repoId))
    )
  }
  return undefined
}

export function buildWorktreeLineageRefs(
  worktrees: readonly Worktree[],
  repoIndex: MinimalSidebarRepoIndex
): readonly LineageChildRef[] {
  const refs: LineageChildRef[] = []
  const seen = new Set<string>()
  for (const worktree of worktrees) {
    if (worktree.isArchived) {
      continue
    }
    const hostId = resolveWorktreeHostId(worktree, repoIndex)
    const key = composeWorktreeHostIdentity(hostId, worktree.id)
    if (!seen.has(key)) {
      seen.add(key)
      refs.push({ id: worktree.id, hostId })
    }
  }
  return refs
}
