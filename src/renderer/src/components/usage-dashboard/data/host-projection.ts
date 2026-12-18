import { projectReportBlocksToQueryResponse } from '../../../../../shared/usage-dashboard/sync-query-response'
import type {
  UsageDashboardEnvironmentDescriptor,
  UsageDashboardNotice
} from '../usage-dashboard-environments'
import { evaluateLegacyHostOutcome } from '../usage-dashboard-legacy-fetch'
import type { UsageDashboardQueryResponse } from '../usage-dashboard-contract'
import { hostHasLegacyCoverage, hostHasV1Coverage, hostHasV2Coverage } from './host-coverage'
import { projectSlicesToQueryResponse } from './slice-projection'
import {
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

  if (entry.v2 && hostHasV2Coverage(entry, scope, providerFilter)) {
    const blocks = [...entry.v2.blocks.values()].filter(
      (b) => b.scope === scope && (providerFilter === 'all' || b.provider === providerFilter)
    )
    if (blocks.length > 0) {
      const response = projectReportBlocksToQueryResponse(blocks, {
        range,
        scope,
        providerFilter,
        nowMs: entry.v2.publication.asOfMs,
        asOfMs: entry.v2.publication.asOfMs
      })
      return {
        ...EMPTY_PROJECTION,
        response,
        source: 'modern',
        settled: true,
        verifiedAtMs: entry.v2.verifiedAtMs,
        observedAtMs: entry.v2.observedAtMs,
        partial: blocks.some((b) => b.coverage !== 'complete')
      }
    }
  }

  if (hostHasV1Coverage(entry, scope, range, providerFilter)) {
    const cached = entry.v1Responses.get(scopeRangeKey(scope, range))
    if (
      cached &&
      (cached.providerCoverage === 'all' || cached.providerCoverage === providerFilter)
    ) {
      return {
        ...EMPTY_PROJECTION,
        response: cached.response,
        source: 'modern',
        settled: true,
        verifiedAtMs: cached.verifiedAtMs,
        observedAtMs: cached.observedAtMs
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
      return {
        ...EMPTY_PROJECTION,
        response: projected,
        source: 'modern',
        settled: true,
        verifiedAtMs: slices[0]?.verifiedAtMs ?? 0,
        observedAtMs: slices[0]?.observedAtMs ?? 0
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
    const group = entry.legacySnapshots.get(scopeRangeKey(scope, range))
    if (group) {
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
      return {
        response: outcome.response,
        source: outcome.response ? 'legacy' : null,
        settled: true,
        combinedCacheReadWrite: outcome.combinedCacheReadWrite,
        verifiedAtMs: group.verifiedAtMs,
        observedAtMs: group.observedAtMs,
        partial: false,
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
        response: projected,
        source: 'legacy',
        settled: true,
        combinedCacheReadWrite: slices.some((s) => s.combinedCacheReadWrite),
        verifiedAtMs: slices[0]?.verifiedAtMs ?? 0,
        observedAtMs: slices[0]?.observedAtMs ?? 0,
        notices: [{ kind: 'legacy-degraded', hostId: env.id, hostLabel: env.label }]
      }
    }
  }

  if (entry.staticNoticeKind) {
    return {
      ...EMPTY_PROJECTION,
      settled: true,
      notices: [{ kind: entry.staticNoticeKind, hostId: env.id, hostLabel: env.label }]
    }
  }
  return EMPTY_PROJECTION
}
