import type { ClaudeUsageSnapshot } from '../../../../shared/agent-usage/analytics/claude-usage-types'
import type { CodexUsageSnapshot } from '../../../../shared/agent-usage/analytics/codex-usage-types'
import type { MuseUsageSnapshot } from '../../../../shared/agent-usage/analytics/muse-usage-types'
import type { OpenCodeUsageSnapshot } from '../../../../shared/agent-usage/analytics/opencode-usage-types'
import { usageApiForHost } from '@/store/slices/usage/usage-host'
import type {
  UsageDashboardQueryRequest,
  UsageDashboardQueryResponse
} from './usage-dashboard-contract'
import type { UsageDashboardEnvironmentDescriptor } from './usage-dashboard-environments'
import { getUsageDashboardProviderMeta } from './usage-dashboard-format'
import {
  convertLegacySnapshotsWithMetadata,
  type LegacyUsageProviderId,
  type LegacyUsageSnapshots
} from './usage-dashboard-legacy-adapter'

export type LegacyHostNotice = {
  readonly kind:
    | 'legacy-degraded'
    | 'legacy-disabled'
    | 'legacy-unavailable'
    | 'legacy-partial-failed'
    | 'legacy-antigravity-unavailable'
    | 'host-failed'
  readonly hostId: string
  readonly hostLabel: string
  readonly detail?: string
}

export type EvaluatedLegacyOutcome = {
  readonly response: UsageDashboardQueryResponse | null
  readonly source: 'legacy' | null
  readonly combinedCacheReadWrite: boolean
  readonly notices: readonly LegacyHostNotice[]
}

export function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeoutMs)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}

export function errorMessageOf(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message
  }
  return String(error)
}

export function requestedLegacyProviders(
  request: UsageDashboardQueryRequest
): LegacyUsageProviderId[] {
  if (!request.provider || request.provider === 'all') {
    return ['claude', 'codex', 'opencode', 'muse']
  }
  if (request.provider === 'antigravity') {
    return []
  }
  return [request.provider]
}

async function fetchSingleLegacyProvider<T>(
  api: {
    refresh?: (args?: { force?: boolean }) => Promise<unknown>
    getSnapshot: (args: {
      scope: 'orca' | 'all'
      range: '7d' | '30d' | '90d'
      limit?: number
    }) => Promise<T>
  },
  args: { scope: 'orca' | 'all'; range: '7d' | '30d' | '90d'; limit: number },
  forceRefresh: boolean,
  timeoutMs: number
): Promise<T> {
  if (forceRefresh && typeof api.refresh === 'function') {
    await withTimeout(api.refresh({ force: true }), timeoutMs, 'Legacy usage refresh timed out')
  }
  return withTimeout(api.getSnapshot(args), timeoutMs, 'Legacy usage snapshot timed out')
}

export async function fetchLegacyHostSnapshots(
  target: { kind: 'local' } | { kind: 'environment'; environmentId: string },
  request: UsageDashboardQueryRequest,
  timeoutMs: number
): Promise<LegacyUsageSnapshots> {
  if (request.range === '24h') {
    return {}
  }
  const requested = new Set(requestedLegacyProviders(request))
  if (requested.size === 0) {
    return {}
  }
  const legacyArgs = { scope: request.scope, range: request.range, limit: 1 }
  const force = Boolean(request.forceRefresh)

  const [claudeRes, codexRes, opencodeRes, museRes] = await Promise.allSettled([
    requested.has('claude')
      ? fetchSingleLegacyProvider(
          usageApiForHost(target, 'claudeUsage'),
          legacyArgs,
          force,
          timeoutMs
        )
      : Promise.resolve(null),
    requested.has('codex')
      ? fetchSingleLegacyProvider(
          usageApiForHost(target, 'codexUsage'),
          legacyArgs,
          force,
          timeoutMs
        )
      : Promise.resolve(null),
    requested.has('opencode')
      ? fetchSingleLegacyProvider(
          usageApiForHost(target, 'openCodeUsage'),
          legacyArgs,
          force,
          timeoutMs
        )
      : Promise.resolve(null),
    requested.has('muse')
      ? fetchSingleLegacyProvider(
          usageApiForHost(target, 'museUsage'),
          legacyArgs,
          force,
          timeoutMs
        )
      : Promise.resolve(null)
  ])

  const snapshots: LegacyUsageSnapshots = {}
  const errors: Partial<Record<LegacyUsageProviderId, string>> = {}

  const apply = <T>(
    id: LegacyUsageProviderId,
    res: PromiseSettledResult<T | null>,
    assign: (value: T) => void
  ): void => {
    if (!requested.has(id)) {
      return
    }
    if (res.status === 'fulfilled') {
      if (res.value !== null) {
        assign(res.value)
      }
    } else {
      errors[id] = errorMessageOf(res.reason)
    }
  }

  apply<ClaudeUsageSnapshot>('claude', claudeRes, (v) => {
    snapshots.claude = v
  })
  apply<CodexUsageSnapshot>('codex', codexRes, (v) => {
    snapshots.codex = v
  })
  apply<OpenCodeUsageSnapshot>('opencode', opencodeRes, (v) => {
    snapshots.opencode = v
  })
  apply<MuseUsageSnapshot>('muse', museRes, (v) => {
    snapshots.muse = v
  })

  return Object.keys(errors).length > 0 ? { ...snapshots, errors } : snapshots
}

