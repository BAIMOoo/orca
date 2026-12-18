import {
  computePartialDailyCostMeta,
  hasMatchingProviderActivity
} from '../usage-dashboard-buckets'
import {
  FULL_DEGRADED_FLAGS,
  isEnvironmentConnecting,
  isUsageDashboardHostReachable,
  resolveEffectiveEnvFilter,
  type UsageDashboardCoverage,
  type UsageDashboardEnvironmentDescriptor,
  type UsageDashboardNotice
} from '../usage-dashboard-environments'
import { mergeUsageDashboardResponses } from '../usage-dashboard-merge'
import type { UsageDashboardQueryResponse } from '../usage-dashboard-contract'
import { projectHostForSelection } from './host-projection'
import type {
  UsageDashboardHostEntry,
  UsageDashboardSelectionParams,
  UsageDashboardViewSnapshot
} from './types'

export type SelectorInput = {
  readonly hosts: ReadonlyMap<string, UsageDashboardHostEntry>
  readonly environments: readonly UsageDashboardEnvironmentDescriptor[]
  readonly selection: UsageDashboardSelectionParams
  readonly isWebClient: boolean
  readonly allScopeAdmitted: boolean
  readonly cacheCleared: boolean
  readonly externalScopeRevoked: boolean
  readonly nowMs: number
}

export function buildSelectorVersionKey(input: SelectorInput): string {
  const effectiveEnvs = input.isWebClient
    ? input.environments.filter((env) => env.kind !== 'local')
    : input.environments
  const effectiveEnvFilter = resolveEffectiveEnvFilter(input.selection.envFilter, effectiveEnvs)
  const parts: string[] = [
    effectiveEnvFilter,
    input.selection.providerFilter,
    input.selection.range,
    input.selection.scope,
    input.isWebClient ? 'w' : 'd',
    input.allScopeAdmitted ? '1' : '0',
    input.cacheCleared ? '1' : '0',
    input.externalScopeRevoked ? '1' : '0'
  ]
  for (const env of effectiveEnvs) {
    if (effectiveEnvFilter !== 'all' && env.id !== effectiveEnvFilter) {
      continue
    }
    const entry = input.hosts.get(env.id)
    parts.push(
      `${env.id}:${env.label}:${env.connectionState ?? (env.online ? '1' : '0')}:${entry?.dataVersion ?? -1}:${entry?.freshness ?? 'none'}:${entry?.inFlightKeys.size ?? 0}:${entry?.activeVerifyId ?? ''}:${entry?.lastError?.atMs ?? 0}:${entry?.staticNoticeKind ?? ''}`
    )
  }
  return parts.join('|')
}

