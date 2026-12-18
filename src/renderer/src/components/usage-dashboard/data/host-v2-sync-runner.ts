import type { UsageDashboardReplica } from '../../../../../shared/usage-dashboard/replica-types'
import type { UsageDashboardSyncRequest } from '../../../../../shared/usage-dashboard/sync-types'
import type { UsageDashboardEnvironmentDescriptor } from '../usage-dashboard-environments'
import { errorMessageOf } from '../usage-dashboard-legacy-fetch'
import { buildInstalledV2Data, shouldRejectStaleV2Install } from './block-boundaries'
import { hostHasV2FullCoverage } from './host-coverage'
import { estimateHostEntryBytes } from './memory-budget'
import type { ControllerSyncRuntime } from './replica-hydration'
import { fetchAtomicV2Sync } from './sync-v2-fetcher'
import {
  blockKey,
  type UsageDashboardHostEntry,
  type UsageDashboardSelectionParams,
  type UsageDashboardSyncTrigger
} from './types'

const MAX_BUILDING_RETRIES = 8

export async function runHostV2Sync(
  runtime: ControllerSyncRuntime,
  env: UsageDashboardEnvironmentDescriptor,
  entry: UsageDashboardHostEntry,
  params: {
    readonly action: 'read' | 'validate' | 'verify'
    readonly trigger: UsageDashboardSyncTrigger
    readonly selection: UsageDashboardSelectionParams
    readonly background: boolean
    readonly verifyId?: string
    readonly buildingAttempt?: number
    readonly forceAllProviders?: boolean
  }
): Promise<'applied' | 'unsupported' | 'fenced'> {
  const { action, trigger, selection } = params
  const background =
    trigger === 'background' ? true : trigger === 'verify' ? false : params.background
  const wake = !background
  // Manual verify narrows strictly to the currently selected scope (B7); read/validate syncs admitted scopes for the host (B5).
  const scopes: UsageDashboardSyncRequest['scopes'] =
    action === 'verify'
      ? [selection.scope]
      : runtime.isHostAllScopeAdmitted(entry) || selection.scope === 'all'
        ? ['orca', 'all']
        : ['orca']
  const providers: UsageDashboardSyncRequest['providers'] =
    !params.forceAllProviders && action === 'verify' && selection.providerFilter !== 'all'
      ? [selection.providerFilter]
      : 'all'
  const verifyId = action === 'verify' ? (params.verifyId ?? runtime.nextVerifyId()) : undefined

  const capturedBinding = entry.binding
  const capturedBindingKey = entry.bindingKey
  const capturedSessionEpoch = entry.sessionEpoch
  const capturedGen = entry.requestGen
  const capturedProtocolGen = entry.protocolGen
  const myFetchSeq = (entry.fetchSeq += 1)
  const isFenced = (): boolean =>
    entry.bindingKey !== capturedBindingKey ||
    entry.sessionEpoch !== capturedSessionEpoch ||
    entry.requestGen !== capturedGen

  const taskKey =
    action === 'verify'
      ? `verify:${verifyId}`
      : `sync:${scopes.join(',')}:${providers === 'all' ? 'all' : providers.join(',')}`
  if (entry.inFlightTasks.has(taskKey)) {
    return 'applied'
  }
  const taskToken = Symbol(taskKey)
  entry.inFlightTasks.set(taskKey, taskToken)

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
        wake,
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
      getExistingV2: () => entry.v2,
      isFenced,
      now: runtime.now
    })

    if (result === null) {
      return 'unsupported'
    }
    if (result.status === 'fenced' || isFenced()) {
      return 'fenced'
    }
    if (
      entry.protocol !== null &&
      entry.protocol !== 'v2' &&
      entry.protocolGen !== capturedProtocolGen &&
      myFetchSeq < entry.lastLiveFetchSeq
    ) {
      return 'fenced'
    }
    if (shouldRejectStaleV2Install(entry.v2, result, myFetchSeq, entry.lastAppliedV2FetchSeq)) {
      return 'fenced'
    }

    const nowMs = runtime.now()
    const jobState = result.job?.state
    const verifyFailed = jobState === 'failed' || jobState === 'cancelled'
    const verifyPartial = jobState === 'partial'
    const jobPending = jobState === 'queued' || jobState === 'running'

    const evictFirst = entry.protocol !== null && entry.protocol !== 'v2'
    if (evictFirst) {
      entry.protocolGen += 1
      entry.v1Responses.clear()
      entry.slices.clear()
      entry.legacySnapshots.clear()
    }
    entry.protocol = 'v2'
    entry.liveDataInstalled = true
    entry.staticNotice = null
    entry.lastLiveFetchSeq = Math.max(entry.lastLiveFetchSeq, myFetchSeq)

    if (!(verifyFailed && entry.v2 && result.replacedBlocks.length === 0)) {
      entry.v2 = buildInstalledV2Data(
        entry.v2,
        result,
        myFetchSeq,
        entry.lastAppliedV2FetchSeq,
        nowMs
      )
      if (verifyPartial) {
        entry.v2.state = 'partial'
      }
      entry.v2InstallSeq += 1
      entry.lastAppliedV2FetchSeq = Math.max(entry.lastAppliedV2FetchSeq, myFetchSeq)
    }

    if (jobPending && verifyId) {
      if (runtime.hasActiveModal()) {
        entry.freshness = 'verifying'
        const delay = Math.max(100, Math.min(result.job?.retryAfterMs ?? 250, 3_000))
        runtime.scheduleHostTimer(entry.hostId, 'verify', delay, () => {
          if (!isFenced() && runtime.hasActiveModal() && entry.activeVerifyId === verifyId) {
            void runHostV2Sync(runtime, env, entry, {
              ...params,
              trigger: 'background',
              background: true,
              verifyId
            })
          }
        })
      } else {
        if (entry.activeVerifyId === verifyId) {
          entry.activeVerifyId = null
        }
        entry.freshness = entry.v2 ? 'stale' : 'idle'
      }
    } else if (verifyFailed) {
      if (verifyId && entry.activeVerifyId === verifyId) {
        entry.activeVerifyId = null
      }
      runtime.clearHostTimer(entry.hostId, 'verify')
      entry.lastError = {
        message: jobState === 'cancelled' ? 'Verification cancelled' : 'Verification failed',
        atMs: nowMs
      }
      entry.freshness = 'error'
    } else if (verifyPartial) {
      if (verifyId && entry.activeVerifyId === verifyId) {
        entry.activeVerifyId = null
      }
      runtime.clearHostTimer(entry.hostId, 'verify')
      entry.lastError = {
        message: 'Verification completed with partial results',
        atMs: nowMs
      }
      entry.freshness = 'partial'
    } else {
      if (verifyId && entry.activeVerifyId === verifyId) {
        entry.activeVerifyId = null
      }
      runtime.clearHostTimer(entry.hostId, 'verify')
      entry.lastError = null
      const isCompleteForScope = hostHasV2FullCoverage(entry, selection.scope, 'all')
      entry.freshness =
        result.state === 'building'
          ? 'building'
          : result.state === 'partial' || !isCompleteForScope
            ? 'partial'
            : 'fresh'

      const attempt = params.buildingAttempt ?? 0
      if (
        result.state === 'building' &&
        runtime.hasActiveModal() &&
        attempt < MAX_BUILDING_RETRIES
      ) {
        const delay = Math.min(250 * 2 ** attempt, 2_000)
        runtime.scheduleHostTimer(entry.hostId, 'building', delay, () => {
          if (!isFenced() && runtime.hasActiveModal()) {
            void runHostV2Sync(runtime, env, entry, {
              action: 'read',
              trigger: 'background',
              selection,
              background: true,
              buildingAttempt: attempt + 1
            })
          }
        })
      } else if (result.droppedIncompatibleOldBlocks && runtime.hasActiveModal()) {
        runtime.scheduleHostTimer(entry.hostId, 'backfill', 50, () => {
          if (!isFenced() && runtime.hasActiveModal()) {
            void runHostV2Sync(runtime, env, entry, {
              action: 'read',
              trigger: 'background',
              selection,
              background: true,
              forceAllProviders: true
            })
          }
        })
      }
    }

    entry.estimatedBytes = estimateHostEntryBytes(entry)
    entry.lastAccessedAtMs = nowMs
    entry.dataVersion += 1
    runtime.onHostMutated(entry)

    if (capturedBinding && result.replacedBlocks.length > 0 && !verifyFailed) {
      const replicas: UsageDashboardReplica[] = result.replacedBlocks
        .filter((block) => block.scope === 'orca' || runtime.isHostAllScopeAdmitted(entry))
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
          {
            evictFirst,
            isAllAdmitted: () => runtime.isHostAllScopeAdmitted(entry)
          }
        )
      }
    }
    return 'applied'
  } catch (error: unknown) {
    if (isFenced()) {
      return 'fenced'
    }
    if (verifyId && entry.activeVerifyId === verifyId) {
      entry.activeVerifyId = null
      runtime.clearHostTimer(entry.hostId, 'verify')
    }
    entry.lastError = { message: errorMessageOf(error), atMs: runtime.now() }
    entry.freshness = 'error'
    entry.dataVersion += 1
    runtime.onHostMutated(entry)
    return 'applied'
  } finally {
    if (entry.inFlightTasks.get(taskKey) === taskToken) {
      entry.inFlightTasks.delete(taskKey)
    }
    if (verifyId && entry.activeVerifyId === verifyId && entry.freshness !== 'verifying') {
      entry.activeVerifyId = null
    }
    runtime.onHostMutated(entry)
  }
}
