import { USAGE_DASHBOARD_PROVIDERS } from '../../../../../shared/usage-dashboard/constants'
import type { UsageDashboardEnvironmentDescriptor } from '../usage-dashboard-environments'
import { errorMessageOf } from '../usage-dashboard-legacy-fetch'
import { resolveRemoteCapabilities } from './controller-default-deps'
import { executeLegacyFetch } from './host-legacy-runner'
import { runHostV2Sync } from './host-v2-sync-runner'
import { estimateHostEntryBytes } from './memory-budget'
import type { ControllerSyncRuntime } from './replica-hydration'
import { buildPersistableSliceReplicas } from './replica-sanitization'
import {
  sliceKey,
  v1ResponseKey,
  type UsageDashboardHostEntry,
  type UsageDashboardSelectionParams,
  type UsageDashboardSyncTrigger
} from './types'

export async function runHostProtocolFetch(
  runtime: ControllerSyncRuntime,
  env: UsageDashboardEnvironmentDescriptor,
  entry: UsageDashboardHostEntry,
  params: {
    readonly selection: UsageDashboardSelectionParams
    readonly trigger: UsageDashboardSyncTrigger
    readonly force: boolean
    readonly background: boolean
    readonly allowV2: boolean
  }
): Promise<void> {
  const { selection, trigger, force, allowV2 } = params
  const background =
    trigger === 'background' ? true : trigger === 'verify' ? false : params.background
  const wake = !background
  const capturedBinding = entry.binding
  const capturedBindingKey = entry.bindingKey
  const capturedSessionEpoch = entry.sessionEpoch
  const capturedGen = entry.requestGen
  const capturedProtocolGen = entry.protocolGen
  const capturedModalSessionGen = runtime.getModalSessionGen()
  const isFenced = (): boolean =>
    entry.bindingKey !== capturedBindingKey ||
    entry.sessionEpoch !== capturedSessionEpoch ||
    entry.requestGen !== capturedGen ||
    (trigger === 'verify' && runtime.getModalSessionGen() !== capturedModalSessionGen)
  const taskKey = `fetch:${selection.scope}:${selection.range}:${selection.providerFilter}:${force ? 'f' : 'n'}`
  if (entry.inFlightTasks.has(taskKey)) {
    return
  }

  let taskToken: symbol | null = null
  const acquireTask = (): void => {
    if (!taskToken) {
      taskToken = Symbol(taskKey)
      entry.inFlightTasks.set(taskKey, taskToken)
    }
  }

  try {
    if (env.kind === 'local') {
      if (allowV2 && runtime.deps.syncLocalDashboard) {
        const res = await runHostV2Sync(runtime, env, entry, {
          action: force ? 'verify' : entry.v2 ? 'validate' : 'read',
          trigger,
          selection,
          background
        })
        if (res !== 'unsupported') {
          return
        }
      }
    } else {
      const caps = await resolveRemoteCapabilities(runtime.deps, env.id, { background, wake })
      if (isFenced()) {
        return
      }
      if (allowV2 && caps.supportsSyncV2) {
        const res = await runHostV2Sync(runtime, env, entry, {
          action: force ? 'verify' : entry.v2 ? 'validate' : 'read',
          trigger,
          selection,
          background
        })
        if (res !== 'unsupported') {
          return
        }
      }
      if (!caps.supportsDashboard && !caps.supportsLegacyAnalytics) {
        const nowMs = runtime.now()
        entry.liveDataInstalled = true
        entry.staticNotice = {
          kind: 'host-unsupported',
          rangeScope: 'all',
          atMs: nowMs,
          capabilityKey: `${entry.runtimeId ?? ''}:${entry.pairingRevision ?? ''}:${env.connectionState ?? ''}`
        }
        entry.lastError = null
        entry.freshness = 'fresh'
        entry.dataVersion += 1
        runtime.onHostMutated(entry)
        return
      }
      if (!caps.supportsDashboard && caps.supportsLegacyAnalytics) {
        await executeLegacyFetch(runtime, env, entry, {
          selection,
          force,
          background,
          wake,
          taskKey,
          capturedBinding,
          capturedProtocolGen,
          isFenced
        })
        return
      }
    }

    const myFetchSeq = (entry.fetchSeq += 1)
    acquireTask()
    entry.freshness = force ? 'verifying' : entry.v1Responses.size > 0 ? 'validating' : 'loading'
    runtime.onHostMutated(entry)

    const request = {
      range: selection.range,
      scope: selection.scope,
      provider: selection.providerFilter,
      forceRefresh: force,
      nowMs: runtime.now()
    }
    const response =
      env.kind === 'local'
        ? await runtime.deps.queryLocalDashboard(request)
        : await runtime.deps.queryRemoteDashboard(env.id, request, {
            background,
            wake,
            expectedPairingRevision: entry.pairingRevision,
            expectedRuntimeId: entry.runtimeId
          })
    if (isFenced()) {
      return
    }
    if (
      entry.protocol !== null &&
      entry.protocol !== 'v1' &&
      entry.protocolGen !== capturedProtocolGen &&
      myFetchSeq < entry.lastLiveFetchSeq
    ) {
      return
    }
    if (response === null && env.kind === 'local') {
      if (taskToken && entry.inFlightTasks.get(taskKey) === taskToken) {
        entry.inFlightTasks.delete(taskKey)
        taskToken = null
      }
      if (selection.range === '24h') {
        entry.liveDataInstalled = true
        entry.staticNotice = {
          kind: 'local-backend-unavailable',
          rangeScope: '24h',
          atMs: runtime.now(),
          capabilityKey: 'local:24h'
        }
        entry.freshness = 'fresh'
        entry.dataVersion += 1
        runtime.onHostMutated(entry)
        return
      }
      await executeLegacyFetch(runtime, env, entry, {
        selection,
        force,
        background,
        wake,
        taskKey,
        capturedBinding,
        capturedProtocolGen,
        isFenced
      })
      return
    }
    if (response) {
      const v1Key = v1ResponseKey(selection.scope, selection.range, selection.providerFilter)
      const prevV1 = entry.v1Responses.get(v1Key)
      if (prevV1 && myFetchSeq < prevV1.fetchSeq) {
        return
      }
      if (selection.providerFilter === 'all') {
        const hasNewerSingle = USAGE_DASHBOARD_PROVIDERS.some((provider) => {
          const single = entry.v1Responses.get(
            v1ResponseKey(selection.scope, selection.range, provider)
          )
          return single !== undefined && single.fetchSeq > myFetchSeq
        })
        if (hasNewerSingle) {
          return
        }
      } else {
        const existingAll = entry.v1Responses.get(
          v1ResponseKey(selection.scope, selection.range, 'all')
        )
        if (existingAll && existingAll.fetchSeq > myFetchSeq) {
          return
        }
      }
      const evictFirst = entry.protocol !== null && entry.protocol !== 'v1'
      if (evictFirst) {
        entry.protocolGen += 1
        entry.v2 = null
        entry.legacySnapshots.clear()
        entry.slices.clear()
      }
      const verifiedAtMs = runtime.now()
      entry.protocol = 'v1'
      entry.liveDataInstalled = true
      entry.lastLiveFetchSeq = Math.max(entry.lastLiveFetchSeq, myFetchSeq)
      entry.staticNotice = null
      entry.lastError = null
      entry.freshness = 'fresh'
      entry.v1Responses.set(v1Key, {
        response,
        scope: selection.scope,
        range: selection.range,
        providerCoverage: selection.providerFilter,
        asOfMs: response.generatedAtMs,
        observedAtMs: response.generatedAtMs,
        verifiedAtMs,
        fetchSeq: myFetchSeq,
        lastAccessedAtMs: verifiedAtMs
      })
      if (selection.providerFilter !== 'all') {
        const allKey = v1ResponseKey(selection.scope, selection.range, 'all')
        const existingAll = entry.v1Responses.get(allKey)
        if (existingAll && existingAll.fetchSeq < myFetchSeq) {
          entry.v1Responses.delete(allKey)
        }
      } else {
        for (const provider of USAGE_DASHBOARD_PROVIDERS) {
          const singleKey = v1ResponseKey(selection.scope, selection.range, provider)
          const existingSingle = entry.v1Responses.get(singleKey)
          if (existingSingle && existingSingle.fetchSeq < myFetchSeq) {
            entry.v1Responses.delete(singleKey)
          }
        }
      }
      const coveredProviders =
        selection.providerFilter === 'all' ? USAGE_DASHBOARD_PROVIDERS : [selection.providerFilter]
      // Drop overlapping hydrated slices so memory does not double-store v1 payloads (B8).
      for (const provider of coveredProviders) {
        entry.slices.delete(sliceKey(selection.scope, selection.range, provider))
      }
      const persistable = buildPersistableSliceReplicas({
        kind: 'v1',
        response,
        coveredProviders,
        observedAtMs: response.generatedAtMs,
        verifiedAtMs
      })
      entry.estimatedBytes = estimateHostEntryBytes(entry)
      entry.lastAccessedAtMs = verifiedAtMs
      entry.dataVersion += 1
      runtime.onHostMutated(entry)

      if (
        capturedBinding &&
        persistable.length > 0 &&
        (selection.scope === 'orca' || runtime.isHostAllScopeAdmitted(entry))
      ) {
        void runtime.replicaBridge.writeReplicasBatch(
          capturedBinding,
          persistable,
          () => !isFenced(),
          {
            evictFirst,
            isAllAdmitted: () => runtime.isHostAllScopeAdmitted(entry)
          }
        )
      }
    }
  } catch (error: unknown) {
    if (isFenced()) {
      return
    }
    entry.lastError = { message: errorMessageOf(error), atMs: runtime.now() }
    entry.freshness = 'error'
    entry.dataVersion += 1
    runtime.onHostMutated(entry)
  } finally {
    if (taskToken && entry.inFlightTasks.get(taskKey) === taskToken) {
      entry.inFlightTasks.delete(taskKey)
    }
    runtime.onHostMutated(entry)
  }
}
