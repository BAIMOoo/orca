import type {
  UsageDashboardSyncReply,
  UsageDashboardSyncRequest
} from '../../../../../shared/usage-dashboard/sync-types'
import type { UsageDashboardEnvironmentDescriptor } from '../usage-dashboard-environments'
import { errorMessageOf } from '../usage-dashboard-legacy-fetch'
import {
  buildInstalledV2Data,
  buildPersistableV2Replicas,
  resolveSettledV2Freshness,
  shouldRejectStaleV2Install
} from './block-boundaries'
import { hostHasV2FullCoverage } from './host-coverage'
import { estimateHostEntryBytes } from './memory-budget'
import type { ControllerSyncRuntime } from './replica-hydration'
import { fetchAtomicV2Sync } from './sync-v2-fetcher'
import type {
  UsageDashboardHostEntry,
  UsageDashboardSelectionParams,
  UsageDashboardSyncTrigger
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
  const capturedModalSessionGen = runtime.getModalSessionGen()
  const myFetchSeq = (entry.fetchSeq += 1)
  const isFenced = (): boolean =>
    entry.bindingKey !== capturedBindingKey ||
    entry.sessionEpoch !== capturedSessionEpoch ||
    entry.requestGen !== capturedGen ||
    (action === 'verify' && runtime.getModalSessionGen() !== capturedModalSessionGen)
  const ownsActiveVerify = (): boolean =>
    verifyId !== undefined && entry.activeVerifyId === verifyId
  const clearOwnedVerify = (): void => {
    if (ownsActiveVerify()) {
      entry.activeVerifyId = null
      runtime.clearHostTimer(entry.hostId, 'verify')
    }
  }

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
  } else if (entry.activeVerifyId === null) {
    entry.freshness = entry.v2 ? 'validating' : 'loading'
  }
  runtime.onHostMutated(entry)

  try {
    const sendSync = (req: UsageDashboardSyncRequest) =>
      env.kind === 'local'
        ? (runtime.deps.syncLocalDashboard?.(req) ?? Promise.resolve(null))
        : (runtime.deps.syncRemoteDashboard?.(env.id, req, {
            background,
            wake,
            expectedPairingRevision: entry.pairingRevision,
            expectedRuntimeId: entry.runtimeId
          }) ?? Promise.resolve(null))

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

    const settleVerifyJob = (
      job: UsageDashboardSyncReply['job'],
      nowMs: number,
      settledState: UsageDashboardSyncReply['state'] | undefined,
      fromReplica: boolean
    ): void => {
      const jobState = job?.state
      if (jobState === 'queued' || jobState === 'running') {
        if (!verifyId || !ownsActiveVerify()) {
          return
        }
        if (runtime.hasActiveModal()) {
          entry.freshness = 'verifying'
          const delay = Math.max(100, Math.min(job?.retryAfterMs ?? 250, 3_000))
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
          entry.activeVerifyId = null
          entry.freshness = entry.v2 ? 'stale' : 'idle'
        }
      } else if (jobState === 'failed' || jobState === 'cancelled' || jobState === 'partial') {
        if (entry.activeVerifyId === null || ownsActiveVerify()) {
          clearOwnedVerify()
          entry.lastError = {
            message:
              jobState === 'partial'
                ? 'Verification completed with partial results'
                : jobState === 'cancelled'
                  ? 'Verification cancelled'
                  : 'Verification failed',
            atMs: nowMs
          }
          entry.freshness = jobState === 'partial' ? 'partial' : 'error'
        }
      } else {
        clearOwnedVerify()
        if (entry.activeVerifyId === null) {
          entry.lastError = null
          const isComplete = hostHasV2FullCoverage(entry, selection.scope, 'all')
          entry.freshness = resolveSettledV2Freshness(settledState, isComplete, fromReplica)
        }
      }
    }

    if (result === null) {
      clearOwnedVerify()
      return 'unsupported'
    }
    if (isFenced()) {
      return 'fenced'
    }
    const isStaleRevision =
      result.status === 'fenced'
        ? Boolean(result.staleRevision)
        : shouldRejectStaleV2Install(entry.v2, result, myFetchSeq, entry.lastAppliedV2FetchSeq)
    if (result.status === 'fenced' || isStaleRevision) {
      if (isStaleRevision && ownsActiveVerify()) {
        settleVerifyJob(result.job, runtime.now(), entry.v2?.state, entry.v2?.fromReplica ?? false)
        entry.dataVersion += 1
        runtime.onHostMutated(entry)
      }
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

    const prevPub = entry.v2?.publication ?? null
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

    settleVerifyJob(result.job, nowMs, result.state, false)
    if (!jobPending && !verifyFailed && !verifyPartial && runtime.hasActiveModal()) {
      const attempt = params.buildingAttempt ?? 0
      const scheduleBgRead = (
        slot: 'building' | 'backfill',
        delayMs: number,
        extra: { readonly buildingAttempt?: number; readonly forceAllProviders?: boolean }
      ): void => {
        runtime.scheduleHostTimer(entry.hostId, slot, delayMs, () => {
          if (!isFenced() && runtime.hasActiveModal()) {
            void runHostV2Sync(runtime, env, entry, {
              action: 'read',
              trigger: 'background',
              selection,
              background: true,
              ...extra
            })
          }
        })
      }
      if (result.state === 'building' && attempt < MAX_BUILDING_RETRIES) {
        scheduleBgRead('building', Math.min(250 * 2 ** attempt, 2_000), {
          buildingAttempt: attempt + 1
        })
      } else if (result.droppedIncompatibleOldBlocks) {
        scheduleBgRead('backfill', 50, { forceAllProviders: true })
      }
    }

    entry.estimatedBytes = estimateHostEntryBytes(entry)
    entry.lastAccessedAtMs = nowMs
    entry.dataVersion += 1
    runtime.onHostMutated(entry)

    const installedV2 = entry.v2
    const pubChanged =
      installedV2 !== null &&
      (prevPub?.epoch !== installedV2.publication.epoch ||
        prevPub?.revision !== installedV2.publication.revision)
    if (
      capturedBinding &&
      installedV2 &&
      installedV2.publication.epoch !== 'building' &&
      !verifyFailed &&
      (result.replacedBlocks.length > 0 || pubChanged || evictFirst)
    ) {
      const replicas = buildPersistableV2Replicas(
        installedV2,
        runtime.isHostAllScopeAdmitted(entry)
      )
      if (replicas.length > 0) {
        void runtime.replicaBridge.writeReplicasBatch(
          capturedBinding,
          replicas,
          () => !isFenced(),
          { evictFirst, isAllAdmitted: () => runtime.isHostAllScopeAdmitted(entry) }
        )
      }
    }
    return 'applied'
  } catch (error: unknown) {
    if (isFenced() || (entry.activeVerifyId !== null && !ownsActiveVerify())) {
      return 'fenced'
    }
    clearOwnedVerify()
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
