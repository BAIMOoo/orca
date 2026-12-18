import type { UsageDashboardEnvironmentDescriptor } from '../usage-dashboard-environments'
import type { UsageDashboardControllerTimers } from './controller-timers'
import { resolveHostReplicaBinding } from './host-binding'
import {
  clearHostCachedPayloads,
  enforceMemoryBudget,
  estimateHostEntryBytes
} from './memory-budget'
import type { UsageDashboardReplicaBridge } from './replica-bridge'
import type {
  HostCatalogContext,
  UsageDashboardHostEntry,
  UsageDashboardSelectionParams
} from './types'

export function getOrCreateHostEntry(
  hosts: Map<string, UsageDashboardHostEntry>,
  env: UsageDashboardEnvironmentDescriptor,
  nowMs: number
): UsageDashboardHostEntry {
  let entry = hosts.get(env.id)
  if (!entry) {
    entry = {
      hostId: env.id,
      kind: env.kind,
      binding: null,
      bindingKey: null,
      sessionEpoch: null,
      admissionKey: null,
      protocol: null,
      protocolGen: 1,
      liveDataInstalled: false,
      fetchSeq: 0,
      lastLiveFetchSeq: 0,
      v2InstallSeq: 0,
      lastAppliedV2FetchSeq: 0,
      v2: null,
      v1Responses: new Map(),
      slices: new Map(),
      legacySnapshots: new Map(),
      replicaHydrated: false,
      hydrating: false,
      inFlightTasks: new Map(),
      activeVerifyId: null,
      freshness: 'idle',
      lastError: null,
      staticNotice: null,
      requestGen: 1,
      dataVersion: 0,
      lastAccessedAtMs: nowMs,
      estimatedBytes: 0
    }
    hosts.set(env.id, entry)
  }
  return entry
}

export function fenceAndEvictHostEntry(
  entry: UsageDashboardHostEntry,
  previousBinding: UsageDashboardHostEntry['binding'],
  timers: UsageDashboardControllerTimers,
  replicaBridge: UsageDashboardReplicaBridge
): void {
  timers.clearHost(entry.hostId)
  entry.requestGen += 1
  entry.protocolGen += 1
  entry.protocol = null
  entry.liveDataInstalled = false
  entry.activeVerifyId = null
  entry.inFlightTasks.clear()
  entry.lastError = null
  entry.staticNotice = null
  entry.freshness = 'idle'
  entry.binding = null
  entry.bindingKey = null
  entry.replicaHydrated = false
  clearHostCachedPayloads(entry)
  if (previousBinding) {
    void replicaBridge.evictReplicaHost({
      profileId: previousBinding.profileId,
      hostIdentity: previousBinding.hostIdentity
    })
  }
}

/**
 * Reconciles host bindings & authoritative identity epochs per host. Reordering, renaming, or
 * unrelated host flaps never invalidate other hosts; unpair/revocation/auth/epoch changes
 * immediately fence in-flight work, clear memory, and evict persisted replicas when bound.
 */
export function reconcileHostCatalog(
  hosts: Map<string, UsageDashboardHostEntry>,
  context: HostCatalogContext,
  nowMs: number,
  timers: UsageDashboardControllerTimers,
  replicaBridge: UsageDashboardReplicaBridge
): { readonly mutated: boolean; readonly restartedHostIds: string[] } {
  const presentIds = new Set<string>()
  const restartedHostIds: string[] = []
  let mutated = false

  for (const env of context.environments) {
    if (context.isWebClient && env.kind === 'local') {
      continue
    }
    presentIds.add(env.id)
    const entry = getOrCreateHostEntry(hosts, env, nowMs)
    const resolved = resolveHostReplicaBinding(env, context)
    const prevBinding = entry.binding
    const prevBindingKey = entry.bindingKey
    const prevSessionEpoch = entry.sessionEpoch
    const prevRuntimeId = entry.runtimeId

    entry.pairingRevision = resolved.pairingRevision
    entry.runtimeId = resolved.runtimeId
    entry.admissionKey = resolved.admissionKey

    if (resolved.revoked) {
      const hasAnyState =
        prevBinding !== null ||
        entry.v2 !== null ||
        entry.v1Responses.size > 0 ||
        entry.slices.size > 0 ||
        entry.legacySnapshots.size > 0 ||
        entry.inFlightTasks.size > 0 ||
        entry.activeVerifyId !== null
      if (hasAnyState || prevSessionEpoch !== resolved.sessionEpoch) {
        fenceAndEvictHostEntry(entry, prevBinding, timers, replicaBridge)
        entry.sessionEpoch = resolved.sessionEpoch
        mutated = true
      }
      continue
    }

    if (prevSessionEpoch === null) {
      entry.sessionEpoch = resolved.sessionEpoch
      entry.binding = resolved.binding
      entry.bindingKey = resolved.bindingKey
      entry.replicaHydrated = false
      continue
    }

    if (prevSessionEpoch !== resolved.sessionEpoch || prevBindingKey !== resolved.bindingKey) {
      fenceAndEvictHostEntry(entry, prevBinding, timers, replicaBridge)
      entry.sessionEpoch = resolved.sessionEpoch
      entry.binding = resolved.binding
      entry.bindingKey = resolved.bindingKey
      entry.replicaHydrated = false
      mutated = true
      continue
    }

    if (prevRuntimeId !== resolved.runtimeId) {
      timers.clearHost(entry.hostId)
      entry.requestGen += 1
      entry.activeVerifyId = null
      entry.inFlightTasks.clear()
      entry.lastError = null
      entry.staticNotice = null
      const hasPayload =
        (entry.v2 !== null && entry.v2.blocks.size > 0) ||
        entry.v1Responses.size > 0 ||
        entry.slices.size > 0 ||
        entry.legacySnapshots.size > 0
      entry.freshness = hasPayload ? 'stale' : 'idle'
      entry.dataVersion += 1
      restartedHostIds.push(entry.hostId)
      mutated = true
    }
  }

  for (const [hostId, entry] of hosts.entries()) {
    if (!presentIds.has(hostId)) {
      fenceAndEvictHostEntry(entry, entry.binding, timers, replicaBridge)
      hosts.delete(hostId)
      mutated = true
    }
  }
  return { mutated, restartedHostIds }
}

