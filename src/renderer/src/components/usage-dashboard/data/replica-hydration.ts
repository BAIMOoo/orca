import type { UsageDashboardReplica } from '../../../../../shared/usage-dashboard/replica-types'
import type {
  UsageDashboardManifestEntry,
  UsageDashboardReportBlock
} from '../../../../../shared/usage-dashboard/sync-types'
import { blocksHaveSameBoundaries, sliceBoundarySignature } from './block-boundaries'
import { estimateHostEntryBytes } from './memory-budget'
import type { UsageDashboardReplicaBridge } from './replica-bridge'
import {
  blockKey,
  scopeRangeKey,
  sliceKey,
  type HostTimerSlot,
  type UsageDashboardControllerDeps,
  type UsageDashboardHostEntry
} from './types'

export type ControllerSyncRuntime = {
  readonly deps: UsageDashboardControllerDeps
  readonly replicaBridge: UsageDashboardReplicaBridge
  readonly now: () => number
  readonly isHostAllScopeAdmitted: (entry: UsageDashboardHostEntry) => boolean
  readonly hasActiveModal: () => boolean
  readonly getModalSessionGen: () => number
  readonly onHostMutated: (entry: UsageDashboardHostEntry) => void
  readonly scheduleHostTimer: (
    hostId: string,
    slot: HostTimerSlot,
    delayMs: number,
    task: () => void
  ) => void
  readonly clearHostTimer: (hostId: string, slot?: HostTimerSlot) => void
  readonly nextVerifyId: () => string
}

type V2ReplicaItem = Extract<UsageDashboardReplica, { kind: 'v2' }>
type SliceReplicaItem = Extract<UsageDashboardReplica, { kind: 'v1' | 'legacy' }>

type V2ReplicaGroup = {
  readonly epoch: string
  readonly revision: number
  readonly items: V2ReplicaItem[]
  maxObservedAtMs: number
  maxVerifiedAtMs: number
  maxAsOfMs: number
  maxIndexedAtMs: number
}

function hasAnyLiveHostData(entry: UsageDashboardHostEntry): boolean {
  if (entry.liveDataInstalled) {
    return true
  }
  if (entry.v2 && !entry.v2.fromReplica) {
    return true
  }
  if (entry.v1Responses.size > 0 || entry.legacySnapshots.size > 0 || entry.staticNotice !== null) {
    return true
  }
  for (const slice of entry.slices.values()) {
    if (!slice.fromReplica) {
      return true
    }
  }
  return false
}

function selectWinningV2Group(items: readonly V2ReplicaItem[]): V2ReplicaGroup | null {
  const groups = new Map<string, V2ReplicaGroup>()
  for (const item of items) {
    const key = `${item.publication.epoch}::${item.publication.revision}`
    let group = groups.get(key)
    if (!group) {
      group = {
        epoch: item.publication.epoch,
        revision: item.publication.revision,
        items: [],
        maxObservedAtMs: item.observedAtMs,
        maxVerifiedAtMs: item.verifiedAtMs,
        maxAsOfMs: item.publication.asOfMs,
        maxIndexedAtMs: item.publication.indexedAtMs
      }
      groups.set(key, group)
    }
    group.items.push(item)
    group.maxObservedAtMs = Math.max(group.maxObservedAtMs, item.observedAtMs)
    group.maxVerifiedAtMs = Math.max(group.maxVerifiedAtMs, item.verifiedAtMs)
    group.maxAsOfMs = Math.max(group.maxAsOfMs, item.publication.asOfMs)
    group.maxIndexedAtMs = Math.max(group.maxIndexedAtMs, item.publication.indexedAtMs)
  }
  const ranked = [...groups.values()].sort((left, right) => {
    if (left.epoch === right.epoch) {
      return (
        right.revision - left.revision ||
        right.maxObservedAtMs - left.maxObservedAtMs ||
        right.maxVerifiedAtMs - left.maxVerifiedAtMs
      )
    }
    // Never compare raw revision numbers across different epochs; prefer newest observed/verified timestamp.
    return (
      right.maxObservedAtMs - left.maxObservedAtMs ||
      right.maxVerifiedAtMs - left.maxVerifiedAtMs ||
      right.maxAsOfMs - left.maxAsOfMs ||
      right.maxIndexedAtMs - left.maxIndexedAtMs
    )
  })
  return ranked[0] ?? null
}

