import type { ClaudeUsageSnapshot } from '../../../../shared/agent-usage/analytics/claude-usage-types'
import type { CodexUsageSnapshot } from '../../../../shared/agent-usage/analytics/codex-usage-types'
import type { MuseUsageSnapshot } from '../../../../shared/agent-usage/analytics/muse-usage-types'
import type { OpenCodeUsageSnapshot } from '../../../../shared/agent-usage/analytics/opencode-usage-types'
import type { PreloadApi } from '../../../../preload/api-types'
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
    | 'legacy-not-scanned'
    | 'legacy-refresh-failed'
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

type LegacyProviderSnapshot =
  | ClaudeUsageSnapshot
  | CodexUsageSnapshot
  | OpenCodeUsageSnapshot
  | MuseUsageSnapshot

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

function extractScanError(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const direct = Reflect.get(value, 'lastScanError')
  if (typeof direct === 'string' && direct.trim().length > 0) {
    return direct.trim()
  }
  const nested = Reflect.get(value, 'scanState')
  const nestedErr =
    typeof nested === 'object' && nested !== null ? Reflect.get(nested, 'lastScanError') : null
  return typeof nestedErr === 'string' && nestedErr.trim().length > 0 ? nestedErr.trim() : null
}

function hasLegacySnapshotData(snap: LegacyProviderSnapshot): boolean {
  return (
    snap.summary.sessions > 0 ||
    snap.summary.inputTokens > 0 ||
    snap.summary.outputTokens > 0 ||
    snap.daily.length > 0 ||
    snap.modelBreakdown.length > 0
  )
}

function makeLegacyNotice(
  kind: LegacyHostNotice['kind'],
  env: UsageDashboardEnvironmentDescriptor,
  detail?: string
): LegacyHostNotice {
  return { kind, hostId: env.id, hostLabel: env.label, ...(detail ? { detail } : {}) }
}

export function requestedLegacyProviders(
  request: UsageDashboardQueryRequest
): LegacyUsageProviderId[] {
  if (!request.provider || request.provider === 'all') {
    return ['claude', 'codex', 'opencode', 'muse']
  }
  return request.provider === 'antigravity' ? [] : [request.provider]
}

type LegacyProviderApi<T> = {
  refresh?: (args?: { force?: boolean }) => Promise<unknown>
  getSnapshot: (args: {
    scope: 'orca' | 'all'
    range: '7d' | '30d' | '90d'
    limit?: number
  }) => Promise<T>
}

async function fetchSingleLegacyProvider<T>(
  api: LegacyProviderApi<T>,
  args: { scope: 'orca' | 'all'; range: '7d' | '30d' | '90d'; limit: number },
  forceRefresh: boolean,
  timeoutMs: number
): Promise<{ snapshot: T; refreshError: string | null }> {
  let refreshError: string | null = null
  if (forceRefresh && typeof api.refresh === 'function') {
    try {
      const refreshState = await withTimeout(
        api.refresh({ force: true }),
        timeoutMs,
        'Legacy usage refresh timed out'
      )
      refreshError = extractScanError(refreshState)
    } catch (error: unknown) {
      refreshError = errorMessageOf(error)
    }
  }
  const snapshot = await withTimeout(
    api.getSnapshot(args),
    timeoutMs,
    'Legacy usage snapshot timed out'
  )
  return { snapshot, refreshError }
}

type LegacyUsageHostKey = 'claudeUsage' | 'codexUsage' | 'openCodeUsage' | 'museUsage'