function clearVerifyTasks(entry: UsageDashboardHostEntry): void {
  for (const key of entry.inFlightTasks.keys()) {
    if (key.startsWith('verify:')) {
      entry.inFlightTasks.delete(key)
    }
  }
}

export function stripAllScopeFromHostEntry(
  entry: UsageDashboardHostEntry,
  timers?: UsageDashboardControllerTimers
): void {
  entry.requestGen += 1
  timers?.clearHost(entry.hostId, 'verify')
  const hadVerify = entry.activeVerifyId !== null || entry.freshness === 'verifying'
  entry.activeVerifyId = null
  clearVerifyTasks(entry)
  if (entry.v2) {
    for (const [k, block] of entry.v2.blocks.entries()) {
      if (block.scope === 'all') {
        entry.v2.blocks.delete(k)
        entry.v2.manifest.delete(k)
        entry.v2.blockTouchedAtMs.delete(k)
      }
    }
  }
  for (const [k, cached] of entry.v1Responses.entries()) {
    if (cached.scope === 'all') {
      entry.v1Responses.delete(k)
    }
  }
  for (const [k, slice] of entry.slices.entries()) {
    if (slice.scope === 'all') {
      entry.slices.delete(k)
    }
  }
  for (const k of entry.legacySnapshots.keys()) {
    if (k.startsWith('all:')) {
      entry.legacySnapshots.delete(k)
    }
  }
  if (hadVerify) {
    const hasPayload =
      (entry.v2 !== null && entry.v2.blocks.size > 0) ||
      entry.v1Responses.size > 0 ||
      entry.slices.size > 0 ||
      entry.legacySnapshots.size > 0
    entry.freshness = hasPayload ? 'stale' : 'idle'
  }
  entry.estimatedBytes = estimateHostEntryBytes(entry)
  entry.dataVersion += 1
}

export function clearPendingVerificationsOnDetach(
  hosts: ReadonlyMap<string, UsageDashboardHostEntry>
): boolean {
  let mutated = false
  for (const entry of hosts.values()) {
    if (entry.activeVerifyId !== null || entry.freshness === 'verifying') {
      entry.activeVerifyId = null
      clearVerifyTasks(entry)
      const hasPayload =
        (entry.v2 !== null && entry.v2.blocks.size > 0) ||
        entry.v1Responses.size > 0 ||
        entry.slices.size > 0 ||
        entry.legacySnapshots.size > 0
      entry.freshness = hasPayload ? 'stale' : 'idle'
      entry.dataVersion += 1
      mutated = true
    }
  }
  return mutated
}

export type CacheViewFlags = {
  memoryCleared: boolean
  clearing: boolean
  cleared: boolean
  clearFailed: boolean
}

export function createCacheViewFlags(): CacheViewFlags {
  return { memoryCleared: false, clearing: false, cleared: false, clearFailed: false }
}

export function clearCacheFlagsIfNeeded(
  cacheState: CacheViewFlags,
  admission: { revoked: boolean }
): boolean {
  if (
    !cacheState.memoryCleared &&
    !cacheState.clearing &&
    !cacheState.cleared &&
    !cacheState.clearFailed &&
    !admission.revoked
  ) {
    return false
  }
  cacheState.memoryCleared = false
  cacheState.clearing = false
  cacheState.cleared = false
  cacheState.clearFailed = false
  admission.revoked = false
  return true
}

export function enforceHostMutationBudget(
  hosts: Map<string, UsageDashboardHostEntry>,
  mutatedHostId: string,
  reachableTargetIds: readonly string[],
  budgetBytes: number,
  activeSelection: UsageDashboardSelectionParams | null
): void {
  const pinned = new Set<string>([mutatedHostId, ...reachableTargetIds])
  enforceMemoryBudget(hosts, pinned, budgetBytes, activeSelection)
}

export function clearViewFlagsForClearStart(flags: CacheViewFlags): void {
  Object.assign(flags, { memoryCleared: true, clearing: true, cleared: false, clearFailed: false })
}

export function finishViewFlagsForClear(flags: CacheViewFlags, ok: boolean): void {
  Object.assign(flags, { clearing: false, cleared: ok, clearFailed: !ok })
}
