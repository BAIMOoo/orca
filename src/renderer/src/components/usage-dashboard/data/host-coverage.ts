import { USAGE_DASHBOARD_PROVIDERS } from '../../../../../shared/usage-dashboard/constants'
import type { UsageDashboardReportBlock } from '../../../../../shared/usage-dashboard/sync-types'
import { requestedLegacyProviders } from '../usage-dashboard-legacy-fetch'
import type {
  UsageDashboardProviderId,
  UsageDashboardRange,
  UsageDashboardScope
} from '../usage-dashboard-contract'
import {
  blocksHaveSameBoundaries,
  hasCalendarWindowRolledOver,
  isV2BlockWindowRolledOver,
  sliceBoundarySignature
} from './block-boundaries'
import {
  blockKey,
  scopeRangeKey,
  v1ResponseKey,
  type UsageDashboardHostEntry,
  type UsageDashboardSelectionParams
} from './types'

export const V2_FRESH_TTL_MS = 15_000
export const V1_FRESH_TTL_MS = 30_000
export const LEGACY_FRESH_TTL_MS = 60_000
export const STATIC_NOTICE_TTL_MS = 30_000
export const ERROR_BACKOFF_TTL_MS = 5_000

export function expectedProvidersForFilter(
  providerFilter: UsageDashboardProviderId | 'all'
): readonly UsageDashboardProviderId[] {
  return providerFilter === 'all' ? USAGE_DASHBOARD_PROVIDERS : [providerFilter]
}

export function matchesStaticNotice(
  entry: UsageDashboardHostEntry,
  range: UsageDashboardRange
): boolean {
  return (
    entry.staticNotice !== null &&
    (entry.staticNotice.rangeScope === 'all' || entry.staticNotice.rangeScope === range)
  )
}

export function hostHasV2AnyCoverage(
  entry: UsageDashboardHostEntry,
  scope: UsageDashboardScope,
  providerFilter: UsageDashboardProviderId | 'all'
): boolean {
  if (!entry.v2 || entry.v2.blocks.size === 0) {
    return false
  }
  if (providerFilter !== 'all') {
    return entry.v2.blocks.has(blockKey(scope, providerFilter))
  }
  for (const block of entry.v2.blocks.values()) {
    if (block.scope === scope) {
      return true
    }
  }
  return false
}

export function hostHasV2FullCoverage(
  entry: UsageDashboardHostEntry,
  scope: UsageDashboardScope,
  providerFilter: UsageDashboardProviderId | 'all'
): boolean {
  if (
    !entry.v2 ||
    entry.v2.blocks.size === 0 ||
    entry.v2.publication.epoch === 'building' ||
    entry.v2.state === 'building' ||
    entry.v2.state === 'partial'
  ) {
    return false
  }
  let referenceBlock: UsageDashboardReportBlock | null = null
  for (const provider of expectedProvidersForFilter(providerFilter)) {
    const key = blockKey(scope, provider)
    const block = entry.v2.blocks.get(key)
    const manifestEntry = entry.v2.manifest.get(key)
    const manifestBad =
      manifestEntry !== undefined &&
      (manifestEntry.coverage !== 'complete' ||
        manifestEntry.status === 'building' ||
        manifestEntry.status === 'partial')
    if (!block || block.coverage !== 'complete' || manifestBad) {
      return false
    }
    if (!referenceBlock) {
      referenceBlock = block
    } else if (!blocksHaveSameBoundaries(block, referenceBlock)) {
      return false
    }
  }
  return true
}

export function findCachedV1Response(
  entry: UsageDashboardHostEntry,
  scope: UsageDashboardScope,
  range: UsageDashboardRange,
  providerFilter: UsageDashboardProviderId | 'all'
) {
  const allResp = entry.v1Responses.get(v1ResponseKey(scope, range, 'all'))
  if (providerFilter === 'all') {
    return allResp
  }
  const providerResp = entry.v1Responses.get(v1ResponseKey(scope, range, providerFilter))
  if (!allResp) {
    return providerResp
  }
  if (!providerResp) {
    return allResp
  }
  const providerNewer =
    providerResp.fetchSeq !== allResp.fetchSeq
      ? providerResp.fetchSeq > allResp.fetchSeq
      : providerResp.verifiedAtMs >= allResp.verifiedAtMs
  return providerNewer ? providerResp : allResp
}

function slicesFullyCoverProviders(
  entry: UsageDashboardHostEntry,
  kind: 'v1' | 'legacy',
  scope: UsageDashboardScope,
  range: UsageDashboardRange,
  expected: readonly UsageDashboardProviderId[]
): boolean {
  let refSig: string | null = null
  for (const provider of expected) {
    const slice = entry.slices.get(`${scope}:${range}:${provider}`)
    if (!slice || slice.kind !== kind || slice.coverage !== 'complete') {
      return false
    }
    const sig = sliceBoundarySignature(slice)
    if (refSig === null) {
      refSig = sig
    } else if (sig !== refSig) {
      return false
    }
  }
  return expected.length > 0
}

export function hostHasV1FullCoverage(
  entry: UsageDashboardHostEntry,
  scope: UsageDashboardScope,
  range: UsageDashboardRange,
  providerFilter: UsageDashboardProviderId | 'all'
): boolean {
  return (
    findCachedV1Response(entry, scope, range, providerFilter) !== undefined ||
    slicesFullyCoverProviders(entry, 'v1', scope, range, expectedProvidersForFilter(providerFilter))
  )
}