export async function fetchLegacyHostSnapshots(
  target: { kind: 'local' } | { kind: 'environment'; environmentId: string },
  request: UsageDashboardQueryRequest,
  timeoutMs: number,
  getRemoteApi?: <Key extends LegacyUsageHostKey>(key: Key) => PreloadApi[Key]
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
  const resolveApi = <Key extends LegacyUsageHostKey>(key: Key): PreloadApi[Key] =>
    target.kind === 'environment' && getRemoteApi ? getRemoteApi(key) : usageApiForHost(target, key)
  const fetchOne = <T>(pid: LegacyUsageProviderId, getApi: () => LegacyProviderApi<T>) =>
    requested.has(pid)
      ? fetchSingleLegacyProvider(getApi(), legacyArgs, force, timeoutMs)
      : Promise.resolve(null)

  const [claudeRes, codexRes, opencodeRes, museRes] = await Promise.allSettled([
    fetchOne('claude', () => resolveApi('claudeUsage')),
    fetchOne('codex', () => resolveApi('codexUsage')),
    fetchOne('opencode', () => resolveApi('openCodeUsage')),
    fetchOne('muse', () => resolveApi('museUsage'))
  ])

  const snapshots: LegacyUsageSnapshots = {}
  const errors: Partial<Record<LegacyUsageProviderId, string>> = {}
  const refreshErrors: Partial<Record<LegacyUsageProviderId, string>> = {}

  const apply = <K extends LegacyUsageProviderId>(
    id: K,
    res: PromiseSettledResult<{
      snapshot: NonNullable<LegacyUsageSnapshots[K]>
      refreshError: string | null
    } | null>
  ): void => {
    if (!requested.has(id)) {
      return
    }
    if (res.status === 'fulfilled' && res.value !== null) {
      snapshots[id] = res.value.snapshot
      if (res.value.refreshError) {
        refreshErrors[id] = res.value.refreshError
      }
    } else if (res.status === 'rejected') {
      errors[id] = errorMessageOf(res.reason)
    }
  }

  apply('claude', claudeRes)
  apply('codex', codexRes)
  apply('opencode', opencodeRes)
  apply('muse', museRes)

  return {
    ...snapshots,
    ...(Object.keys(errors).length > 0 ? { errors } : {}),
    ...(Object.keys(refreshErrors).length > 0 ? { refreshErrors } : {})
  }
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
      notices: [makeLegacyNotice('legacy-antigravity-unavailable', env)]
    }
  }

  const usable: LegacyUsageSnapshots = {}
  const failedDetails: string[] = []
  const staleRefreshDetails: string[] = []
  const disabledNames: string[] = []
  const notScannedNames: string[] = []
  let succeededCount = 0

  const inspect = <K extends LegacyUsageProviderId>(pid: K): void => {
    if (!requested.includes(pid)) {
      return
    }
    const label = getUsageDashboardProviderMeta(pid).displayName
    const err = legacy.errors?.[pid]
    if (err) {
      failedDetails.push(`${label}: ${err}`)
      return
    }
    const snap = legacy[pid]
    if (!snap) {
      return
    }
    if (!snap.scanState.enabled) {
      disabledNames.push(label)
      return
    }
    const scanError =
      legacy.refreshErrors?.[pid] ??
      (snap.scanState.lastScanError?.trim() ? snap.scanState.lastScanError.trim() : null)
    if (scanError) {
      if (!snap.scanState.lastScanCompletedAt) {
        failedDetails.push(`${label}: ${scanError}`)
        return
      }
      staleRefreshDetails.push(`${label}: ${scanError}`)
    } else if (snap.scanState.lastScanCompletedAt === null && !hasLegacySnapshotData(snap)) {
      notScannedNames.push(label)
      return
    }
    usable[pid] = snap
    succeededCount += 1
  }

  inspect('claude')
  inspect('codex')
  inspect('opencode')
  inspect('muse')

  if (succeededCount === 0) {
    const emptyNotices: LegacyHostNotice[] = []
    if (failedDetails.length > 0) {
      emptyNotices.push(makeLegacyNotice('host-failed', env, failedDetails.join('; ')))
    } else {
      if (notScannedNames.length > 0) {
        emptyNotices.push(makeLegacyNotice('legacy-not-scanned', env, notScannedNames.join(', ')))
      }
      if (disabledNames.length > 0) {
        emptyNotices.push(makeLegacyNotice('legacy-disabled', env, disabledNames.join(', ')))
      }
      if (emptyNotices.length === 0) {
        emptyNotices.push(makeLegacyNotice('legacy-unavailable', env))
      }
    }
    return { response: null, source: null, combinedCacheReadWrite: false, notices: emptyNotices }
  }

  const converted = convertLegacySnapshotsWithMetadata(usable, request)
  const notices: LegacyHostNotice[] = [makeLegacyNotice('legacy-degraded', env)]
  if (staleRefreshDetails.length > 0) {
    notices.push(makeLegacyNotice('legacy-refresh-failed', env, staleRefreshDetails.join('; ')))
  }
  if (failedDetails.length > 0) {
    notices.push(makeLegacyNotice('legacy-partial-failed', env, failedDetails.join('; ')))
  }
  if (notScannedNames.length > 0) {
    notices.push(makeLegacyNotice('legacy-not-scanned', env, notScannedNames.join(', ')))
  }
  if (disabledNames.length > 0) {
    notices.push(makeLegacyNotice('legacy-disabled', env, disabledNames.join(', ')))
  }
  return {
    response: converted.response,
    source: 'legacy',
    combinedCacheReadWrite: converted.combinedCacheReadWrite,
    notices
  }
}
