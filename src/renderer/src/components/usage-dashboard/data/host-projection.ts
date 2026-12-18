import { projectReportBlocksToQueryResponse } from '../../../../../shared/usage-dashboard/sync-query-response'
import type {
  UsageDashboardEnvironmentDescriptor,
  UsageDashboardNotice
} from '../usage-dashboard-environments'
import {
  evaluateLegacyHostOutcome,
  requestedLegacyProviders
} from '../usage-dashboard-legacy-fetch'
import type { UsageDashboardQueryResponse } from '../usage-dashboard-contract'
import {
  filterBoundaryCompatibleBlocks,
  hasCalendarWindowRolledOver,
  isV2BlockWindowRolledOver
} from './block-boundaries'
import {
  expectedProvidersForFilter,
  findCachedV1Response,
  hostHasLegacyCoverage,
  hostHasV1Coverage,
  hostHasV2AnyCoverage,
  matchesStaticNotice
} from './host-coverage'
import { projectSlicesToQueryResponse } from './slice-projection'
import {
  blockKey,
  scopeRangeKey,
  type UsageDashboardHostEntry,
  type UsageDashboardSelectionParams
} from './types'

export type HostProjection = {
  readonly response: UsageDashboardQueryResponse | null
  readonly source: 'modern' | 'legacy' | null
  readonly settled: boolean
  readonly combinedCacheReadWrite: boolean
  readonly verifiedAtMs: number
  readonly observedAtMs: number
  readonly partial: boolean
  readonly stale: boolean
  readonly staleWindow: boolean
  readonly notices: UsageDashboardNotice[]
  readonly failed: boolean
}

const EMPTY_PROJECTION: HostProjection = {
  response: null,
  source: null,
  settled: false,
  combinedCacheReadWrite: false,
  verifiedAtMs: 0,
  observedAtMs: 0,
  partial: false,
  stale: false,
  staleWindow: false,
  notices: [],
  failed: false
}

