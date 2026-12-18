import { USAGE_ANALYTICS_RUNTIME_CAPABILITY } from '../../../../shared/remote-runtime/protocol/host-runtime-capabilities'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { runtimeEnvironmentSupportsCapabilities } from '@/runtime/rpc/compatibility/runtime-capability-proof'
import {
  USAGE_DASHBOARD_RUNTIME_CAPABILITY,
  type UsageDashboardQueryRequest,
  type UsageDashboardQueryResponse
} from './usage-dashboard-contract'
import {
  callRemoteUsageDashboardRpc,
  createRemoteLegacyProviderApiFactory,
  type RemoteUsageRpcOptions
} from './usage-dashboard-remote-rpc'
import { computePartialDailyCostMeta, hasMatchingProviderActivity } from './usage-dashboard-buckets'
import {
  FULL_DEGRADED_FLAGS,
  isEnvironmentConnecting,
  isUsageDashboardHostReachable,
  resolveEffectiveEnvFilter,
  type UsageDashboardCoverage,
  type UsageDashboardDegradedFlags,
  type UsageDashboardEnvironmentDescriptor,
  type UsageDashboardNotice,
  type UsageDashboardNoticeKind
} from './usage-dashboard-environments'
import type { LegacyUsageSnapshots } from './usage-dashboard-legacy-adapter'
import {
  errorMessageOf,
  evaluateLegacyHostOutcome,
  fetchLegacyHostSnapshots,
  requestedLegacyProviders,
  withTimeout
} from './usage-dashboard-legacy-fetch'
import { mergeUsageDashboardResponses } from './usage-dashboard-merge'
import type { UsageDashboardEnvFilter } from './usage-dashboard-store'

export {
  buildUsageDashboardEnvironments,
  FULL_DEGRADED_FLAGS,
  isEnvironmentConnected,
  isEnvironmentConnecting,
  isUsageDashboardHostReachable,
  isUsageDashboardHostReachableState,
  resolveEffectiveEnvFilter,
  resolveEnvironmentConnectionState,
  type UsageDashboardCoverage,
  type UsageDashboardDegradedFlags,
  type UsageDashboardEnvironmentDescriptor,
  type UsageDashboardNotice,
  type UsageDashboardNoticeKind
} from './usage-dashboard-environments'
export { mergeUsageDashboardResponses }

export type UsageDashboardFetchResult = {
  readonly data: UsageDashboardQueryResponse
  readonly notices: readonly UsageDashboardNotice[]
  readonly degraded: UsageDashboardDegradedFlags
  readonly queriedHostCount: number
  readonly pendingHostLabels: readonly string[]
}

export type RemoteUsageCapabilities = {
  readonly supportsDashboard: boolean
  readonly supportsLegacyAnalytics: boolean
}

export type { RemoteUsageRpcOptions }

export type UsageDashboardClientDeps = {
  queryLocalDashboard: (
    req: UsageDashboardQueryRequest
  ) => Promise<UsageDashboardQueryResponse | null>
  queryLocalLegacy: (req: UsageDashboardQueryRequest) => Promise<LegacyUsageSnapshots>
  checkRemoteCapabilities: (environmentId: string) => Promise<RemoteUsageCapabilities>
  queryRemoteDashboard: (
    environmentId: string,
    req: UsageDashboardQueryRequest,
    options?: RemoteUsageRpcOptions
  ) => Promise<UsageDashboardQueryResponse>
  queryRemoteLegacy: (
    environmentId: string,
    req: UsageDashboardQueryRequest,
    options?: RemoteUsageRpcOptions
  ) => Promise<LegacyUsageSnapshots>
}

const LOCAL_QUERY_TIMEOUT_MS = 30_000
const REMOTE_CAPABILITY_TIMEOUT_MS = 5_000
const REMOTE_DASHBOARD_QUERY_TIMEOUT_MS = 30_000