export function selectUsageDashboardView(input: SelectorInput): UsageDashboardViewSnapshot {
  const { hosts, selection, isWebClient, allScopeAdmitted, cacheCleared, externalScopeRevoked } =
    input
  const { range, scope, providerFilter } = selection
  const effectiveEnvs = isWebClient
    ? input.environments.filter((env) => env.kind !== 'local')
    : input.environments
  const effectiveEnvFilter = resolveEffectiveEnvFilter(selection.envFilter, effectiveEnvs)

  const notices: UsageDashboardNotice[] = []
  const targets: UsageDashboardEnvironmentDescriptor[] = []
  let hasConnectingSelected = false

  for (const env of effectiveEnvs) {
    if (effectiveEnvFilter !== 'all' && env.id !== effectiveEnvFilter) {
      continue
    }
    if (isEnvironmentConnecting(env)) {
      hasConnectingSelected = true
      notices.push({ kind: 'host-connecting', hostId: env.id, hostLabel: env.label })
    } else if (isUsageDashboardHostReachable(env)) {
      targets.push(env)
    } else if (effectiveEnvFilter !== 'all') {
      notices.push({ kind: 'host-offline', hostId: env.id, hostLabel: env.label })
    }
  }

  const request = { range, scope, provider: providerFilter }
  if (targets.length === 0) {
    return {
      data: mergeUsageDashboardResponses([], { ...request, nowMs: input.nowMs }),
      hasData: true,
      notices,
      degraded: FULL_DEGRADED_FLAGS,
      pendingHostLabels: [],
      isLoading: false,
      isRefreshing: false,
      isValidating: false,
      isBuilding: false,
      coveredHostCount: 0,
      totalTargetHostCount: 0,
      oldestVerifiedAtMs: null,
      latestObservedAtMs: null,
      isPartialCoverage: hasConnectingSelected,
      allScopeAdmitted,
      cacheCleared,
      externalScopeRevoked,
      failedHostIds: []
    }
  }

  const responses: UsageDashboardQueryResponse[] = []
  const modernResponses: UsageDashboardQueryResponse[] = []
  const legacyResponses: UsageDashboardQueryResponse[] = []
  const pendingHostLabels: string[] = []
  const failedHostIds: string[] = []
  let combinedCacheReadWrite = false
  let coveredHostCount = 0
  let settledWithoutDataCount = 0
  let oldestVerifiedAtMs: number | null = null
  let latestObservedAtMs: number | null = null
  let isRefreshing = false
  let isValidating = false
  let isBuilding = false
  let isPartialCoverage = hasConnectingSelected

  for (const env of targets) {
    const entry = hosts.get(env.id)
    if (!entry) {
      if (!cacheCleared) {
        pendingHostLabels.push(env.label)
        isPartialCoverage = true
      }
      continue
    }
    if (entry.activeVerifyId !== null || entry.freshness === 'verifying') {
      isRefreshing = true
    }
    if (entry.freshness === 'validating') {
      isValidating = true
    }
    if (entry.freshness === 'building') {
      isBuilding = true
      isPartialCoverage = true
    }

    const projected = projectHostForSelection(env, entry, selection, input.nowMs)
    notices.push(...projected.notices)
    combinedCacheReadWrite = combinedCacheReadWrite || projected.combinedCacheReadWrite
    if (projected.partial) {
      isPartialCoverage = true
    }
    if (projected.failed && !failedHostIds.includes(env.id)) {
      failedHostIds.push(env.id)
    }
    if (projected.response) {
      responses.push(projected.response)
      if (projected.source === 'modern') {
        modernResponses.push(projected.response)
      } else if (projected.source === 'legacy') {
        legacyResponses.push(projected.response)
      }
      coveredHostCount += 1
      if (projected.verifiedAtMs > 0) {
        oldestVerifiedAtMs =
          oldestVerifiedAtMs === null
            ? projected.verifiedAtMs
            : Math.min(oldestVerifiedAtMs, projected.verifiedAtMs)
      }
      if (projected.observedAtMs > 0) {
        latestObservedAtMs =
          latestObservedAtMs === null
            ? projected.observedAtMs
            : Math.max(latestObservedAtMs, projected.observedAtMs)
      }
    } else if (projected.settled) {
      settledWithoutDataCount += 1
    }

    let settled = projected.settled
    if (entry.lastError && (!settled || projected.response !== null)) {
      const errorNotices = entry.lastError.notices ?? [
        {
          kind: 'host-failed' as const,
          hostId: env.id,
          hostLabel: env.label,
          detail: entry.lastError.message
        }
      ]
      notices.push(...errorNotices)
      if (!failedHostIds.includes(env.id)) {
        failedHostIds.push(env.id)
      }
      if (!projected.response) {
        settledWithoutDataCount += 1
        settled = true
      }
      isPartialCoverage = true
    }

    if (!settled && !cacheCleared) {
      pendingHostLabels.push(env.label)
      isPartialCoverage = true
      if (entry.inFlightKeys.size > 0 || entry.hydrating) {
        isRefreshing = true
      }
    }
  }

  if (coveredHostCount === 0 && settledWithoutDataCount === 0) {
    return {
      data: null,
      hasData: false,
      notices,
      degraded: FULL_DEGRADED_FLAGS,
      pendingHostLabels,
      isLoading: !cacheCleared,
      isRefreshing: !cacheCleared && (isRefreshing || pendingHostLabels.length > 0),
      isValidating,
      isBuilding,
      coveredHostCount: 0,
      totalTargetHostCount: targets.length,
      oldestVerifiedAtMs,
      latestObservedAtMs,
      isPartialCoverage: targets.length > 0,
      allScopeAdmitted,
      cacheCleared,
      externalScopeRevoked,
      failedHostIds
    }
  }

  const filterProvider = providerFilter !== 'all' ? providerFilter : null
  const coverage: UsageDashboardCoverage =
    legacyResponses.length === 0
      ? 'full'
      : modernResponses.length > 0 && hasMatchingProviderActivity(modernResponses, filterProvider)
        ? 'partial'
        : 'unavailable'
  const partialMeta =
    coverage === 'partial'
      ? computePartialDailyCostMeta(modernResponses, legacyResponses, filterProvider)
      : undefined

  return {
    data: mergeUsageDashboardResponses(responses, request),
    hasData: true,
    notices,
    degraded: {
      dailyCostCoverage: coverage,
      cacheSavingsCoverage: coverage,
      combinedCacheReadWrite,
      ...partialMeta
    },
    pendingHostLabels,
    isLoading: false,
    isRefreshing: isRefreshing || pendingHostLabels.length > 0,
    isValidating,
    isBuilding,
    coveredHostCount,
    totalTargetHostCount: targets.length,
    oldestVerifiedAtMs,
    latestObservedAtMs,
    isPartialCoverage,
    allScopeAdmitted,
    cacheCleared: false,
    externalScopeRevoked,
    failedHostIds
  }
}
