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
import { bindingKeyOf } from './host-binding'
import type { UsageDashboardControllerDeps } from './types'

export const USAGE_DASHBOARD_SYNC_V2_DISABLED_KEY = 'orca.usageDashboard.syncV2.disabled'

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
    return { ok: false, reason: fallbackReason }
  }
}

function getDesktopApi() {
  return typeof window !== 'undefined' ? window.api?.usageDashboard : undefined
}

function replicaScopeOf(replica: UsageDashboardReplica): 'orca' | 'all' {
  return replica.kind === 'v2' ? replica.block.scope : replica.scope
}

/**
 * Serializes desktop replica IPC per (profileId, hostIdentity), re-admits per-binding `all`
 * scope after eviction/recreation inside the same host queue, and fences stale operations.
 */
export class UsageDashboardReplicaBridge {
  private readonly hostQueues = new Map<string, Promise<unknown>>()
  private readonly confirmedReplicaAllBindings = new Map<string, string>()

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
    const queued = run.finally(() => {
      if (this.hostQueues.get(key) === queued) {
        this.hostQueues.delete(key)
      }
    })
    this.hostQueues.set(key, queued)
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
    options?: {
      readonly evictFirst?: boolean
      readonly isAllAdmitted?: () => boolean
    }
  ): Promise<UsageDashboardReplicaResult<null>> {
    const writeFn = this.deps.writeReplica ?? getDesktopApi()?.writeReplica
    const evictFn = this.deps.evictReplicaHost ?? getDesktopApi()?.evictReplicaHost
    const admitFn = this.deps.setAllScopeAdmitted ?? getDesktopApi()?.setAllScopeAdmitted
    if (!writeFn) {
      return Promise.resolve({ ok: false, reason: 'sqlite-unavailable' })
    }
    const qKey = this.queueKey(binding.profileId, binding.hostIdentity)
    const bKey = bindingKeyOf(binding) ?? qKey
    const evictFirst = options?.evictFirst ?? false
    const isAllAdmitted = options?.isAllAdmitted ?? (() => false)

    return this.enqueueHost(binding.profileId, binding.hostIdentity, isCurrent, async () => {
      if (evictFirst && evictFn) {
        this.confirmedReplicaAllBindings.delete(qKey)
        const evictRes = await safeReplicaCall(() =>
          evictFn({ profileId: binding.profileId, hostIdentity: binding.hostIdentity })
        )
        if (!evictRes.ok) {
          return evictRes
        }
      }

      const orcaReplicas = replicas.filter((item) => replicaScopeOf(item) === 'orca')
      const allReplicas = replicas.filter((item) => replicaScopeOf(item) === 'all')

      for (const replica of orcaReplicas) {
        if (!isCurrent()) {
          return { ok: false, reason: 'binding-changed' }
        }
        const res = await safeReplicaCall(() => writeFn({ binding, replica }))
        if (!res.ok) {
          return res
        }
      }

      if (allReplicas.length === 0) {
        return { ok: true, value: null }
      }
      if (!isCurrent() || !isAllAdmitted()) {
        return { ok: false, reason: 'scope-revoked' }
      }

      const ensureAdmitted = async (): Promise<UsageDashboardSetAllScopeAdmittedResponse> => {
        const res = await safeReplicaCall(
          admitFn ? () => admitFn({ target: 'replica', binding, admitted: true }) : undefined
        )
        if (res.ok && isCurrent() && isAllAdmitted()) {
          this.confirmedReplicaAllBindings.set(qKey, bKey)
        } else {
          this.confirmedReplicaAllBindings.delete(qKey)
        }
        return res
      }

      if (this.confirmedReplicaAllBindings.get(qKey) !== bKey) {
        const admitRes = await ensureAdmitted()
        if (!admitRes.ok) {
          return admitRes
        }
      }

      for (const replica of allReplicas) {
        if (!isCurrent()) {
          return { ok: false, reason: 'binding-changed' }
        }
        if (!isAllAdmitted()) {
          return { ok: false, reason: 'scope-revoked' }
        }
        let res = await safeReplicaCall(() => writeFn({ binding, replica }))
        if (!res.ok && res.reason === 'scope-revoked') {
          this.confirmedReplicaAllBindings.delete(qKey)
          if (!isCurrent() || !isAllAdmitted()) {
            return { ok: false, reason: 'scope-revoked' }
          }
          const retryAdmit = await ensureAdmitted()
          if (!retryAdmit.ok || !isCurrent() || !isAllAdmitted()) {
            return retryAdmit.ok ? { ok: false, reason: 'scope-revoked' } : retryAdmit
          }
          res = await safeReplicaCall(() => writeFn({ binding, replica }))
        }
        if (!res.ok) {
          if (res.reason === 'scope-revoked') {
            this.confirmedReplicaAllBindings.delete(qKey)
          }
          return res
        }
      }
      return { ok: true, value: null }
    })
  }

  evictReplicaHost(
    request: UsageDashboardEvictReplicaHostRequest
  ): Promise<UsageDashboardClearReplicaCacheResponse> {
    const fn = this.deps.evictReplicaHost ?? getDesktopApi()?.evictReplicaHost
    const qKey = this.queueKey(request.profileId, request.hostIdentity)
    return this.enqueueHost(
      request.profileId,
      request.hostIdentity,
      () => true,
      async () => {
        this.confirmedReplicaAllBindings.delete(qKey)
        return safeReplicaCall(fn ? () => fn(request) : undefined)
      }
    )
  }

  async clearReplicaCache(
    request: UsageDashboardClearReplicaCacheRequest
  ): Promise<UsageDashboardClearReplicaCacheResponse> {
    const fn = this.deps.clearReplicaCache ?? getDesktopApi()?.clearReplicaCache
    const prefix = `${request.profileId}::`
    for (const key of this.confirmedReplicaAllBindings.keys()) {
      if (key.startsWith(prefix)) {
        this.confirmedReplicaAllBindings.delete(key)
      }
    }
    return safeReplicaCall(fn ? () => fn(request) : undefined)
  }

  async setAllScopeAdmitted(
    request: UsageDashboardSetAllScopeAdmittedRequest,
    isCurrent: () => boolean = () => true
  ): Promise<UsageDashboardSetAllScopeAdmittedResponse> {
    const fn = this.deps.setAllScopeAdmitted ?? getDesktopApi()?.setAllScopeAdmitted
    if (request.target === 'replica') {
      const qKey = this.queueKey(request.binding.profileId, request.binding.hostIdentity)
      const bKey = bindingKeyOf(request.binding) ?? qKey
      return this.enqueueHost(
        request.binding.profileId,
        request.binding.hostIdentity,
        isCurrent,
        async () => {
          if (!request.admitted) {
            this.confirmedReplicaAllBindings.delete(qKey)
          }
          const res = await safeReplicaCall(fn ? () => fn(request) : undefined)
          if (res.ok && request.admitted && isCurrent()) {
            this.confirmedReplicaAllBindings.set(qKey, bKey)
          } else {
            this.confirmedReplicaAllBindings.delete(qKey)
          }
          return res
        }
      )
    }
    return this.enqueueHost('__local__', 'local-scope', isCurrent, () =>
      safeReplicaCall(fn ? () => fn(request) : undefined)
    )
  }
}
