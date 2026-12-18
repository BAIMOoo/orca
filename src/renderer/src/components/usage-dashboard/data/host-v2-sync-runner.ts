import type { UsageDashboardReplica } from '../../../../../shared/usage-dashboard/replica-types'
import type { UsageDashboardSyncRequest } from '../../../../../shared/usage-dashboard/sync-types'
import type { UsageDashboardEnvironmentDescriptor } from '../usage-dashboard-environments'
import { estimateHostEntryBytes } from './memory-budget'
import type { ControllerSyncRuntime } from './replica-hydration'
import { fetchAtomicV2Sync } from './sync-v2-fetcher'
import { blockKey, type UsageDashboardHostEntry, type UsageDashboardSelectionParams } from './types'

const MAX_BUILDING_RETRIES = 8

export async function runHostV2Sync(
  runtime: ControllerSyncRuntime,
  env: UsageDashboardEnvironmentDescriptor,
  entry: UsageDashboardHostEntry,
  params: {
    readonly action: 'read' | 'validate' | 'verify'
    readonly selection: UsageDashboardSelectionParams
    readonly background: boolean
    readonly verifyId?: string
    readonly buildingAttempt?: number
  }
): Promise<'applied' | 'unsupported' | 'fenced'> {
  const { action, selection, background } = params
  const scopes: UsageDashboardSyncRequest['scopes'] =
    runtime.isAllScopeAdmitted() || selection.scope === 'all' ? ['orca', 'all'] : ['orca']
  const providers: UsageDashboardSyncRequest['providers'] =
    action === 'verify' && selection.providerFilter !== 'all' ? [selection.providerFilter] : 'all'
  const verifyId = action === 'verify' ? (params.verifyId ?? runtime.nextVerifyId()) : undefined
  const capturedBinding = entry.binding
  const capturedBindingKey = entry.bindingKey
  const capturedGen = entry.requestGen
  const isFenced = (): boolean =>
    entry.bindingKey !== capturedBindingKey || entry.requestGen !== capturedGen

  const taskKey = action === 'verify' ? `verify:${verifyId}` : `sync:${scopes.join(',')}`
  if (entry.inFlightKeys.has(taskKey)) {
    return 'applied'
  }
  entry.inFlightKeys.add(taskKey)
  if (action === 'verify' && verifyId) {
    entry.activeVerifyId = verifyId
    entry.freshness = 'verifying'
  } else if (entry.v2) {
    entry.freshness = 'validating'
  } else {
    entry.freshness = 'loading'
  }
  runtime.onHostMutated(entry)

  try {
    const sendSync = (req: UsageDashboardSyncRequest) => {
      if (env.kind === 'local') {
        return runtime.deps.syncLocalDashboard
          ? runtime.deps.syncLocalDashboard(req)
          : Promise.resolve(null)
      }
      if (!runtime.deps.syncRemoteDashboard) {
        return Promise.resolve(null)
      }
      return runtime.deps.syncRemoteDashboard(env.id, req, {
        background,
        wake: !background,
        expectedPairingRevision: entry.pairingRevision,
        expectedRuntimeId: entry.runtimeId
      })
    }

    const result = await fetchAtomicV2Sync({
      sendSync,
      baseRequest: {
        scopes,
        providers,
        priority: { scope: selection.scope, range: selection.range },
        action,
        ...(action === 'verify' ? { targetCutMs: Math.trunc(runtime.now()), verifyId } : {})
      },
      existingV2: entry.v2,
      isFenced,
      now: runtime.now
    })

    if (result === null) {
      return 'unsupported'
    }
    if (result.status === 'fenced' || isFenced()) {
      return 'fenced'
    }

    const evictFirst = entry.protocol !== null && entry.protocol !== 'v2'
    if (evictFirst) {
      entry.v1Responses.clear()
      entry.slices.clear()
      entry.legacySnapshots.clear()
    }
    entry.protocol = 'v2'
    entry.staticNoticeKind = null
    entry.lastError = null
    entry.v2 = {
      publication: result.publication,
      manifest: result.manifest,
      blocks: result.blocks,
      verifiedAtMs: result.verifiedAtMs,
      observedAtMs: result.observedAtMs,
      fromReplica: false
    }

    const jobPending =
      result.job !== undefined && (result.job.state === 'queued' || result.job.state === 'running')
    if (jobPending && verifyId) {
      entry.freshness = 'verifying'
      const delay = Math.max(100, Math.min(result.job?.retryAfterMs ?? 250, 3_000))
      runtime.scheduleHostTimer(entry.hostId, delay, () => {
        if (!isFenced() && runtime.hasActiveModal()) {
          void runHostV2Sync(runtime, env, entry, { ...params, verifyId })
        }
      })
    } else {
      if (verifyId && entry.activeVerifyId === verifyId) {
        entry.activeVerifyId = null
      }
      entry.freshness =
        result.state === 'building' ? 'building' : result.state === 'partial' ? 'partial' : 'fresh'
      const attempt = params.buildingAttempt ?? 0
      if (
        result.state === 'building' &&
        runtime.hasActiveModal() &&
        attempt < MAX_BUILDING_RETRIES
      ) {
        const delay = Math.min(250 * 2 ** attempt, 2_000)
        runtime.scheduleHostTimer(entry.hostId, delay, () => {
          if (!isFenced() && runtime.hasActiveModal()) {
            void runHostV2Sync(runtime, env, entry, {
              action: 'read',
              selection,
              background: true,
              buildingAttempt: attempt + 1
            })
          }
        })
      }
    }

    entry.estimatedBytes = estimateHostEntryBytes(entry)
    entry.lastAccessedAtMs = runtime.now()
    entry.dataVersion += 1
    runtime.onHostMutated(entry)

    if (capturedBinding && result.replacedBlocks.length > 0) {
      const replicas: UsageDashboardReplica[] = result.replacedBlocks
        .filter((block) => block.scope === 'orca' || runtime.isAllScopeAdmitted())
        .map((block) => {
          const m = result.manifest.get(blockKey(block.scope, block.provider))
          return {
            kind: 'v2',
            block,
            publication: result.publication,
            status: m?.status ?? 'ready',
            observedAtMs: m?.observedAtMs ?? result.observedAtMs,
            verifiedAtMs: result.verifiedAtMs
          }
        })
      if (replicas.length > 0) {
        void runtime.replicaBridge.writeReplicasBatch(
          capturedBinding,
          replicas,
          () => !isFenced(),
          evictFirst
        )
      }
    }
    return 'applied'
  } finally {
    entry.inFlightKeys.delete(taskKey)
    if (verifyId && entry.activeVerifyId === verifyId && entry.freshness !== 'verifying') {
      entry.activeVerifyId = null
    }
    runtime.onHostMutated(entry)
  }
}