export function evaluateLegacyHostOutcome(
  env: UsageDashboardEnvironmentDescriptor,
  legacy: LegacyUsageSnapshots,
  request: UsageDashboardQueryRequest
): EvaluatedLegacyOutcome {
  const requested = requestedLegacyProviders(request)
  if (requested.length === 0) {
    return {
      response: null,
      source: null,
      combinedCacheReadWrite: false,
      notices: [{ kind: 'legacy-antigravity-unavailable', hostId: env.id, hostLabel: env.label }]
    }
  }

  const usable: LegacyUsageSnapshots = {}
  const failedDetails: string[] = []
  const disabledNames: string[] = []
  let succeededCount = 0

  const inspect = <
    T extends {
      scanState: {
        enabled: boolean
        lastScanError: string | null
        lastScanCompletedAt: number | null
      }
    }
  >(
    pid: LegacyUsageProviderId,
    snap: T | null | undefined,
    assign: (value: T) => void
  ): void => {
    if (!requested.includes(pid)) {
      return
    }
    const err = legacy.errors?.[pid]
    if (err) {
      failedDetails.push(`${getUsageDashboardProviderMeta(pid).displayName}: ${err}`)
      return
    }
    if (!snap) {
      return
    }
    if (!snap.scanState.enabled) {
      disabledNames.push(getUsageDashboardProviderMeta(pid).displayName)
      return
    }
    if (snap.scanState.lastScanError && !snap.scanState.lastScanCompletedAt) {
      failedDetails.push(
        `${getUsageDashboardProviderMeta(pid).displayName}: ${snap.scanState.lastScanError}`
      )
      return
    }
    assign(snap)
    succeededCount += 1
  }

  inspect('claude', legacy.claude, (v) => {
    usable.claude = v
  })
  inspect('codex', legacy.codex, (v) => {
    usable.codex = v
  })
  inspect('opencode', legacy.opencode, (v) => {
    usable.opencode = v
  })
  inspect('muse', legacy.muse, (v) => {
    usable.muse = v
  })

  if (succeededCount === 0) {
    if (failedDetails.length > 0) {
      return {
        response: null,
        source: null,
        combinedCacheReadWrite: false,
        notices: [
          {
            kind: 'host-failed',
            hostId: env.id,
            hostLabel: env.label,
            detail: failedDetails.join('; ')
          }
        ]
      }
    }
    return {
      response: null,
      source: null,
      combinedCacheReadWrite: false,
      notices: [
        {
          kind: disabledNames.length > 0 ? 'legacy-disabled' : 'legacy-unavailable',
          hostId: env.id,
          hostLabel: env.label,
          ...(disabledNames.length > 0 ? { detail: disabledNames.join(', ') } : {})
        }
      ]
    }
  }

  const converted = convertLegacySnapshotsWithMetadata(usable, request)
  const notices: LegacyHostNotice[] = [
    { kind: 'legacy-degraded', hostId: env.id, hostLabel: env.label }
  ]
  if (failedDetails.length > 0) {
    notices.push({
      kind: 'legacy-partial-failed',
      hostId: env.id,
      hostLabel: env.label,
      detail: failedDetails.join('; ')
    })
  }
  if (disabledNames.length > 0) {
    notices.push({
      kind: 'legacy-disabled',
      hostId: env.id,
      hostLabel: env.label,
      detail: disabledNames.join(', ')
    })
  }
  return {
    response: converted.response,
    source: 'legacy',
    combinedCacheReadWrite: converted.combinedCacheReadWrite,
    notices
  }
}
