import {
  getRepoExecutionHostId,
  isOwnedSshTargetId,
  LOCAL_EXECUTION_HOST_ID,
  parseExecutionHostId,
  toRuntimeExecutionHostId,
  toSshExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { getFolderWorkspaceHostId } from '../../../../shared/folder-workspaces/folder-workspace-host-id'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../../../../shared/project/groups/project-group-types'
import type { PublicKnownRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { SshConnectionState } from '../../../../shared/remote-runtime/ssh/ssh-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../shared/worktree/types'
import {
  highestStatusFromCounts,
  summarizeStatusCounts,
  urgentToneFromCounts
} from './minimal-sidebar-model'
import {
  lookupWorktreeRepo,
  resolveWorktreeHostId,
  type MinimalSidebarRepoIndex
} from './minimal-sidebar-repo-index'
import type {
  MinimalDeviceDotTone,
  MinimalSidebarBotGroup,
  MinimalSidebarBotSummary,
  MinimalSidebarDevice,
  MinimalSidebarDeviceDescriptor,
  MinimalSidebarDeviceScope,
  MinimalSidebarDeviceHiddenReason,
  MinimalSidebarRow,
  MinimalSidebarSettlementMaps,
  MinimalStatusCounts
} from './minimal-sidebar-types'

export {
  buildMinimalSidebarRepoIndex,
  lookupWorktreeRepo,
  repoHostKey,
  resolveWorktreeHostId,
  type MinimalSidebarRepoIndex
} from './minimal-sidebar-repo-index'

export function resolveDeviceLabel(
  hostId: ExecutionHostId,
  hostLabels: ReadonlyMap<ExecutionHostId, string>,
  localDeviceLabel: string,
  deviceAliases?: Readonly<Record<string, string>>
): string {
  const parsed = parseExecutionHostId(hostId)
  const localAlias = parsed?.kind !== 'ssh' ? deviceAliases?.[hostId]?.trim() : undefined
  if (localAlias) {
    return localAlias
  }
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
  readonly sshConfigTargetIds?: ReadonlySet<string>
  readonly repos?: readonly Repo[]
  readonly folders?: readonly FolderWorkspace[]
  readonly projectGroups?: readonly ProjectGroup[]
  readonly bots: readonly MinimalSidebarBotSummary[]
  readonly worktrees: readonly Worktree[]
  readonly sessionHostIds?: ReadonlySet<ExecutionHostId>
  readonly repoIndex: MinimalSidebarRepoIndex
  readonly hostLabels: ReadonlyMap<ExecutionHostId, string>
  readonly offlineHostIds: ReadonlySet<ExecutionHostId>
  readonly localDeviceLabel: string
  readonly deviceAliases?: Readonly<Record<string, string>>
  readonly hiddenHostIds?: readonly ExecutionHostId[]
  readonly unhiddenHostIds?: readonly ExecutionHostId[]
}): {
  readonly visible: readonly MinimalSidebarDeviceDescriptor[]
  readonly hidden: readonly MinimalSidebarDeviceDescriptor[]
} {
  const activeHostIds = new Set<ExecutionHostId>()
  for (const repo of input.repos ?? []) {
    if (!repo.hiddenAt) {
      activeHostIds.add(getRepoExecutionHostId(repo))
    }
  }
  for (const folder of input.folders ?? []) {
    if (!folder.isArchived) {
      activeHostIds.add(getFolderWorkspaceHostId(folder, input.projectGroups ?? []))
    }
  }
  for (const wt of input.worktrees) {
    if (!wt.isArchived) {
      const wtHost = resolveWorktreeHostId(wt, input.repoIndex)
      const repo = lookupWorktreeRepo(wt, wtHost, input.repoIndex)
      activeHostIds.add(repo ? getRepoExecutionHostId(repo) : wtHost)
    }
  }
  for (const bot of input.bots) {
    activeHostIds.add(bot.hostId)
  }
  for (const hostId of input.sessionHostIds ?? []) {
    activeHostIds.add(hostId)
  }

  const hiddenSet = new Set(input.hiddenHostIds ?? [])
  const unhiddenSet = new Set(input.unhiddenHostIds ?? [])
  const seen = new Set<ExecutionHostId>()
  const visible: MinimalSidebarDeviceDescriptor[] = []
  const hidden: MinimalSidebarDeviceDescriptor[] = []

  const add = (hostId: ExecutionHostId, fallbackName?: string): void => {
    if (seen.has(hostId)) {
      return
    }
    const parsed = parseExecutionHostId(hostId)
    // Paired-HUB internal SSH targets belong to their owning runtime host, never as standalone SSH device pills (B11).
    if (parsed?.kind === 'ssh' && isOwnedSshTargetId(parsed.targetId)) {
      return
    }
    seen.add(hostId)
    const kind = parsed?.kind ?? 'local'
    const defaultLabel =
      hostId === LOCAL_EXECUTION_HOST_ID
        ? input.localDeviceLabel
        : input.hostLabels.get(hostId)?.trim() || fallbackName?.trim() || hostId
    const customAlias = kind !== 'ssh' ? input.deviceAliases?.[hostId]?.trim() : undefined
    const label = customAlias || defaultLabel
    const online = hostId === LOCAL_EXECUTION_HOST_ID ? true : !input.offlineHostIds.has(hostId)
    const targetRemoved =
      parsed?.kind === 'ssh' && !input.sshTargetLabels.has(parsed.targetId) && !online

    let hiddenReason: MinimalSidebarDeviceHiddenReason | undefined
    if (hostId !== LOCAL_EXECUTION_HOST_ID) {
      if (hiddenSet.has(hostId)) {
        hiddenReason = 'manual'
      } else if (
        parsed?.kind === 'ssh' &&
        !online &&
        !activeHostIds.has(hostId) &&
        Boolean(input.sshConfigTargetIds?.has(parsed.targetId)) &&
        !unhiddenSet.has(hostId)
      ) {
        hiddenReason = 'auto-ssh-config'
      }
    }

    const descriptor: MinimalSidebarDeviceDescriptor = {
      id: hostId,
      kind,
      label,
      defaultLabel,
      fullName: customAlias ? `${label} (${defaultLabel})` : label,
      hasAlias: Boolean(customAlias),
      online,
      ...(targetRemoved ? { targetRemoved: true } : {}),
      ...(parsed?.kind === 'ssh' ? { sshTargetId: parsed.targetId } : {}),
      ...(parsed?.kind === 'runtime' ? { runtimeEnvironmentId: parsed.environmentId } : {}),
      ...(hiddenReason ? { hiddenReason } : {})
    }
    if (hiddenReason) {
      hidden.push(descriptor)
    } else {
      visible.push(descriptor)
    }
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
  for (const repo of input.repos ?? []) {
    if (!repo.hiddenAt) {
      add(getRepoExecutionHostId(repo))
    }
  }
  for (const folder of input.folders ?? []) {
    if (!folder.isArchived) {
      add(getFolderWorkspaceHostId(folder, input.projectGroups ?? []))
    }
  }
  for (const bot of input.bots) {
    add(bot.hostId, bot.hostLabel)
  }
  for (const worktree of input.worktrees) {
    const wtHost = resolveWorktreeHostId(worktree, input.repoIndex)
    const repo = lookupWorktreeRepo(worktree, wtHost, input.repoIndex)
    add(repo ? getRepoExecutionHostId(repo) : wtHost)
  }
  return { visible, hidden }
}

function combineDeviceCounts(
  rowCounts: MinimalStatusCounts,
  botGroups: readonly MinimalSidebarBotGroup[]
): MinimalStatusCounts {
  if (botGroups.length === 0) {
    return rowCounts
  }
  let { needsYou, failed, working, doneUnread } = rowCounts
  for (const group of botGroups) {
    needsYou += group.counts.needsYou
    failed += group.counts.failed
    working += group.counts.working
    doneUnread += group.counts.doneUnread
  }
  return { needsYou, failed, working, doneUnread, urgent: needsYou + failed + doneUnread }
}

export function buildDevicePills(
  descriptors: readonly MinimalSidebarDeviceDescriptor[],
  rows: readonly MinimalSidebarRow[],
  allLabel: string,
  allFullName: string,
  settlement?: MinimalSidebarSettlementMaps,
  botGroups?: readonly MinimalSidebarBotGroup[],
  greenCounts?: ReadonlyMap<MinimalSidebarDeviceScope, number>
): readonly MinimalSidebarDevice[] {
  const allBotGroups = botGroups ?? []
  const countsFor = (host?: ExecutionHostId): MinimalStatusCounts => {
    const manual = host ? rows.filter((row) => row.hostId === host) : rows
    const groups = host ? allBotGroups.filter((group) => group.bot.hostId === host) : allBotGroups
    const counts = combineDeviceCounts(
      summarizeStatusCounts(manual, settlement, { projected: !!greenCounts }),
      groups
    )
    const doneUnread = greenCounts ? (greenCounts.get(host ?? 'all') ?? 0) : counts.doneUnread
    return { ...counts, doneUnread, urgent: counts.needsYou + counts.failed + doneUnread }
  }
  const allCounts = countsFor()
  const allPill: MinimalSidebarDevice = {
    id: 'all',
    kind: 'all',
    label: allLabel,
    defaultLabel: allLabel,
    fullName: allFullName,
    hasAlias: false,
    online: true,
    counts: allCounts,
    urgentCount: allCounts.urgent,
    dotTone: 'online',
    countTone: urgentToneFromCounts(allCounts)
  }

  return [
    allPill,
    ...descriptors.map((descriptor): MinimalSidebarDevice => {
      const counts = countsFor(descriptor.id)
      const topStatus = highestStatusFromCounts(counts)
      const dotTone: MinimalDeviceDotTone =
        topStatus === 'needs_you'
          ? 'yellow'
          : topStatus === 'failed'
            ? 'red'
            : topStatus === 'working'
              ? 'blue'
              : topStatus === 'done_unread'
                ? 'green'
                : descriptor.online
                  ? 'online'
                  : 'off'
      return {
        ...descriptor,
        counts,
        urgentCount: counts.urgent,
        dotTone,
        countTone: urgentToneFromCounts(counts)
      }
    })
  ]
}
