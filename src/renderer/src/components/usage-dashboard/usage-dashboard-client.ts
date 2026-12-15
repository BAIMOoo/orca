import { USAGE_ANALYTICS_RUNTIME_CAPABILITY } from '../../../../shared/remote-runtime/protocol/host-runtime-capabilities'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { runtimeEnvironmentSupportsCapabilities } from '@/runtime/rpc/compatibility/runtime-capability-proof'
import { usageApiForHost } from '@/store/slices/usage/usage-host'
import {
  USAGE_DASHBOARD_RPC_METHOD,
  USAGE_DASHBOARD_RUNTIME_CAPABILITY,
  type UsageDashboardProviderId,
  type UsageDashboardQueryRequest,
  type UsageDashboardQueryResponse
} from './usage-dashboard-contract'
import {
  convertLegacySnapshotsToDashboardResponse,
  type LegacyUsageSnapshots
} from './usage-dashboard-legacy-adapter'
import { mergeUsageDashboardResponses } from './usage-dashboard-merge'
import type { UsageDashboardEnvFilter } from './usage-dashboard-store'

export { mergeUsageDashboardResponses }

export type UsageDashboardEnvironmentDescriptor = {
  readonly id: string
  readonly label: string
  readonly kind: 'local' | 'remote'
  readonly online: boolean
}

export type UsageDashboardNoticeKind =
  | 'legacy-24h-skipped'
  | 'legacy-degraded'
  | 'host-unsupported'
  | 'host-failed'
  | 'local-backend-unavailable'

export type UsageDashboardNotice = {
  readonly kind: UsageDashboardNoticeKind
  readonly hostId: string
  readonly hostLabel: string
  readonly detail?: string
}

export type UsageDashboardFetchResult = {
  readonly data: UsageDashboardQueryResponse
  readonly notices: readonly UsageDashboardNotice[]
  readonly queriedHostCount: number
}

export type RemoteUsageCapabilities = {
  readonly supportsDashboard: boolean
  readonly supportsLegacyAnalytics: boolean
}

export type UsageDashboardClientDeps = {
  queryLocalDashboard: (
    request: UsageDashboardQueryRequest
  ) => Promise<UsageDashboardQueryResponse | null>
  queryLocalLegacy: (request: UsageDashboardQueryRequest) => Promise<LegacyUsageSnapshots>
  checkRemoteCapabilities: (environmentId: string) => Promise<RemoteUsageCapabilities>
  queryRemoteDashboard: (
    environmentId: string,
    request: UsageDashboardQueryRequest
  ) => Promise<UsageDashboardQueryResponse>
  queryRemoteLegacy: (
    environmentId: string,
    request: UsageDashboardQueryRequest
  ) => Promise<LegacyUsageSnapshots>
}

const REMOTE_CAPABILITY_TIMEOUT_MS = 5_000
const REMOTE_DASHBOARD_QUERY_TIMEOUT_MS = 30_000

type PreloadUsageDashboardApi = {
  query: (request: UsageDashboardQueryRequest) => Promise<UsageDashboardQueryResponse>
}

function isPreloadUsageDashboardApi(value: unknown): value is PreloadUsageDashboardApi {
  return (
    typeof value === 'object' &&
    value !== null &&
    'query' in value &&
    typeof Reflect.get(value, 'query') === 'function'
  )
}

function getLocalPreloadDashboardApi(): PreloadUsageDashboardApi | null {
  if (typeof window === 'undefined' || typeof window.api !== 'object' || window.api === null) {
    return null
  }
  const candidate: unknown = Reflect.get(window.api, 'usageDashboard')
  return isPreloadUsageDashboardApi(candidate) ? candidate : null
}

async function fetchLegacyHostSnapshots(
  target: { kind: 'local' } | { kind: 'environment'; environmentId: string },
  request: UsageDashboardQueryRequest
): Promise<LegacyUsageSnapshots> {
  if (request.range === '24h') {
    return {}
  }
  const legacyArgs = { scope: request.scope, range: request.range, limit: 1 } as const
  const provider = request.provider
  const shouldFetch = (id: UsageDashboardProviderId): boolean =>
    !provider || provider === 'all' || provider === id

  const [claudeRes, codexRes, openCodeRes, museRes] = await Promise.allSettled([
    shouldFetch('claude') ? usageApiForHost(target, 'claudeUsage').getSnapshot(legacyArgs) : null,
    shouldFetch('codex') ? usageApiForHost(target, 'codexUsage').getSnapshot(legacyArgs) : null,
    shouldFetch('opencode')
      ? usageApiForHost(target, 'openCodeUsage').getSnapshot(legacyArgs)
      : null,
    shouldFetch('muse') ? usageApiForHost(target, 'museUsage').getSnapshot(legacyArgs) : null
  ])

  return {
    claude: claudeRes.status === 'fulfilled' ? claudeRes.value : null,
    codex: codexRes.status === 'fulfilled' ? codexRes.value : null,
    opencode: openCodeRes.status === 'fulfilled' ? openCodeRes.value : null,
    muse: museRes.status === 'fulfilled' ? museRes.value : null
  }
}

