import type { UsageDashboardReplica } from '../../../../../shared/usage-dashboard/replica-types'
import type {
  UsageDashboardManifestEntry,
  UsageDashboardReportBlock
} from '../../../../../shared/usage-dashboard/sync-types'
import { estimateHostEntryBytes } from './memory-budget'
import type { UsageDashboardReplicaBridge } from './replica-bridge'
import {
  blockKey,
  sliceKey,
  type UsageDashboardControllerDeps,
  type UsageDashboardHostEntry
} from './types'

export type ControllerSyncRuntime = {
  readonly deps: UsageDashboardControllerDeps
  readonly replicaBridge: UsageDashboardReplicaBridge
  readonly now: () => number
  readonly isAllScopeAdmitted: () => boolean
  readonly hasActiveModal: () => boolean
  readonly onHostMutated: (entry: UsageDashboardHostEntry) => void
  readonly scheduleHostTimer: (hostId: string, delayMs: number, task: () => void) => void
  readonly nextVerifyId: () => string
}

export async function hydrateHostFromReplica(
  runtime: ControllerSyncRuntime,
  entry: UsageDashboardHostEntry
): Promise<void> {
  if (!entry.binding || entry.replicaHydrated || entry.hydrating) {
    return
  }
  const binding = entry.binding
  const bindingKey = entry.bindingKey
  const gen = entry.requestGen
  const isCurrent = (): boolean => entry.bindingKey === bindingKey && entry.requestGen === gen
  entry.hydrating = true
  if (!entry.v2 && entry.v1Responses.size === 0 && entry.slices.size === 0) {
    entry.freshness = 'hydrating'
  }
  try {
    const res = await runtime.replicaBridge.readReplicas({ binding }, isCurrent)
    if (!isCurrent()) {
      return
    }
    entry.replicaHydrated = true
    if (!res.ok || res.value.length === 0) {
      if (entry.freshness === 'hydrating') {
        entry.freshness = 'idle'
      }
      return
    }
    const v2Items = res.value.filter(
      (item): item is Extract<UsageDashboardReplica, { kind: 'v2' }> => item.kind === 'v2'
    )
    const sliceItems = res.value.filter(
      (item): item is Extract<UsageDashboardReplica, { kind: 'v1' | 'legacy' }> =>
        item.kind !== 'v2'
    )

    let mutated = false
    if (v2Items.length > 0 && (!entry.v2 || entry.v2.fromReplica)) {
      v2Items.sort(
        (a, b) => b.publication.revision - a.publication.revision || b.verifiedAtMs - a.verifiedAtMs
      )
      const head = v2Items[0]
      const blocks = new Map<string, UsageDashboardReportBlock>()
      const manifest = new Map<string, UsageDashboardManifestEntry>()
      let oldestVerified = head.verifiedAtMs
      let latestObserved = head.observedAtMs
      for (const item of v2Items) {
        if (item.publication.epoch !== head.publication.epoch) {
          continue
        }
        if (item.block.scope === 'all' && !runtime.isAllScopeAdmitted()) {
          continue
        }
        const key = blockKey(item.block.scope, item.block.provider)
        blocks.set(key, item.block)
        manifest.set(key, {
          scope: item.block.scope,
          provider: item.block.provider,
          version: item.block.version,
          status: item.status,
          coverage: item.block.coverage,
          observedAtMs: item.observedAtMs
        })
        oldestVerified = Math.min(oldestVerified, item.verifiedAtMs)
        latestObserved = Math.max(latestObserved, item.observedAtMs)
      }
      if (blocks.size > 0) {
        entry.v2 = {
          publication: head.publication,
          manifest,
          blocks,
          verifiedAtMs: oldestVerified,
          observedAtMs: latestObserved,
          fromReplica: true
        }
        entry.protocol = 'v2'
        entry.freshness = 'stale'
        mutated = true
      }
    } else if (sliceItems.length > 0 && !entry.v2) {
      for (const item of sliceItems) {
        if (item.scope === 'all' && !runtime.isAllScopeAdmitted()) {
          continue
        }
        const key = sliceKey(item.scope, item.range, item.provider)
        if (!entry.slices.has(key)) {
          entry.slices.set(key, {
            kind: item.kind,
            scope: item.scope,
            provider: item.provider,
            range: item.range,
            window: item.window,
            buckets: item.buckets,
            coverage: item.coverage,
            asOfMs: item.asOfMs,
            observedAtMs: item.observedAtMs,
            verifiedAtMs: item.verifiedAtMs,
            fromReplica: true,
            combinedCacheReadWrite: false
          })
          entry.protocol = entry.protocol ?? item.kind
          mutated = true
        }
      }
      if (mutated) {
        entry.freshness = 'stale'
      }
    }

    if (mutated) {
      entry.estimatedBytes = estimateHostEntryBytes(entry)
      entry.lastAccessedAtMs = runtime.now()
      entry.dataVersion += 1
      runtime.onHostMutated(entry)
    }
  } finally {
    entry.hydrating = false
    if (entry.freshness === 'hydrating') {
      entry.freshness = 'idle'
    }
  }
}