export const defaultUsageDashboardClientDeps: UsageDashboardClientDeps = {
  queryLocalDashboard: async (request) => {
    if (typeof window === 'undefined') {
      return null
    }
    const api = window.api?.usageDashboard
    return api
      ? withTimeout(api.query(request), LOCAL_QUERY_TIMEOUT_MS, 'Local usage query timed out')
      : null
  },
  queryLocalLegacy: (request) =>
    fetchLegacyHostSnapshots({ kind: 'local' }, request, LOCAL_QUERY_TIMEOUT_MS),
  checkRemoteCapabilities: async (environmentId) => {
    const [supportsDashboard, supportsLegacyAnalytics] = await withTimeout(
      runtimeEnvironmentSupportsCapabilities(
        environmentId,
        [USAGE_DASHBOARD_RUNTIME_CAPABILITY, USAGE_ANALYTICS_RUNTIME_CAPABILITY],
        REMOTE_CAPABILITY_TIMEOUT_MS,
        [USAGE_DASHBOARD_RUNTIME_CAPABILITY]
      ),
      REMOTE_CAPABILITY_TIMEOUT_MS + 1_000,
      'Remote capability check timed out'
    )
    return { supportsDashboard, supportsLegacyAnalytics }
  },
  queryRemoteDashboard: (environmentId, request, options) =>
    callRemoteUsageDashboardRpc(environmentId, request, REMOTE_DASHBOARD_QUERY_TIMEOUT_MS, options),
  queryRemoteLegacy: (environmentId, request, options) =>
    fetchLegacyHostSnapshots(
      { kind: 'environment', environmentId },
      request,
      REMOTE_DASHBOARD_QUERY_TIMEOUT_MS,
      createRemoteLegacyProviderApiFactory(environmentId, options)
    )
}

type HostQueryOutcome = {
  readonly response: UsageDashboardQueryResponse | null
  readonly source: 'modern' | 'legacy' | null
  readonly combinedCacheReadWrite: boolean
  readonly notices: readonly UsageDashboardNotice[]
}

function noticeOutcome(
  kind: UsageDashboardNoticeKind,
  env: UsageDashboardEnvironmentDescriptor,
  detail?: string
): HostQueryOutcome {
  return {
    response: null,
    source: null,
    combinedCacheReadWrite: false,
    notices: [{ kind, hostId: env.id, hostLabel: env.label, ...(detail ? { detail } : {}) }]
  }
}

async function querySingleHost(
  env: UsageDashboardEnvironmentDescriptor,
  request: UsageDashboardQueryRequest,
  deps: UsageDashboardClientDeps
): Promise<HostQueryOutcome> {
  if (env.kind === 'local') {
    const modern = await deps.queryLocalDashboard(request)
    if (modern !== null) {
      return { response: modern, source: 'modern', combinedCacheReadWrite: false, notices: [] }
    }
    if (request.range === '24h') {
      return noticeOutcome('local-backend-unavailable', env)
    }
    if (requestedLegacyProviders(request).length === 0) {
      return noticeOutcome('legacy-antigravity-unavailable', env)
    }
    return evaluateLegacyHostOutcome(env, await deps.queryLocalLegacy(request), request)
  }

  const caps = await deps.checkRemoteCapabilities(env.id)
  if (caps.supportsDashboard) {
    return {
      response: await deps.queryRemoteDashboard(env.id, request),
      source: 'modern',
      combinedCacheReadWrite: false,
      notices: []
    }
  }
  if (!caps.supportsLegacyAnalytics) {
    return noticeOutcome('host-unsupported', env)
  }
  if (request.range === '24h') {
    return noticeOutcome('legacy-24h-skipped', env)
  }
  if (requestedLegacyProviders(request).length === 0) {
    return noticeOutcome('legacy-antigravity-unavailable', env)
  }
  return evaluateLegacyHostOutcome(env, await deps.queryRemoteLegacy(env.id, request), request)
}

