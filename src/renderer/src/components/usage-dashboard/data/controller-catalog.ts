import type { UsageDashboardEnvironmentDescriptor } from '../usage-dashboard-environments'
import { resolveHostReplicaBinding } from './host-binding'
import { clearHostCachedPayloads, estimateHostEntryBytes } from './memory-budget'
import type { UsageDashboardReplicaBridge } from './replica-bridge'
import type { HostCatalogContext, UsageDashboardHostEntry } from './types'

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
      protocol: null,
      v2: null,
      v1Responses: new Map(),
      slices: new Map(),
      legacySnapshots: new Map(),
      replicaHydrated: false,
      hydrating: false,
      inFlightKeys: new Set(),
      activeVerifyId: null,
      freshness: 'idle',
      lastError: null,
      staticNoticeKind: null,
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
  hostTimers: Map<string, ReturnType<typeof setTimeout>>,
  replicaBridge: UsageDashboardReplicaBridge
): void {
  const timer = hostTimers.get(entry.hostId)
  if (timer) {
    clearTimeout(timer)
    hostTimers.delete(entry.hostId)
  }
  entry.requestGen += 1
  entry.activeVerifyId = null
  entry.inFlightKeys.clear()
  entry.lastError = null
  entry.staticNoticeKind = null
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
 * Reconciles host bindings per host. Reordering, renaming, or unrelated host connection flaps
 * never invalidate other hosts; unpair/revocation/binding changes immediately fence and evict.
 */
export function reconcileHostCatalog(
  hosts: Map<string, UsageDashboardHostEntry>,
  context: HostCatalogContext,
  nowMs: number,
  hostTimers: Map<string, ReturnType<typeof setTimeout>>,
  replicaBridge: UsageDashboardReplicaBridge
): boolean {
  const presentIds = new Set<string>()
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

    entry.pairingRevision = resolved.pairingRevision
    entry.runtimeId = resolved.runtimeId

    if (resolved.revoked) {
      if (prevBinding || entry.v2 || entry.v1Responses.size > 0 || entry.slices.size > 0) {
        fenceAndEvictHostEntry(entry, prevBinding, hostTimers, replicaBridge)
        mutated = true
      }
      continue
    }

    if (prevBindingKey !== resolved.bindingKey) {
      const hadPreviousPersisted = prevBinding !== null
      if (hadPreviousPersisted || (prevBindingKey !== null && resolved.bindingKey === null)) {
        fenceAndEvictHostEntry(entry, prevBinding, hostTimers, replicaBridge)
        mutated = true
      }
      entry.binding = resolved.binding
      entry.bindingKey = resolved.bindingKey
      entry.replicaHydrated = false
    }
  }

  for (const [hostId, entry] of hosts.entries()) {
    if (!presentIds.has(hostId)) {
      fenceAndEvictHostEntry(entry, entry.binding, hostTimers, replicaBridge)
      hosts.delete(hostId)
      mutated = true
    }
  }
  return mutated
}

export function stripAllScopeFromHostEntry(entry: UsageDashboardHostEntry): void {
  entry.requestGen += 1
  if (entry.v2) {
    for (const [k, block] of entry.v2.blocks.entries()) {
      if (block.scope === 'all') {
        entry.v2.blocks.delete(k)
        entry.v2.manifest.delete(k)
      }
    }
  }
  for (const k of entry.v1Responses.keys()) {
    if (k.startsWith('all:')) {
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
  entry.estimatedBytes = estimateHostEntryBytes(entry)
  entry.dataVersion += 1
}