export async function hydrateHostFromReplica(
  runtime: ControllerSyncRuntime,
  entry: UsageDashboardHostEntry
): Promise<void> {
  if (!entry.binding || entry.replicaHydrated || entry.hydrating || hasAnyLiveHostData(entry)) {
    return
  }
  const binding = entry.binding
  const bindingKey = entry.bindingKey
  const sessionEpoch = entry.sessionEpoch
  const gen = entry.requestGen
  const protocolGen = entry.protocolGen
  const isCurrent = (): boolean =>
    entry.bindingKey === bindingKey &&
    entry.sessionEpoch === sessionEpoch &&
    entry.requestGen === gen &&
    entry.protocolGen === protocolGen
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
    if (hasAnyLiveHostData(entry)) {
      return
    }
    if (!res.ok || res.value.length === 0) {
      if (entry.freshness === 'hydrating') {
        entry.freshness = 'idle'
      }
      return
    }

    const v2Items = res.value.filter(
      (item): item is V2ReplicaItem =>
        item.kind === 'v2' && (item.block.scope === 'orca' || runtime.isHostAllScopeAdmitted(entry))
    )
    const sliceItems = res.value.filter(
      (item): item is SliceReplicaItem =>
        item.kind !== 'v2' && (item.scope === 'orca' || runtime.isHostAllScopeAdmitted(entry))
    )

    const nowMs = runtime.now()
    let mutated = false

    if (v2Items.length > 0 && (entry.protocol === null || entry.protocol === 'v2')) {
      const winner = selectWinningV2Group(v2Items)
      if (winner && winner.items.length > 0) {
        const sortedItems = [...winner.items].sort(
          (a, b) => b.observedAtMs - a.observedAtMs || b.verifiedAtMs - a.verifiedAtMs
        )
        const head = sortedItems[0]
        const blocks = new Map<string, UsageDashboardReportBlock>()
        const manifest = new Map<string, UsageDashboardManifestEntry>()
        const blockTouchedAtMs = new Map<string, number>()
        let oldestVerified = head.verifiedAtMs
        let oldestObserved = head.observedAtMs

        for (const item of sortedItems) {
          if (!blocksHaveSameBoundaries(item.block, head.block)) {
            continue
          }
          const key = blockKey(item.block.scope, item.block.provider)
          if (blocks.has(key)) {
            continue
          }
          blocks.set(key, item.block)
          blockTouchedAtMs.set(key, nowMs)
          manifest.set(key, {
            scope: item.block.scope,
            provider: item.block.provider,
            version: item.block.version,
            status: item.status,
            coverage: item.block.coverage,
            observedAtMs: item.observedAtMs
          })
          oldestVerified = Math.min(oldestVerified, item.verifiedAtMs)
          oldestObserved = Math.min(oldestObserved, item.observedAtMs)
        }
        if (blocks.size > 0) {
          entry.v2 = {
            publication: head.publication,
            manifest,
            blocks,
            blockTouchedAtMs,
            state: 'reset',
            verifiedAtMs: oldestVerified,
            observedAtMs: oldestObserved,
            fromReplica: true
          }
          entry.protocol = 'v2'
          entry.freshness = 'stale'
          mutated = true
        }
      }
    } else if (sliceItems.length > 0 && !entry.v2) {
      const targetKind =
        entry.protocol === 'v1' || entry.protocol === 'legacy'
          ? entry.protocol
          : [...sliceItems].sort((a, b) => b.verifiedAtMs - a.verifiedAtMs)[0]?.kind
      if (targetKind) {
        const compatible = sliceItems.filter((item) => item.kind === targetKind)
        const byScopeRange = new Map<string, SliceReplicaItem[]>()
        for (const item of compatible) {
          const srKey = scopeRangeKey(item.scope, item.range)
          const list = byScopeRange.get(srKey) ?? []
          list.push(item)
          byScopeRange.set(srKey, list)
        }
        for (const group of byScopeRange.values()) {
          group.sort(
            (a, b) =>
              b.window.endMs - a.window.endMs ||
              b.asOfMs - a.asOfMs ||
              b.verifiedAtMs - a.verifiedAtMs
          )
          const refSig = sliceBoundarySignature({
            ...group[0],
            fromReplica: true,
            combinedCacheReadWrite: false,
            lastAccessedAtMs: nowMs
          })
          for (const item of group) {
            const candidate = {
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
              combinedCacheReadWrite: false,
              lastAccessedAtMs: nowMs
            }
            if (sliceBoundarySignature(candidate) !== refSig) {
              continue
            }
            const key = sliceKey(item.scope, item.range, item.provider)
            if (!entry.slices.has(key)) {
              entry.slices.set(key, candidate)
              entry.protocol = entry.protocol ?? item.kind
              mutated = true
            }
          }
        }
        if (mutated) {
          entry.freshness = 'stale'
        }
      }
    }

    if (mutated) {
      entry.estimatedBytes = estimateHostEntryBytes(entry)
      entry.lastAccessedAtMs = nowMs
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
