import type { UsageDashboardEnvironmentDescriptor } from '../usage-dashboard-environments'
import {
  evaluateLegacyHostOutcome,
  requestedLegacyProviders
} from '../usage-dashboard-legacy-fetch'
import type { LegacyUsageSnapshots } from '../usage-dashboard-legacy-adapter'
import { estimateHostEntryBytes } from './memory-budget'
import type { ControllerSyncRuntime } from './replica-hydration'
import { buildPersistableSliceReplicas } from './replica-sanitization'
import {
  scopeRangeKey,
  sliceKey,
  type UsageDashboardHostEntry,
  type UsageDashboardSelectionParams
} from './types'

function mergeLegacySnapshots(
  existing: LegacyUsageSnapshots | undefined,
  incoming: LegacyUsageSnapshots
): LegacyUsageSnapshots {
  const errors = { ...existing?.errors, ...incoming.errors }
  const refreshErrors = { ...existing?.refreshErrors, ...incoming.refreshErrors }
  for (const pid of ['claude', 'codex', 'opencode', 'muse'] as const) {
    if (incoming[pid]) {
      delete errors[pid]
    }
    if (incoming[pid] && !incoming.refreshErrors?.[pid]) {
      delete refreshErrors[pid]
    }
  }
  return {
    ...existing,
    ...incoming,
    ...(Object.keys(errors).length > 0 ? { errors } : { errors: undefined }),
    ...(Object.keys(refreshErrors).length > 0 ? { refreshErrors } : { refreshErrors: undefined })
  }
}

export async function executeLegacyFetch(
  runtime: ControllerSyncRuntime,
  env: UsageDashboardEnvironmentDescriptor,
  entry: UsageDashboardHostEntry,
  selection: UsageDashboardSelectionParams,
  force: boolean,
  taskKey: string,
  capturedBinding: UsageDashboardHostEntry['binding'],
  isFenced: () => boolean
): Promise<void> {
  const evictFirst = entry.protocol !== null && entry.protocol !== 'legacy'
  if (evictFirst) {
    entry.v2 = null
    entry.v1Responses.clear()
    entry.slices.clear()
  }
  entry.protocol = 'legacy'
  entry.staticNoticeKind = null
  const request = {
    range: selection.range,
    scope: selection.scope,
    provider: selection.providerFilter,
    forceRefresh: force,
    nowMs: runtime.now()
  }
  const needed = requestedLegacyProviders(request)
  if (selection.range === '24h' || needed.length === 0) {
    entry.lastError = null
    entry.freshness = 'fresh'
    entry.dataVersion += 1
    runtime.onHostMutated(entry)
    return
  }

  entry.inFlightKeys.add(taskKey)
  entry.freshness = force ? 'verifying' : entry.legacySnapshots.size > 0 ? 'validating' : 'loading'
  runtime.onHostMutated(entry)

  try {
    const snapshots =
      env.kind === 'local'
        ? await runtime.deps.queryLocalLegacy(request)
        : await runtime.deps.queryRemoteLegacy(env.id, request)
    if (isFenced()) {
      return
    }
    const verifiedAtMs = runtime.now()
    const key = scopeRangeKey(selection.scope, selection.range)
    const prev = entry.legacySnapshots.get(key)
    const mergedSnapshots = mergeLegacySnapshots(prev?.snapshots, snapshots)
    const requestedProviders = new Set(prev?.requestedProviders ?? [])
    for (const pid of needed) {
      requestedProviders.add(pid)
    }
    entry.legacySnapshots.set(key, {
      snapshots: mergedSnapshots,
      requestedProviders,
      asOfMs: request.nowMs,
      observedAtMs: verifiedAtMs,
      verifiedAtMs
    })
    entry.lastError = null
    entry.freshness = 'fresh'
    const outcome = evaluateLegacyHostOutcome(env, mergedSnapshots, request)
    if (outcome.response) {
      const persistable = buildPersistableSliceReplicas({
        kind: 'legacy',
        response: outcome.response,
        coveredProviders: needed.filter((pid) => Boolean(mergedSnapshots[pid])),
        observedAtMs: verifiedAtMs,
        verifiedAtMs
      })
      for (const slice of persistable) {
        entry.slices.set(sliceKey(slice.scope, slice.range, slice.provider), {
          ...slice,
          fromReplica: false,
          combinedCacheReadWrite: slice.provider === 'opencode' && outcome.combinedCacheReadWrite
        })
      }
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
    entry.estimatedBytes = estimateHostEntryBytes(entry)
    entry.lastAccessedAtMs = verifiedAtMs
    entry.dataVersion += 1
    runtime.onHostMutated(entry)
  } finally {
    entry.inFlightKeys.delete(taskKey)
  }
}