export function projectHostForSelection(
  env: UsageDashboardEnvironmentDescriptor,
  entry: UsageDashboardHostEntry,
  selection: UsageDashboardSelectionParams,
  nowMs: number
): HostProjection {
  const { range, scope, providerFilter } = selection

  if (entry.v2 && hostHasV2AnyCoverage(entry, scope, providerFilter)) {
    const rawBlocks = [...entry.v2.blocks.values()].filter(
      (b) => b.scope === scope && (providerFilter === 'all' || b.provider === providerFilter)
    )
    const { compatible, excludedCount } = filterBoundaryCompatibleBlocks(rawBlocks, range)
    if (compatible.length > 0) {
      const response = projectReportBlocksToQueryResponse(compatible, {
        range,
        scope,
        providerFilter,
        nowMs: entry.v2.publication.asOfMs,
        asOfMs: entry.v2.publication.asOfMs
      })
      const expected = expectedProvidersForFilter(providerFilter)
      const presentProviders = new Set(compatible.map((b) => b.provider))
      const missingProvider = expected.some((provider) => !presentProviders.has(provider))
      let oldestObserved = Number.POSITIVE_INFINITY
      let incompleteBlock = false
      for (const block of compatible) {
        const m = entry.v2.manifest.get(blockKey(block.scope, block.provider))
        if (m && m.observedAtMs > 0) {
          oldestObserved = Math.min(oldestObserved, m.observedAtMs)
        }
        if (
          block.coverage !== 'complete' ||
          (m !== undefined &&
            (m.coverage !== 'complete' || m.status === 'partial' || m.status === 'building'))
        ) {
          incompleteBlock = true
        }
      }
      const staleWindow = compatible.some((b) => isV2BlockWindowRolledOver(b, range, nowMs))
      const partial =
        missingProvider ||
        incompleteBlock ||
        excludedCount > 0 ||
        entry.v2.state === 'partial' ||
        entry.v2.state === 'building' ||
        entry.freshness === 'partial' ||
        entry.freshness === 'building'
      return {
        ...EMPTY_PROJECTION,
        response,
        source: 'modern',
        settled: true,
        verifiedAtMs: entry.v2.verifiedAtMs,
        observedAtMs: Number.isFinite(oldestObserved) ? oldestObserved : entry.v2.observedAtMs,
        partial,
        stale: staleWindow || entry.v2.fromReplica || entry.freshness === 'stale',
        staleWindow
      }
    }
  }

  if (hostHasV1Coverage(entry, scope, range, providerFilter)) {
    const cached = findCachedV1Response(entry, scope, range, providerFilter)
    if (cached) {
      const staleWindow = hasCalendarWindowRolledOver(cached.asOfMs, nowMs, range)
      return {
        ...EMPTY_PROJECTION,
        response: cached.response,
        source: 'modern',
        settled: true,
        verifiedAtMs: cached.verifiedAtMs,
        observedAtMs: cached.observedAtMs,
        stale: staleWindow || entry.freshness === 'stale',
        staleWindow
      }
    }
    const slices = [...entry.slices.values()].filter((s) => s.kind === 'v1')
    const projected = projectSlicesToQueryResponse({
      slices,
      range,
      scope,
      providerFilter,
      fallbackNowMs: nowMs
    })
    if (projected) {
      const expectedCount = expectedProvidersForFilter(providerFilter).length
      return {
        ...EMPTY_PROJECTION,
        response: projected.response,
        source: 'modern',
        settled: true,
        verifiedAtMs: projected.oldestVerifiedAtMs,
        observedAtMs: projected.oldestObservedAtMs,
        partial:
          projected.matchedCount < expectedCount ||
          projected.excludedByBoundaryCount > 0 ||
          projected.hasIncompleteSlice,
        stale: true,
        staleWindow: projected.staleWindow
      }
    }
  }

  if (hostHasLegacyCoverage(entry, scope, range, providerFilter)) {
    if (range === '24h') {
      return {
        ...EMPTY_PROJECTION,
        settled: true,
        notices: [{ kind: 'legacy-24h-skipped', hostId: env.id, hostLabel: env.label }]
      }
    }
    if (providerFilter === 'antigravity') {
      return {
        ...EMPTY_PROJECTION,
        settled: true,
        notices: [{ kind: 'legacy-antigravity-unavailable', hostId: env.id, hostLabel: env.label }]
      }
    }
    const needed = requestedLegacyProviders({ range, scope, provider: providerFilter })
    const group = entry.legacySnapshots.get(scopeRangeKey(scope, range))
    if (group) {
      const presentNeeded = needed.filter((pid) => group.requestedProviders.has(pid))
      const missingRequested = presentNeeded.length < needed.length
      let oldestObserved = Number.POSITIVE_INFINITY
      let oldestVerified = Number.POSITIVE_INFINITY
      let staleWindow = false
      for (const pid of presentNeeded) {
        const meta = group.providerMeta[pid]
        const pidAsOf = meta?.asOfMs ?? group.asOfMs
        if (hasCalendarWindowRolledOver(pidAsOf, nowMs, range)) {
          staleWindow = true
        }
        oldestObserved = Math.min(oldestObserved, meta?.observedAtMs ?? group.observedAtMs)
        oldestVerified = Math.min(oldestVerified, meta?.verifiedAtMs ?? group.verifiedAtMs)
      }
      if (presentNeeded.length === 0) {
        staleWindow = hasCalendarWindowRolledOver(group.asOfMs, nowMs, range)
      }
      const outcome = evaluateLegacyHostOutcome(env, group.snapshots, {
        range,
        scope,
        provider: providerFilter,
        nowMs: group.asOfMs
      })
      const failed = outcome.notices.some(
        (n) =>
          n.kind === 'host-failed' ||
          n.kind === 'legacy-partial-failed' ||
          n.kind === 'legacy-refresh-failed'
      )
      const hasLegacyGap = outcome.notices.some(
        (n) =>
          n.kind === 'legacy-partial-failed' ||
          n.kind === 'legacy-disabled' ||
          n.kind === 'legacy-not-scanned' ||
          n.kind === 'legacy-refresh-failed'
      )
      return {
        response: outcome.response,
        source: outcome.response ? 'legacy' : null,
        settled: !missingRequested,
        combinedCacheReadWrite: outcome.combinedCacheReadWrite,
        verifiedAtMs: Number.isFinite(oldestVerified) ? oldestVerified : group.verifiedAtMs,
        observedAtMs: Number.isFinite(oldestObserved) ? oldestObserved : group.observedAtMs,
        partial: missingRequested || hasLegacyGap,
        stale: staleWindow || entry.freshness === 'stale',
        staleWindow,
        notices: [...outcome.notices],
        failed
      }
    }
    const slices = [...entry.slices.values()].filter((s) => s.kind === 'legacy')
    const projected = projectSlicesToQueryResponse({
      slices,
      range,
      scope,
      providerFilter,
      fallbackNowMs: nowMs
    })
    if (projected) {
      return {
        ...EMPTY_PROJECTION,
        response: projected.response,
        source: 'legacy',
        settled: true,
        combinedCacheReadWrite: projected.combinedCacheReadWrite,
        verifiedAtMs: projected.oldestVerifiedAtMs,
        observedAtMs: projected.oldestObservedAtMs,
        partial:
          projected.matchedCount < needed.length ||
          projected.excludedByBoundaryCount > 0 ||
          projected.hasIncompleteSlice,
        stale: true,
        staleWindow: projected.staleWindow,
        notices: [{ kind: 'legacy-degraded', hostId: env.id, hostLabel: env.label }]
      }
    }
  }

  if (matchesStaticNotice(entry, range)) {
    return {
      ...EMPTY_PROJECTION,
      settled: true,
      notices: [{ kind: entry.staticNotice!.kind, hostId: env.id, hostLabel: env.label }]
    }
  }
  return EMPTY_PROJECTION
}
