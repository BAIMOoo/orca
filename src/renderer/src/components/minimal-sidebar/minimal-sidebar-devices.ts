import {
  canonicalExecutionHostId,
  getRepoExecutionHostId,
  getWorktreeExecutionHostId,
  isOwnedSshTargetId,
  LOCAL_EXECUTION_HOST_ID,
  normalizeHostPart,
  parseExecutionHostId,
  toRuntimeExecutionHostId,
  toSshExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { PublicKnownRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { SshConnectionState } from '../../../../shared/remote-runtime/ssh/ssh-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../shared/worktree/types'
import { summarizeStatusCounts, urgentToneFromCounts } from './minimal-sidebar-model'
import type {
  MinimalDeviceDotTone,
  MinimalSidebarBotSummary,
  MinimalSidebarDevice,
  MinimalSidebarDeviceDescriptor,
  MinimalSidebarRow,
  MinimalSidebarSettlementMaps
} from './minimal-sidebar-types'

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

export function resolveDeviceLabel(
  hostId: ExecutionHostId,
  hostLabels: ReadonlyMap<ExecutionHostId, string>,
  localDeviceLabel: string
): string {
  if (hostId === LOCAL_EXECUTION_HOST_ID) {
    return localDeviceLabel
  }
  const label = hostLabels.get(hostId)?.trim()
  return label && label.length > 0 ? label : hostId
}

export function computeOfflineHostIds(input: {
  readonly distinctHostIds: readonly ExecutionHostId[]
  readonly isRuntimeDisconnected: (environmentId: string) => boolean
  readonly isBotHostOffline: (hostId: ExecutionHostId) => boolean
  readonly sshConnectionStates: ReadonlyMap<string, Pick<SshConnectionState, 'status'>>
}): ReadonlySet<ExecutionHostId> {
  const offline = new Set<ExecutionHostId>()
  for (const hostId of input.distinctHostIds) {
    if (hostId === LOCAL_EXECUTION_HOST_ID) {
      continue
    }
    const parsed = parseExecutionHostId(hostId)
    if (parsed?.kind === 'ssh') {
      if (input.sshConnectionStates.get(parsed.targetId)?.status !== 'connected') {
        offline.add(hostId)
      }
      continue
    }
    const disconnected =
      parsed?.kind === 'runtime' && input.isRuntimeDisconnected(parsed.environmentId)
    if (disconnected || input.isBotHostOffline(hostId)) {
      offline.add(hostId)
    }
  }
  return offline
}

export function buildDeviceDescriptors(input: {
  readonly environments: readonly PublicKnownRuntimeEnvironment[]
  readonly sshTargetLabels: ReadonlyMap<string, string>
  readonly bots: readonly MinimalSidebarBotSummary[]
  readonly worktrees: readonly Worktree[]
  readonly repoIndex: MinimalSidebarRepoIndex
  readonly hostLabels: ReadonlyMap<ExecutionHostId, string>
  readonly offlineHostIds: ReadonlySet<ExecutionHostId>
  readonly localDeviceLabel: string
}): readonly MinimalSidebarDeviceDescriptor[] {
  const seen = new Set<ExecutionHostId>()
  const descriptors: MinimalSidebarDeviceDescriptor[] = []

  const add = (hostId: ExecutionHostId, fallbackName?: string): void => {
    if (seen.has(hostId)) {
      return
    }
    seen.add(hostId)
    const label =
      hostId === LOCAL_EXECUTION_HOST_ID
        ? input.localDeviceLabel
        : input.hostLabels.get(hostId)?.trim() || fallbackName?.trim() || hostId
    descriptors.push({
      id: hostId,
      label,
      fullName: label,
      online: hostId === LOCAL_EXECUTION_HOST_ID ? true : !input.offlineHostIds.has(hostId)
    })
  }

  add(LOCAL_EXECUTION_HOST_ID)
  for (const environment of input.environments) {
    add(toRuntimeExecutionHostId(environment.id), environment.name)
  }
  for (const [targetId, label] of input.sshTargetLabels) {
    if (!isOwnedSshTargetId(targetId)) {
      add(toSshExecutionHostId(targetId), label)
    }
  }
  for (const bot of input.bots) {
    add(bot.hostId, bot.hostLabel)
  }
  for (const worktree of input.worktrees) {
    add(resolveWorktreeHostId(worktree, input.repoIndex))
  }
  return descriptors
}

export function buildDevicePills(
  descriptors: readonly MinimalSidebarDeviceDescriptor[],
  rows: readonly MinimalSidebarRow[],
  allLabel: string,
  allFullName: string,
  settlement?: MinimalSidebarSettlementMaps
): readonly MinimalSidebarDevice[] {
  const allCounts = summarizeStatusCounts(rows, settlement)
  const allPill: MinimalSidebarDevice = {
    id: 'all',
    label: allLabel,
    fullName: allFullName,
    online: true,
    counts: allCounts,
    urgentCount: allCounts.urgent,
    dotTone: 'online',
    countTone: urgentToneFromCounts(allCounts)
  }

  return [
    allPill,
    ...descriptors.map((descriptor): MinimalSidebarDevice => {
      const counts = summarizeStatusCounts(
        rows.filter((row) => row.hostId === descriptor.id),
        settlement
      )
      const dotTone: MinimalDeviceDotTone =
        counts.failed > 0
          ? 'red'
          : counts.needsYou > 0
            ? 'yellow'
            : counts.doneUnread > 0
              ? 'green'
              : counts.working > 0
                ? 'blue'
                : descriptor.online
                  ? 'online'
                  : 'off'
      return {
        id: descriptor.id,
        label: descriptor.label,
        fullName: descriptor.fullName,
        online: descriptor.online,
        counts,
        urgentCount: counts.urgent,
        dotTone,
        countTone: urgentToneFromCounts(counts)
      }
    })
  ]
}
