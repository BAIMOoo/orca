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

    if (jobPending && verifyId) {
      if (runtime.hasActiveModal() && ownsActiveVerify()) {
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
      } else if (ownsActiveVerify()) {
        entry.activeVerifyId = null
        entry.freshness = entry.v2 ? 'stale' : 'idle'
      }
    } else if (verifyFailed) {
      clearOwnedVerify()
      entry.lastError = {
        message: jobState === 'cancelled' ? 'Verification cancelled' : 'Verification failed',
        atMs: nowMs
      }
      entry.freshness = 'error'
    } else if (verifyPartial) {
      clearOwnedVerify()
      entry.lastError = { message: 'Verification completed with partial results', atMs: nowMs }
      entry.freshness = 'partial'
    } else {
      clearOwnedVerify()
      entry.lastError = null
      if (entry.activeVerifyId === null) {
        const isComplete = hostHasV2FullCoverage(entry, selection.scope, 'all')
        entry.freshness =
          result.state === 'building'
            ? 'building'
            : result.state === 'partial' || !isComplete
              ? 'partial'
              : 'fresh'
      }
      const attempt = params.buildingAttempt ?? 0
      const scheduleBackgroundRead = (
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
      if (
        result.state === 'building' &&
        runtime.hasActiveModal() &&
        attempt < MAX_BUILDING_RETRIES
      ) {
        scheduleBackgroundRead('building', Math.min(250 * 2 ** attempt, 2_000), {
          buildingAttempt: attempt + 1
        })
      } else if (result.droppedIncompatibleOldBlocks && runtime.hasActiveModal()) {
        scheduleBackgroundRead('backfill', 50, { forceAllProviders: true })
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
      const replicas: UsageDashboardReplica[] = [...installedV2.blocks.values()]
        .filter((block) => block.scope === 'orca' || runtime.isHostAllScopeAdmitted(entry))
        .map((block) => {
          const m = installedV2.manifest.get(blockKey(block.scope, block.provider))
          return {
            kind: 'v2',
            block,
            publication: installedV2.publication,
            status: m?.status ?? 'ready',
            observedAtMs: m?.observedAtMs ?? installedV2.observedAtMs,
            verifiedAtMs: installedV2.verifiedAtMs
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