function summarizeOutcomes(
  targets: readonly UsageDashboardEnvironmentDescriptor[],
  settled: readonly (HostQueryOutcome | null)[],
  staticNotices: readonly UsageDashboardNotice[],
  request: UsageDashboardQueryRequest
): UsageDashboardFetchResult {
  const responses: UsageDashboardQueryResponse[] = []
  const modernResponses: UsageDashboardQueryResponse[] = []
  const legacyResponses: UsageDashboardQueryResponse[] = []
  const notices: UsageDashboardNotice[] = [...staticNotices]
  const pendingHostLabels: string[] = []
  let combinedCacheReadWrite = false

  targets.forEach((env, index) => {
    const outcome = settled[index]
    if (!outcome) {
      pendingHostLabels.push(env.label)
      return
    }
    if (outcome.response) {
      responses.push(outcome.response)
      if (outcome.source === 'modern') {
        modernResponses.push(outcome.response)
      } else if (outcome.source === 'legacy') {
        legacyResponses.push(outcome.response)
      }
    }
    combinedCacheReadWrite = combinedCacheReadWrite || outcome.combinedCacheReadWrite
    notices.push(...outcome.notices)
  })

  const filterProvider = request.provider && request.provider !== 'all' ? request.provider : null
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
    notices,
    degraded: {
      dailyCostCoverage: coverage,
      cacheSavingsCoverage: coverage,
      combinedCacheReadWrite,
      ...partialMeta
    },
    queriedHostCount: targets.length,
    pendingHostLabels
  }
}

export async function queryUsageDashboardAcrossEnvironments(input: {
  readonly envFilter: UsageDashboardEnvFilter
  readonly environments: readonly UsageDashboardEnvironmentDescriptor[]
  readonly request: UsageDashboardQueryRequest
  readonly deps?: UsageDashboardClientDeps
  readonly isWebClient?: boolean
  readonly onProgress?: (partial: UsageDashboardFetchResult) => void
}): Promise<UsageDashboardFetchResult> {
  const deps = input.deps ?? defaultUsageDashboardClientDeps
  const webClient = input.isWebClient ?? isWebClientLocation()
  const effectiveEnvironments = webClient
    ? input.environments.filter((env) => env.kind !== 'local')
    : input.environments
  const effectiveEnvFilter = resolveEffectiveEnvFilter(input.envFilter, effectiveEnvironments)

  const staticNotices: UsageDashboardNotice[] = []
  const targets: UsageDashboardEnvironmentDescriptor[] = []
  for (const env of effectiveEnvironments) {
    if (effectiveEnvFilter !== 'all' && env.id !== effectiveEnvFilter) {
      continue
    }
    if (isEnvironmentConnecting(env)) {
      staticNotices.push({ kind: 'host-connecting', hostId: env.id, hostLabel: env.label })
    } else if (isUsageDashboardHostReachable(env)) {
      targets.push(env)
    } else if (effectiveEnvFilter !== 'all') {
      staticNotices.push({ kind: 'host-offline', hostId: env.id, hostLabel: env.label })
    }
  }

  if (targets.length === 0) {
    return {
      data: mergeUsageDashboardResponses([], input.request),
      notices: staticNotices,
      degraded: FULL_DEGRADED_FLAGS,
      queriedHostCount: 0,
      pendingHostLabels: []
    }
  }

  const settled: (HostQueryOutcome | null)[] = targets.map(() => null)
  let remaining = targets.length
  await Promise.all(
    targets.map(async (env, index) => {
      try {
        settled[index] = await querySingleHost(env, input.request, deps)
      } catch (error: unknown) {
        settled[index] = noticeOutcome('host-failed', env, errorMessageOf(error))
      } finally {
        remaining -= 1
        if (input.onProgress && remaining > 0) {
          input.onProgress(summarizeOutcomes(targets, settled, staticNotices, input.request))
        }
      }
    })
  )

  return summarizeOutcomes(targets, settled, staticNotices, input.request)
}
