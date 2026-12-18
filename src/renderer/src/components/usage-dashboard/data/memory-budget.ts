import type { UsageDashboardReportBlock } from '../../../../../shared/usage-dashboard/sync-types'
import type { UsageDashboardHostEntry, UsageDashboardSliceEntry } from './types'

export const MAX_MEMORY_CACHE_BYTES = 8 * 1024 * 1024

function estimateBlockBytes(block: UsageDashboardReportBlock): number {
  let models = 0
  let rawModels = 0
  for (const win of Object.values(block.windows)) {
    models += win.models.length
    for (const row of win.models) {
      rawModels += row.rawModels.length
    }
  }
  const buckets =
    block.hours24.length +
    block.days90.length +
    (block.days7?.length ?? 0) +
    (block.days30?.length ?? 0)
  return 1024 + models * 320 + rawModels * 48 + buckets * 120
}

function estimateSliceBytes(slice: UsageDashboardSliceEntry): number {
  let rawModels = 0
  for (const row of slice.window.models) {
    rawModels += row.rawModels.length
  }
  return 512 + slice.window.models.length * 320 + rawModels * 48 + slice.buckets.length * 120
}

export function estimateHostEntryBytes(entry: UsageDashboardHostEntry): number {
  let total = 256
  if (entry.v2) {
    total += 512 + entry.v2.manifest.size * 140
    for (const block of entry.v2.blocks.values()) {
      total += estimateBlockBytes(block)
    }
  }
  for (const slice of entry.slices.values()) {
    total += estimateSliceBytes(slice)
  }
  for (const cached of entry.v1Responses.values()) {
    total +=
      512 +
      cached.response.models.length * 320 +
      cached.response.series.length * 160 +
      cached.response.providers.length * 220
  }
  for (const legacy of entry.legacySnapshots.values()) {
    const providerCount =
      Number(Boolean(legacy.snapshots.claude)) +
      Number(Boolean(legacy.snapshots.codex)) +
      Number(Boolean(legacy.snapshots.opencode)) +
      Number(Boolean(legacy.snapshots.muse))
    total += providerCount * 4096
  }
  return total
}

export function clearHostCachedPayloads(entry: UsageDashboardHostEntry): void {
  entry.v2 = null
  entry.v1Responses.clear()
  entry.slices.clear()
  entry.legacySnapshots.clear()
  entry.estimatedBytes = 0
  entry.dataVersion += 1
}

export function computeTotalMemoryBytes(
  hosts: ReadonlyMap<string, UsageDashboardHostEntry>
): number {
  let total = 0
  for (const entry of hosts.values()) {
    total += entry.estimatedBytes
  }
  return total
}

/**
 * Enforces the bounded <= 8 MiB in-memory LRU cache across hosts without dropping pinned active hosts
 * unless the cache would otherwise exceed the hard budget.
 */
export function enforceMemoryBudget(
  hosts: Map<string, UsageDashboardHostEntry>,
  pinnedHostIds: ReadonlySet<string>,
  budgetBytes: number = MAX_MEMORY_CACHE_BYTES
): number {
  let total = computeTotalMemoryBytes(hosts)
  if (total <= budgetBytes) {
    return 0
  }

  const candidates = [...hosts.values()]
    .filter((entry) => entry.estimatedBytes > 0)
    .sort((left, right) => {
      const leftPinned = pinnedHostIds.has(left.hostId) ? 1 : 0
      const rightPinned = pinnedHostIds.has(right.hostId) ? 1 : 0
      if (leftPinned !== rightPinned) {
        return leftPinned - rightPinned
      }
      return left.lastAccessedAtMs - right.lastAccessedAtMs
    })

  let evictedCount = 0
  for (const entry of candidates) {
    if (total <= budgetBytes) {
      break
    }
    if (pinnedHostIds.has(entry.hostId)) {
      // Drop secondary non-active scope slices first before touching pinned primary payloads.
      const before = entry.estimatedBytes
      if (entry.v1Responses.size > 1) {
        const oldestKey = entry.v1Responses.keys().next().value
        if (oldestKey !== undefined) {
          entry.v1Responses.delete(oldestKey)
          entry.estimatedBytes = estimateHostEntryBytes(entry)
          total -= Math.max(0, before - entry.estimatedBytes)
          entry.dataVersion += 1
          evictedCount += 1
          continue
        }
      }
      continue
    }
    total -= entry.estimatedBytes
    clearHostCachedPayloads(entry)
    entry.replicaHydrated = false
    evictedCount += 1
  }

  return evictedCount
}
