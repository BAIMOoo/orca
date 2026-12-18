import type { UsageDashboardHostEntry, UsageDashboardSelectionParams } from './types'

export const MAX_MEMORY_CACHE_BYTES = 8 * 1024 * 1024

const objectByteCache = new WeakMap<object, number>()

function estimateValueBytes(value: unknown, depth = 0): number {
  if (value === null || value === undefined) {
    return 4
  }
  if (typeof value === 'string') {
    return value.length + 2
  }
  if (typeof value === 'number') {
    return 8
  }
  if (typeof value === 'boolean') {
    return 5
  }
  if (typeof value !== 'object' || depth > 12) {
    return 16
  }
  const cached = objectByteCache.get(value)
  if (cached !== undefined) {
    return cached
  }
  let size = 2
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      size += estimateValueBytes(value[index], depth + 1) + 1
    }
  } else {
    for (const [k, v] of Object.entries(value)) {
      if (v === undefined) {
        continue
      }
      size += k.length + 4 + estimateValueBytes(v, depth + 1)
    }
  }
  objectByteCache.set(value, size)
  return size
}

export function estimateHostEntryBytes(entry: UsageDashboardHostEntry): number {
  const hasV2 = entry.v2 !== null && entry.v2.blocks.size > 0
  if (
    !hasV2 &&
    entry.v1Responses.size === 0 &&
    entry.slices.size === 0 &&
    entry.legacySnapshots.size === 0
  ) {
    return 0
  }
  let total = 0
  if (entry.v2 && entry.v2.blocks.size > 0) {
    total += 256 + entry.v2.manifest.size * 128
    for (const block of entry.v2.blocks.values()) {
      total += estimateValueBytes(block)
    }
  }
  for (const slice of entry.slices.values()) {
    total += estimateValueBytes(slice)
  }
  for (const cached of entry.v1Responses.values()) {
    total += estimateValueBytes(cached.response)
  }
  for (const legacy of entry.legacySnapshots.values()) {
    total += estimateValueBytes(legacy.snapshots)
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

type EvictableUnit = {
  readonly entry: UsageDashboardHostEntry
  readonly isActive: boolean
  readonly isLocal: boolean
  readonly touchedAtMs: number
  readonly evict: () => void
}

function collectPinnedEvictableUnits(
  hosts: ReadonlyMap<string, UsageDashboardHostEntry>,
  pinnedHostIds: ReadonlySet<string>,
  activeSelection: UsageDashboardSelectionParams | null
): EvictableUnit[] {
  const units: EvictableUnit[] = []
  for (const entry of hosts.values()) {
    if (!pinnedHostIds.has(entry.hostId) || entry.estimatedBytes <= 0) {
      continue
    }
    const isLocal = entry.kind === 'local'
    if (entry.v2) {
      for (const [key, block] of entry.v2.blocks.entries()) {
        const isActive =
          activeSelection !== null &&
          block.scope === activeSelection.scope &&
          (activeSelection.providerFilter === 'all' ||
            block.provider === activeSelection.providerFilter)
        const touchedAtMs = entry.v2.blockTouchedAtMs.get(key) ?? entry.v2.verifiedAtMs
        units.push({
          entry,
          isActive,
          isLocal,
          touchedAtMs,
          evict: () => {
            if (!entry.v2) {
              return
            }
            entry.v2.blocks.delete(key)
            entry.v2.manifest.delete(key)
            entry.v2.blockTouchedAtMs.delete(key)
            if (entry.v2.blocks.size === 0) {
              entry.v2 = null
              entry.replicaHydrated = false
            }
          }
        })
      }
    }
    for (const [key, cached] of entry.v1Responses.entries()) {
      const isActive =
        activeSelection !== null &&
        cached.scope === activeSelection.scope &&
        cached.range === activeSelection.range &&
        (cached.providerCoverage === 'all' ||
          cached.providerCoverage === activeSelection.providerFilter)
      units.push({
        entry,
        isActive,
        isLocal,
        touchedAtMs: cached.lastAccessedAtMs,
        evict: () => {
          entry.v1Responses.delete(key)
        }
      })
    }
    for (const [key, slice] of entry.slices.entries()) {
      const isActive =
        activeSelection !== null &&
        slice.scope === activeSelection.scope &&
        slice.range === activeSelection.range &&
        (activeSelection.providerFilter === 'all' ||
          slice.provider === activeSelection.providerFilter)
      units.push({
        entry,
        isActive,
        isLocal,
        touchedAtMs: slice.lastAccessedAtMs,
        evict: () => {
          entry.slices.delete(key)
        }
      })
    }
    for (const [key, legacy] of entry.legacySnapshots.entries()) {
      const isActive =
        activeSelection !== null && key === `${activeSelection.scope}:${activeSelection.range}`
      units.push({
        entry,
        isActive,
        isLocal,
        touchedAtMs: legacy.lastAccessedAtMs,
        evict: () => {
          entry.legacySnapshots.delete(key)
        }
      })
    }
  }
  units.sort((left, right) => {
    if (left.isActive !== right.isActive) {
      return left.isActive ? 1 : -1
    }
    if (left.isLocal !== right.isLocal) {
      return left.isLocal ? 1 : -1
    }
    return left.touchedAtMs - right.touchedAtMs
  })
  return units
}

/**
 * Strictly enforces the <= 8 MiB hard in-memory cache budget via whole-unit LRU:
 * 1) evicts unpinned hosts oldest-first;
 * 2) evicts non-active whole blocks/slices/responses from pinned hosts oldest-first;
 * 3) if pinned active units alone still exceed the hard cap, evicts oldest whole active units
 *    leaving explicit coverage gaps until total bytes <= budgetBytes.
 */
export function enforceMemoryBudget(
  hosts: Map<string, UsageDashboardHostEntry>,
  pinnedHostIds: ReadonlySet<string>,
  budgetBytes: number = MAX_MEMORY_CACHE_BYTES,
  activeSelection: UsageDashboardSelectionParams | null = null
): number {
  let total = computeTotalMemoryBytes(hosts)
  if (total <= budgetBytes) {
    return 0
  }

  let evictedCount = 0
  const unpinned = [...hosts.values()]
    .filter((entry) => entry.estimatedBytes > 0 && !pinnedHostIds.has(entry.hostId))
    .sort((left, right) => left.lastAccessedAtMs - right.lastAccessedAtMs)

  for (const entry of unpinned) {
    if (total <= budgetBytes) {
      return evictedCount
    }
    total -= entry.estimatedBytes
    clearHostCachedPayloads(entry)
    entry.replicaHydrated = false
    evictedCount += 1
  }

  if (total <= budgetBytes) {
    return evictedCount
  }

  const units = collectPinnedEvictableUnits(hosts, pinnedHostIds, activeSelection)
  for (const unit of units) {
    if (total <= budgetBytes) {
      break
    }
    const before = unit.entry.estimatedBytes
    unit.evict()
    unit.entry.estimatedBytes = estimateHostEntryBytes(unit.entry)
    total -= Math.max(0, before - unit.entry.estimatedBytes)
    unit.entry.dataVersion += 1
    if (unit.entry.estimatedBytes === 0) {
      unit.entry.replicaHydrated = false
    }
    evictedCount += 1
  }

  return evictedCount
}
