import type {
  UsageDashboardClearReplicaCacheRequest,
  UsageDashboardClearReplicaCacheResponse,
  UsageDashboardEvictReplicaHostRequest,
  UsageDashboardReadReplicasRequest,
  UsageDashboardReadReplicasResponse,
  UsageDashboardReplica,
  UsageDashboardReplicaErrorReason,
  UsageDashboardReplicaHostBinding,
  UsageDashboardReplicaResult,
  UsageDashboardSetAllScopeAdmittedRequest,
  UsageDashboardSetAllScopeAdmittedResponse,
  UsageDashboardWriteReplicaRequest,
  UsageDashboardWriteReplicaResponse
} from '../../../../../shared/usage-dashboard/replica-types'
import type { UsageDashboardControllerDeps } from './types'

export const USAGE_DASHBOARD_SYNC_V2_DISABLED_KEY = 'orca.usageDashboard.syncV2.disabled'
export const USAGE_DASHBOARD_ALL_ADMITTED_KEY = 'orca.usageDashboard.allScopeAdmitted.v1'

export function isSyncV2KillSwitchEnabled(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      Boolean(window.localStorage) &&
      window.localStorage.getItem(USAGE_DASHBOARD_SYNC_V2_DISABLED_KEY) === '1'
    )
  } catch {
    return false
  }
}

export function readPersistedAllScopeAdmitted(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      Boolean(window.localStorage) &&
      window.localStorage.getItem(USAGE_DASHBOARD_ALL_ADMITTED_KEY) === '1'
    )
  } catch {
    return false
  }
}

export function writePersistedAllScopeAdmitted(admitted: boolean): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return
    }
    if (admitted) {
      window.localStorage.setItem(USAGE_DASHBOARD_ALL_ADMITTED_KEY, '1')
    } else {
      window.localStorage.removeItem(USAGE_DASHBOARD_ALL_ADMITTED_KEY)
    }
  } catch {
    // Ignore storage quota or sandbox restrictions.
  }
}

async function safeReplicaCall<T>(
  invoke: (() => Promise<UsageDashboardReplicaResult<T>>) | undefined,
  fallbackReason: UsageDashboardReplicaErrorReason = 'worker-failed'
): Promise<UsageDashboardReplicaResult<T>> {
  if (!invoke) {
    return { ok: false, reason: 'sqlite-unavailable' }
  }
  try {
    const result = await invoke()
    if (!result || typeof result !== 'object' || typeof result.ok !== 'boolean') {
      return { ok: false, reason: fallbackReason }
    }
    return result
  } catch {
    // Closes Wave 2B F3: normalize IPC rejections and { ok: false, reason } uniformly.
    return { ok: false, reason: fallbackReason }
  }
}

function getDesktopApi() {
  return typeof window !== 'undefined' ? window.api?.usageDashboard : undefined
}

/**
 * Serializes desktop replica IPC per (profileId, hostIdentity) and fences stale writes/reads
 * so out-of-order IPCs never rotate a newer binding or recreate an evicted host (Wave 2B F1–F3).
 */
export class UsageDashboardReplicaBridge {
  private readonly hostQueues = new Map<string, Promise<unknown>>()

  constructor(private readonly deps: UsageDashboardControllerDeps) {}

  private queueKey(profileId: string, hostIdentity: string): string {
    return `${profileId}::${hostIdentity}`
  }

  private enqueueHost<T>(
    profileId: string,
    hostIdentity: string,
    isCurrent: () => boolean,
    work: () => Promise<UsageDashboardReplicaResult<T>>
  ): Promise<UsageDashboardReplicaResult<T>> {
    const key = this.queueKey(profileId, hostIdentity)
    const prev = this.hostQueues.get(key) ?? Promise.resolve()
    const run = prev
      .catch(() => undefined)
      .then(async (): Promise<UsageDashboardReplicaResult<T>> => {
        if (!isCurrent()) {
          return { ok: false, reason: 'binding-changed' }
        }
        return work()
      })
    this.hostQueues.set(
      key,
      run.finally(() => {
        if (this.hostQueues.get(key) === run) {
          this.hostQueues.delete(key)
        }
      })
    )
    return run
  }

  readReplicas(
    request: UsageDashboardReadReplicasRequest,
    isCurrent: () => boolean
  ): Promise<UsageDashboardReadReplicasResponse> {
    const fn = this.deps.readReplicas ?? getDesktopApi()?.readReplicas
    return this.enqueueHost(
      request.binding.profileId,
      request.binding.hostIdentity,
      isCurrent,
      () => safeReplicaCall(fn ? () => fn(request) : undefined)
    )
  }

  writeReplica(
    request: UsageDashboardWriteReplicaRequest,
    isCurrent: () => boolean
  ): Promise<UsageDashboardWriteReplicaResponse> {
    const fn = this.deps.writeReplica ?? getDesktopApi()?.writeReplica
    return this.enqueueHost(
      request.binding.profileId,
      request.binding.hostIdentity,
      isCurrent,
      () => safeReplicaCall(fn ? () => fn(request) : undefined)
    )
  }

  writeReplicasBatch(
    binding: UsageDashboardReplicaHostBinding,
    replicas: readonly UsageDashboardReplica[],
    isCurrent: () => boolean,
    evictFirst = false
  ): Promise<void> {
    const writeFn = this.deps.writeReplica ?? getDesktopApi()?.writeReplica
    const evictFn = this.deps.evictReplicaHost ?? getDesktopApi()?.evictReplicaHost
    if (!writeFn) {
      return Promise.resolve()
    }
    return this.enqueueHost(binding.profileId, binding.hostIdentity, isCurrent, async () => {
      if (evictFirst && evictFn) {
        await safeReplicaCall(() =>
          evictFn({ profileId: binding.profileId, hostIdentity: binding.hostIdentity })
        )
      }
      for (const replica of replicas) {
        if (!isCurrent()) {
          return { ok: false, reason: 'binding-changed' }
        }
        const res = await safeReplicaCall(() => writeFn({ binding, replica }))
        if (!res.ok && (res.reason === 'binding-changed' || res.reason === 'disposed')) {
          return res
        }
      }
      return { ok: true, value: null }
    }).then(() => undefined)
  }

  evictReplicaHost(
    request: UsageDashboardEvictReplicaHostRequest
  ): Promise<UsageDashboardClearReplicaCacheResponse> {
    const fn = this.deps.evictReplicaHost ?? getDesktopApi()?.evictReplicaHost
    return this.enqueueHost(
      request.profileId,
      request.hostIdentity,
      () => true,
      () => safeReplicaCall(fn ? () => fn(request) : undefined)
    )
  }

  async clearReplicaCache(
    request: UsageDashboardClearReplicaCacheRequest
  ): Promise<UsageDashboardClearReplicaCacheResponse> {
    const fn = this.deps.clearReplicaCache ?? getDesktopApi()?.clearReplicaCache
    return safeReplicaCall(fn ? () => fn(request) : undefined)
  }

  async setAllScopeAdmitted(
    request: UsageDashboardSetAllScopeAdmittedRequest,
    isCurrent: () => boolean = () => true
  ): Promise<UsageDashboardSetAllScopeAdmittedResponse> {
    const fn = this.deps.setAllScopeAdmitted ?? getDesktopApi()?.setAllScopeAdmitted
    if (request.target === 'replica') {
      return this.enqueueHost(
        request.binding.profileId,
        request.binding.hostIdentity,
        isCurrent,
        () => safeReplicaCall(fn ? () => fn(request) : undefined)
      )
    }
    return safeReplicaCall(fn ? () => fn(request) : undefined)
  }
}
