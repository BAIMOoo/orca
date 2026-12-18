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
  scopeRangeKey,
  sliceKey,
  type UsageDashboardHostEntry,
  type UsageDashboardSelectionParams
} from './types'

export async function runHostProtocolFetch(
  runtime: ControllerSyncRuntime,
  env: UsageDashboardEnvironmentDescriptor,
  entry: UsageDashboardHostEntry,
  params: {
    readonly selection: UsageDashboardSelectionParams
    readonly force: boolean
    readonly background: boolean
    readonly allowV2: boolean
  }
): Promise<void> {
  const { selection, force, background, allowV2 } = params
  const capturedBinding = entry.binding
  const capturedBindingKey = entry.bindingKey
  const capturedGen = entry.requestGen
  const isFenced = (): boolean =>
    entry.bindingKey !== capturedBindingKey || entry.requestGen !== capturedGen
  const taskKey = `fetch:${selection.scope}:${selection.range}:${selection.providerFilter}:${force ? 'f' : 'n'}`
  if (entry.inFlightKeys.has(taskKey)) {
    return
  }

  try {
    if (env.kind === 'local') {
      if (allowV2 && runtime.deps.syncLocalDashboard) {
        const res = await runHostV2Sync(runtime, env, entry, {
          action: force ? 'verify' : entry.v2 ? 'validate' : 'read',
          selection,
          background
        })
        if (res !== 'unsupported') {
          return
        }
      }
    } else {
      const caps = await resolveRemoteCapabilities(runtime.deps, env.id, {
        background,
        wake: !background
      })
      if (isFenced()) {
        return
      }
      if (allowV2 && caps.supportsSyncV2) {
        const res = await runHostV2Sync(runtime, env, entry, {
          action: force ? 'verify' : entry.v2 ? 'validate' : 'read',
          selection,
          background
        })
        if (res !== 'unsupported') {
          return
        }
      }
      if (!caps.supportsDashboard && !caps.supportsLegacyAnalytics) {
        entry.staticNoticeKind = 'host-unsupported'
        entry.lastError = null
        entry.freshness = 'fresh'
        entry.dataVersion += 1
        runtime.onHostMutated(entry)
        return
      }
      if (!caps.supportsDashboard && caps.supportsLegacyAnalytics) {
        await executeLegacyFetch(
          runtime,
          env,
          entry,
          selection,
          force,
          taskKey,
          capturedBinding,
          isFenced
        )
        return
      }
    }

    entry.inFlightKeys.add(taskKey)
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
        : await runtime.deps.queryRemoteDashboard(env.id, request)
    if (isFenced()) {
      return
    }
    if (response === null && env.kind === 'local') {
      entry.inFlightKeys.delete(taskKey)
      if (selection.range === '24h') {
        entry.staticNoticeKind = 'local-backend-unavailable'
        entry.freshness = 'fresh'
        entry.dataVersion += 1
        runtime.onHostMutated(entry)
        return
      }
      await executeLegacyFetch(
        runtime,
        env,
        entry,
        selection,
        force,
        taskKey,
        capturedBinding,
        isFenced
      )
      return
    }
    if (response) {
      const evictFirst = entry.protocol !== null && entry.protocol !== 'v1'
      if (evictFirst) {
        entry.v2 = null
        entry.legacySnapshots.clear()
        entry.slices.clear()
      }
      const verifiedAtMs = runtime.now()
      entry.protocol = 'v1'
      entry.staticNoticeKind = null
      entry.lastError = null
      entry.freshness = 'fresh'
      entry.v1Responses.set(scopeRangeKey(selection.scope, selection.range), {
        response,
        providerCoverage: selection.providerFilter,
        asOfMs: response.generatedAtMs,
        observedAtMs: response.generatedAtMs,
        verifiedAtMs
      })
      const coveredProviders =
        selection.providerFilter === 'all' ? USAGE_DASHBOARD_PROVIDERS : [selection.providerFilter]
      const persistable = buildPersistableSliceReplicas({
        kind: 'v1',
        response,
        coveredProviders,
        observedAtMs: response.generatedAtMs,
        verifiedAtMs
      })
      for (const slice of persistable) {
        entry.slices.set(sliceKey(slice.scope, slice.range, slice.provider), {
          ...slice,
          fromReplica: false,
          combinedCacheReadWrite: false
        })
      }
      entry.estimatedBytes = estimateHostEntryBytes(entry)
      entry.lastAccessedAtMs = verifiedAtMs
      entry.dataVersion += 1
      runtime.onHostMutated(entry)

      if (
        capturedBinding &&
        persistable.length > 0 &&
        (selection.scope === 'orca' || runtime.isAllScopeAdmitted())
      ) {
        void runtime.replicaBridge.writeReplicasBatch(
          capturedBinding,
          persistable,
          () => !isFenced(),
          evictFirst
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
    entry.inFlightKeys.delete(taskKey)
    runtime.onHostMutated(entry)
  }
}
