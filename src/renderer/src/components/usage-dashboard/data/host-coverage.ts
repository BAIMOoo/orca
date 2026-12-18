import { requestedLegacyProviders } from '../usage-dashboard-legacy-fetch'
import type {
  UsageDashboardProviderId,
  UsageDashboardRange,
  UsageDashboardScope
} from '../usage-dashboard-contract'
import {
  scopeRangeKey,
  type UsageDashboardHostEntry,
  type UsageDashboardSelectionParams
} from './types'

export const V2_FRESH_TTL_MS = 15_000
export const V1_FRESH_TTL_MS = 30_000
export const LEGACY_FRESH_TTL_MS = 60_000
export const ERROR_BACKOFF_TTL_MS = 5_000

export function hostHasV2Coverage(
  entry: UsageDashboardHostEntry,
  scope: UsageDashboardScope,
  providerFilter: UsageDashboardProviderId | 'all'
): boolean {
  if (!entry.v2 || entry.v2.blocks.size === 0) {
    return false
  }
  if (providerFilter !== 'all') {
    return entry.v2.blocks.has(`${scope}:${providerFilter}`)
  }
  for (const block of entry.v2.blocks.values()) {
    if (block.scope === scope) {
      return true
    }
  }
  return false
}

export function hostHasV1Coverage(
  entry: UsageDashboardHostEntry,
  scope: UsageDashboardScope,
  range: UsageDashboardRange,
  providerFilter: UsageDashboardProviderId | 'all'
): boolean {
  const cached = entry.v1Responses.get(scopeRangeKey(scope, range))
  if (cached && (cached.providerCoverage === 'all' || cached.providerCoverage === providerFilter)) {
    return true
  }
  for (const slice of entry.slices.values()) {
    if (
      slice.kind === 'v1' &&
      slice.scope === scope &&
      slice.range === range &&
      (providerFilter === 'all' || slice.provider === providerFilter)
    ) {
      return true
    }
  }
  return false
}

export function hostHasLegacyCoverage(
  entry: UsageDashboardHostEntry,
  scope: UsageDashboardScope,
  range: UsageDashboardRange,
  providerFilter: UsageDashboardProviderId | 'all'
): boolean {
  if (range === '24h' || providerFilter === 'antigravity') {
    return entry.protocol === 'legacy'
  }
  const group = entry.legacySnapshots.get(scopeRangeKey(scope, range))
  if (group) {
    const needed = requestedLegacyProviders({ range, scope, provider: providerFilter })
    if (needed.every((pid) => group.requestedProviders.has(pid))) {
      return true
    }
  }
  for (const slice of entry.slices.values()) {
    if (
      slice.kind === 'legacy' &&
      slice.scope === scope &&
      slice.range === range &&
      (providerFilter === 'all' || slice.provider === providerFilter)
    ) {
      return true
    }
  }
  return false
}

export function hostHasCoverageForSelection(
  entry: UsageDashboardHostEntry,
  selection: Pick<UsageDashboardSelectionParams, 'scope' | 'range' | 'providerFilter'>
): boolean {
  const { scope, range, providerFilter } = selection
  if (entry.staticNoticeKind) {
    return true
  }
  return (
    hostHasV2Coverage(entry, scope, providerFilter) ||
    hostHasV1Coverage(entry, scope, range, providerFilter) ||
    hostHasLegacyCoverage(entry, scope, range, providerFilter)
  )
}

function isV2WindowRolledOver(
  entry: UsageDashboardHostEntry,
  scope: UsageDashboardScope,
  range: UsageDashboardRange,
  nowMs: number
): boolean {
  if (!entry.v2) {
    return true
  }
  for (const block of entry.v2.blocks.values()) {
    if (block.scope !== scope) {
      continue
    }
    const win = block.windows[range]
    if (win && win.endMs <= nowMs) {
      return true
    }
  }
  return false
}

export function isHostFreshForSelection(
  entry: UsageDashboardHostEntry,
  selection: Pick<UsageDashboardSelectionParams, 'scope' | 'range' | 'providerFilter'>,
  nowMs: number
): boolean {
  const { scope, range, providerFilter } = selection
  if (entry.staticNoticeKind) {
    return true
  }
  if (entry.v2 && hostHasV2Coverage(entry, scope, providerFilter)) {
    if (entry.v2.fromReplica || entry.freshness === 'building') {
      return false
    }
    if (isV2WindowRolledOver(entry, scope, range, nowMs)) {
      return false
    }
    return nowMs - entry.v2.verifiedAtMs < V2_FRESH_TTL_MS
  }
  if (hostHasV1Coverage(entry, scope, range, providerFilter)) {
    const cached = entry.v1Responses.get(scopeRangeKey(scope, range))
    if (
      cached &&
      (cached.providerCoverage === 'all' || cached.providerCoverage === providerFilter)
    ) {
      return nowMs - cached.verifiedAtMs < V1_FRESH_TTL_MS
    }
    // Hydrated replica slices without live v1 response trigger silent background validation.
    return false
  }
  if (hostHasLegacyCoverage(entry, scope, range, providerFilter)) {
    if (range === '24h' || providerFilter === 'antigravity') {
      return true
    }
    const group = entry.legacySnapshots.get(scopeRangeKey(scope, range))
    if (group) {
      return nowMs - group.verifiedAtMs < LEGACY_FRESH_TTL_MS
    }
    return false
  }
  return false
}

export function isHostInErrorBackoff(entry: UsageDashboardHostEntry, nowMs: number): boolean {
  return entry.lastError !== null && nowMs - entry.lastError.atMs < ERROR_BACKOFF_TTL_MS
}
