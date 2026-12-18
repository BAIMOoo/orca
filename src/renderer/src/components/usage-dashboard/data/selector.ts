import {
  alignToLocalHourMs,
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
import { resolveHostReplicaBinding } from './host-binding'
import { projectHostForSelection } from './host-projection'
import type {
  HostCatalogContext,
  UsageDashboardHostEntry,
  UsageDashboardSelectionParams,
  UsageDashboardViewSnapshot
} from './types'

export type SelectorInput = {
  readonly hosts: ReadonlyMap<string, UsageDashboardHostEntry>
  readonly context: HostCatalogContext
  readonly selection: UsageDashboardSelectionParams
  readonly allScopeAdmitted: boolean
  readonly cacheMemoryCleared: boolean
  readonly cacheCleared: boolean
  readonly cacheClearFailed: boolean
  readonly externalScopeRevoked: boolean
  readonly externalScopeRevoking: boolean
  readonly externalScopeRevokeFailed: boolean
  readonly nowMs: number
}

export function buildSelectorVersionKey(input: SelectorInput): string {
  const { context } = input
  const effectiveEnvs = context.isWebClient
    ? context.environments.filter((env) => env.kind !== 'local')
    : context.environments
  const effectiveEnvFilter = resolveEffectiveEnvFilter(input.selection.envFilter, effectiveEnvs)
  const parts: string[] = [
    effectiveEnvFilter,
    input.selection.providerFilter,
    input.selection.range,
    input.selection.scope,
    context.isWebClient ? 'w' : 'd',
    String(alignToLocalHourMs(input.nowMs)),
    input.allScopeAdmitted ? '1' : '0',
    input.cacheMemoryCleared ? '1' : '0',
    input.cacheCleared ? '1' : '0',
    input.cacheClearFailed ? '1' : '0',
    input.externalScopeRevoked ? '1' : '0',
    input.externalScopeRevoking ? '1' : '0',
    input.externalScopeRevokeFailed ? '1' : '0'
  ]
  for (const env of effectiveEnvs) {
    if (effectiveEnvFilter !== 'all' && env.id !== effectiveEnvFilter) {
      continue
    }
    const entry = input.hosts.get(env.id)
    const resolved = resolveHostReplicaBinding(env, context)
    parts.push(
      `${env.id}:${env.label}:${env.connectionState ?? (env.online ? '1' : '0')}:${resolved.sessionEpoch}:${resolved.revoked ? 'r' : 'a'}:${entry?.sessionEpoch ?? ''}:${entry?.dataVersion ?? -1}:${entry?.freshness ?? 'none'}:${entry?.inFlightTasks.size ?? 0}:${entry?.activeVerifyId ?? ''}:${entry?.lastError?.atMs ?? 0}:${entry?.staticNotice?.kind ?? ''}:${entry?.staticNotice?.rangeScope ?? ''}`
    )
  }
  return parts.join('|')
}

export function selectUsageDashboardView(input: SelectorInput): UsageDashboardViewSnapshot {
  const {
    hosts,
    context,
    selection,
    allScopeAdmitted,
    cacheMemoryCleared,
    cacheCleared,
    cacheClearFailed,
    externalScopeRevoked,
    externalScopeRevoking,
    externalScopeRevokeFailed
  } = input
  const { range, scope, providerFilter } = selection
  const effectiveEnvs = context.isWebClient
    ? context.environments.filter((env) => env.kind !== 'local')
    : context.environments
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
  const actionFlags = {
    allScopeAdmitted,
    cacheCleared,
    cacheClearFailed,
    externalScopeRevoked,
    externalScopeRevoking,
    externalScopeRevokeFailed,
    nowMs: input.nowMs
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
  let oldestObservedAtMs: number | null = null
  let latestObservedAtMs: number | null = null
  let isRefreshing = false
  let isValidating = false
  let isBuilding = false
  let isPartialCoverage = hasConnectingSelected
  let isStale = false
  let isStaleWindow = false

  for (const env of targets) {
    const resolved = resolveHostReplicaBinding(env, context)
    if (resolved.revoked) {
      continue
    }
    const entry = hosts.get(env.id)
    // Pre-render authoritative identity gate (B1): never project cached data from an outdated identity/auth epoch.
    const identityMatches =
      entry !== undefined &&
      entry.sessionEpoch === resolved.sessionEpoch &&
      entry.bindingKey === resolved.bindingKey
    if (!entry || !identityMatches) {
      if (!cacheMemoryCleared) {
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
    if (projected.stale) {
      isStale = true
    }
    if (projected.staleWindow) {
      isStaleWindow = true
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
      if (!projected.partial) {
        coveredHostCount += 1
      }
      if (projected.verifiedAtMs > 0) {
        oldestVerifiedAtMs =
          oldestVerifiedAtMs === null
            ? projected.verifiedAtMs
            : Math.min(oldestVerifiedAtMs, projected.verifiedAtMs)
      }
      if (projected.observedAtMs > 0) {
        oldestObservedAtMs =
          oldestObservedAtMs === null
            ? projected.observedAtMs
            : Math.min(oldestObservedAtMs, projected.observedAtMs)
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

    if (!settled && !cacheMemoryCleared) {
      pendingHostLabels.push(env.label)
      isPartialCoverage = true
      if (entry.inFlightTasks.size > 0 || entry.hydrating) {
        isRefreshing = true
      }
    }
  }

  if (targets.length === 0 || (responses.length === 0 && settledWithoutDataCount === 0)) {
    const emptyTargets = targets.length === 0
    return {
      data: emptyTargets
        ? mergeUsageDashboardResponses([], { ...request, nowMs: input.nowMs })
        : null,
      hasData: emptyTargets,
      notices,
      degraded: FULL_DEGRADED_FLAGS,
      pendingHostLabels: emptyTargets ? [] : pendingHostLabels,
      isLoading: !emptyTargets && !cacheMemoryCleared,
      isRefreshing:
        !emptyTargets && !cacheMemoryCleared && (isRefreshing || pendingHostLabels.length > 0),
      isValidating: emptyTargets ? false : isValidating,
      isBuilding: emptyTargets ? false : isBuilding,
      coveredHostCount: 0,
      totalTargetHostCount: targets.length,
      oldestVerifiedAtMs: emptyTargets ? null : oldestVerifiedAtMs,
      oldestObservedAtMs: emptyTargets ? null : oldestObservedAtMs,
      latestObservedAtMs: emptyTargets ? null : latestObservedAtMs,
      isPartialCoverage: emptyTargets ? hasConnectingSelected : targets.length > 0,
      isStale: emptyTargets ? false : isStale,
      isStaleWindow: emptyTargets ? false : isStaleWindow,
      ...actionFlags,
      failedHostIds: emptyTargets ? [] : failedHostIds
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
    oldestObservedAtMs,
    latestObservedAtMs,
    isPartialCoverage,
    isStale,
    isStaleWindow,
    ...actionFlags,
    cacheCleared: false,
    failedHostIds
  }
}