export const defaultUsageDashboardClientDeps: UsageDashboardClientDeps = {
  queryLocalDashboard: async (request) => {
    const api = getLocalPreloadDashboardApi()
    if (!api) {
      return null
    }
    return api.query(request)
  },
  queryLocalLegacy: (request) => fetchLegacyHostSnapshots({ kind: 'local' }, request),
  checkRemoteCapabilities: async (environmentId) => {
    const [supportsDashboard, supportsLegacyAnalytics] =
      await runtimeEnvironmentSupportsCapabilities(
        environmentId,
        [USAGE_DASHBOARD_RUNTIME_CAPABILITY, USAGE_ANALYTICS_RUNTIME_CAPABILITY],
        REMOTE_CAPABILITY_TIMEOUT_MS,
        [USAGE_DASHBOARD_RUNTIME_CAPABILITY]
      )
    return { supportsDashboard, supportsLegacyAnalytics }
  },
  queryRemoteDashboard: (environmentId, request) =>
    callRuntimeRpc<UsageDashboardQueryResponse>(
      { kind: 'environment', environmentId },
      USAGE_DASHBOARD_RPC_METHOD,
      request,
      { timeoutMs: REMOTE_DASHBOARD_QUERY_TIMEOUT_MS }
    ),
  queryRemoteLegacy: (environmentId, request) =>
    fetchLegacyHostSnapshots({ kind: 'environment', environmentId }, request)
}

function errorMessageOf(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message
  }
  return String(error)
}

export async function queryUsageDashboardAcrossEnvironments(input: {
  readonly envFilter: UsageDashboardEnvFilter
  readonly environments: readonly UsageDashboardEnvironmentDescriptor[]
  readonly request: UsageDashboardQueryRequest
  readonly deps?: UsageDashboardClientDeps
}): Promise<UsageDashboardFetchResult> {
  const deps = input.deps ?? defaultUsageDashboardClientDeps
  const { envFilter, environments, request } = input
  const targets =
    envFilter === 'all'
      ? environments.filter((env) => env.kind === 'local' || env.online)
      : environments.filter((env) => env.id === envFilter)

  const notices: UsageDashboardNotice[] = []
  const responses: UsageDashboardQueryResponse[] = []

  const results = await Promise.allSettled(
    targets.map(async (env) => {
      if (env.kind === 'local') {
        const modern = await deps.queryLocalDashboard(request)
        if (modern !== null) {
          return { response: modern, notice: null }
        }
        if (request.range === '24h') {
          return {
            response: null,
            notice: {
              kind: 'local-backend-unavailable' as const,
              hostId: env.id,
              hostLabel: env.label
            }
          }
        }
        const legacy = await deps.queryLocalLegacy(request)
        return {
          response: convertLegacySnapshotsToDashboardResponse(legacy, request),
          notice: {
            kind: 'legacy-degraded' as const,
            hostId: env.id,
            hostLabel: env.label
          }
        }
      }

      const caps = await deps.checkRemoteCapabilities(env.id)
      if (caps.supportsDashboard) {
        const modern = await deps.queryRemoteDashboard(env.id, request)
        return { response: modern, notice: null }
      }
      if (!caps.supportsLegacyAnalytics) {
        return {
          response: null,
          notice: {
            kind: 'host-unsupported' as const,
            hostId: env.id,
            hostLabel: env.label
          }
        }
      }
      if (request.range === '24h') {
        return {
          response: null,
          notice: {
            kind: 'legacy-24h-skipped' as const,
            hostId: env.id,
            hostLabel: env.label
          }
        }
      }
      const legacy = await deps.queryRemoteLegacy(env.id, request)
      return {
        response: convertLegacySnapshotsToDashboardResponse(legacy, request),
        notice: {
          kind: 'legacy-degraded' as const,
          hostId: env.id,
          hostLabel: env.label
        }
      }
    })
  )

  results.forEach((result, index) => {
    const env = targets[index]
    if (!env) {
      return
    }
    if (result.status === 'fulfilled') {
      if (result.value.response) {
        responses.push(result.value.response)
      }
      if (result.value.notice) {
        notices.push(result.value.notice)
      }
    } else {
      notices.push({
        kind: 'host-failed',
        hostId: env.id,
        hostLabel: env.label,
        detail: errorMessageOf(result.reason)
      })
    }
  })

  return {
    data: mergeUsageDashboardResponses(responses, request),
    notices,
    queriedHostCount: targets.length
  }
}