function hasMatchingSlice(
  entry: UsageDashboardHostEntry,
  kind: 'v1' | 'legacy',
  scope: UsageDashboardScope,
  range: UsageDashboardRange,
  providerFilter: UsageDashboardProviderId | 'all'
): boolean {
  for (const slice of entry.slices.values()) {
    if (
      slice.kind === kind &&
      slice.scope === scope &&
      slice.range === range &&
      (providerFilter === 'all' || slice.provider === providerFilter)
    ) {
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
  return (
    findCachedV1Response(entry, scope, range, providerFilter) !== undefined ||
    hasMatchingSlice(entry, 'v1', scope, range, providerFilter)
  )
}

export function hostHasLegacyFullCoverage(
  entry: UsageDashboardHostEntry,
  scope: UsageDashboardScope,
  range: UsageDashboardRange,
  providerFilter: UsageDashboardProviderId | 'all'
): boolean {
  if (range === '24h' || providerFilter === 'antigravity') {
    return entry.protocol === 'legacy'
  }
  const needed = requestedLegacyProviders({ range, scope, provider: providerFilter })
  const group = entry.legacySnapshots.get(scopeRangeKey(scope, range))
  return (
    (group !== undefined && needed.every((pid) => group.requestedProviders.has(pid))) ||
    slicesFullyCoverProviders(entry, 'legacy', scope, range, needed)
  )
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
  const needed = requestedLegacyProviders({ range, scope, provider: providerFilter })
  const group = entry.legacySnapshots.get(scopeRangeKey(scope, range))
  return (
    (group !== undefined && needed.some((pid) => group.requestedProviders.has(pid))) ||
    hasMatchingSlice(entry, 'legacy', scope, range, providerFilter)
  )
}

export function hostHasCoverageForSelection(
  entry: UsageDashboardHostEntry,
  selection: Pick<UsageDashboardSelectionParams, 'scope' | 'range' | 'providerFilter'>
): boolean {
  const { scope, range, providerFilter } = selection
  if (matchesStaticNotice(entry, range)) {
    return true
  }
  return (
    hostHasV2AnyCoverage(entry, scope, providerFilter) ||
    hostHasV1Coverage(entry, scope, range, providerFilter) ||
    hostHasLegacyCoverage(entry, scope, range, providerFilter)
  )
}

function isV2SelectionWindowRolledOver(
  entry: UsageDashboardHostEntry,
  scope: UsageDashboardScope,
  range: UsageDashboardRange,
  providerFilter: UsageDashboardProviderId | 'all',
  nowMs: number
): boolean {
  if (!entry.v2) {
    return true
  }
  for (const provider of expectedProvidersForFilter(providerFilter)) {
    const block = entry.v2.blocks.get(blockKey(scope, provider))
    if (block && isV2BlockWindowRolledOver(block, range, nowMs)) {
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
  if (matchesStaticNotice(entry, range)) {
    return nowMs - entry.staticNotice!.atMs < STATIC_NOTICE_TTL_MS
  }
  if (entry.freshness === 'stale') {
    return false
  }
  if (entry.v2 && hostHasV2FullCoverage(entry, scope, providerFilter)) {
    if (entry.v2.fromReplica || entry.freshness === 'building' || entry.freshness === 'partial') {
      return false
    }
    return (
      !isV2SelectionWindowRolledOver(entry, scope, range, providerFilter, nowMs) &&
      nowMs - entry.v2.verifiedAtMs < V2_FRESH_TTL_MS
    )
  }
  if (hostHasV1FullCoverage(entry, scope, range, providerFilter)) {
    const cached = findCachedV1Response(entry, scope, range, providerFilter)
    return (
      cached !== undefined &&
      !hasCalendarWindowRolledOver(cached.asOfMs, nowMs, range) &&
      nowMs - cached.verifiedAtMs < V1_FRESH_TTL_MS
    )
  }
  if (hostHasLegacyFullCoverage(entry, scope, range, providerFilter)) {
    if (range === '24h' || providerFilter === 'antigravity') {
      return nowMs - entry.lastAccessedAtMs < LEGACY_FRESH_TTL_MS
    }
    const group = entry.legacySnapshots.get(scopeRangeKey(scope, range))
    if (!group) {
      return false
    }
    let oldestVerified = Number.POSITIVE_INFINITY
    for (const pid of requestedLegacyProviders({ range, scope, provider: providerFilter })) {
      const meta = group.providerMeta[pid]
      if (hasCalendarWindowRolledOver(meta?.asOfMs ?? group.asOfMs, nowMs, range)) {
        return false
      }
      oldestVerified = Math.min(oldestVerified, meta?.verifiedAtMs ?? group.verifiedAtMs)
    }
    const refVerified = Number.isFinite(oldestVerified) ? oldestVerified : group.verifiedAtMs
    return nowMs - refVerified < LEGACY_FRESH_TTL_MS
  }
  return false
}

export function isHostInErrorBackoff(entry: UsageDashboardHostEntry, nowMs: number): boolean {
  return entry.lastError !== null && nowMs - entry.lastError.atMs < ERROR_BACKOFF_TTL_MS
}
