import type { UsageDashboardEnvironmentDescriptor } from '../usage-dashboard-environments'
import {
  evaluateLegacyHostOutcome,
  requestedLegacyProviders
} from '../usage-dashboard-legacy-fetch'
import type { LegacyUsageProviderId, LegacyUsageSnapshots } from '../usage-dashboard-legacy-adapter'
import { estimateHostEntryBytes } from './memory-budget'
import type { ControllerSyncRuntime } from './replica-hydration'
import { buildPersistableSliceReplicas } from './replica-sanitization'
import {
  scopeRangeKey,
  sliceKey,
  type UsageDashboardHostEntry,
  type UsageDashboardSelectionParams
} from './types'

function hasLegacySnapshotActivity(
  snap: NonNullable<LegacyUsageSnapshots[LegacyUsageProviderId]>
): boolean {
  return (
    snap.summary.sessions > 0 ||
    snap.summary.inputTokens > 0 ||
    snap.summary.outputTokens > 0 ||
    snap.daily.length > 0 ||
    snap.modelBreakdown.length > 0
  )
}

/**
 * Mirrors evaluateLegacyHostOutcome's inclusion criteria so disabled, not-scanned, or failed
 * legacy providers never receive fabricated 0-token complete replica slices (B4).
 */
export function resolveUsableLegacyProviders(
  legacy: LegacyUsageSnapshots,
  needed: readonly LegacyUsageProviderId[]
): LegacyUsageProviderId[] {
  const usable: LegacyUsageProviderId[] = []
  for (const pid of needed) {
    if (legacy.errors?.[pid]) {
      continue
    }
    const snap = legacy[pid]
    if (!snap || !snap.scanState.enabled) {
      continue
    }
    const scanError =
      legacy.refreshErrors?.[pid] ??
      (snap.scanState.lastScanError?.trim() ? snap.scanState.lastScanError.trim() : null)
    if (scanError && !snap.scanState.lastScanCompletedAt) {
      continue
    }
    if (
      !scanError &&
      snap.scanState.lastScanCompletedAt === null &&
      !hasLegacySnapshotActivity(snap)
    ) {
      continue
    }
    usable.push(pid)
  }
  return usable
}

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
  params: {
    readonly selection: UsageDashboardSelectionParams
    readonly force: boolean
    readonly background: boolean
    readonly wake: boolean
    readonly taskKey: string
    readonly capturedBinding: UsageDashboardHostEntry['binding']
    readonly capturedProtocolGen: number
    readonly isFenced: () => boolean
  }
): Promise<void> {
  const {
    selection,
    force,
    background,
    wake,
    taskKey,
    capturedBinding,
    capturedProtocolGen,
    isFenced
  } = params
  const myFetchSeq = (entry.fetchSeq += 1)
  const request = {
    range: selection.range,
    scope: selection.scope,
    provider: selection.providerFilter,
    forceRefresh: force,
    nowMs: runtime.now()
  }
  const needed = requestedLegacyProviders(request)
  if (selection.range === '24h' || needed.length === 0) {
    if (entry.protocol !== null && entry.protocol !== 'legacy') {
      entry.protocolGen += 1
      entry.v2 = null
      entry.v1Responses.clear()
      entry.slices.clear()
    }
    entry.protocol = 'legacy'
    entry.liveDataInstalled = true
    entry.lastLiveFetchSeq = Math.max(entry.lastLiveFetchSeq, myFetchSeq)
    entry.staticNotice = null
    entry.lastError = null
    entry.freshness = 'fresh'
    entry.dataVersion += 1
    runtime.onHostMutated(entry)
    return
  }

  const taskToken = Symbol(taskKey)
  entry.inFlightTasks.set(taskKey, taskToken)
  entry.freshness = force ? 'verifying' : entry.legacySnapshots.size > 0 ? 'validating' : 'loading'
  runtime.onHostMutated(entry)

  try {
    const snapshots =
      env.kind === 'local'
        ? await runtime.deps.queryLocalLegacy(request)
        : await runtime.deps.queryRemoteLegacy(env.id, request, {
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
      entry.protocol !== 'legacy' &&
      entry.protocolGen !== capturedProtocolGen &&
      myFetchSeq < entry.lastLiveFetchSeq
    ) {
      return
    }
    const key = scopeRangeKey(selection.scope, selection.range)
    const prev = entry.legacySnapshots.get(key)
    if (prev && myFetchSeq < prev.fetchSeq) {
      return
    }

    const evictFirst = entry.protocol !== null && entry.protocol !== 'legacy'
    if (evictFirst) {
      entry.protocolGen += 1
      entry.v2 = null
      entry.v1Responses.clear()
      entry.slices.clear()
    }
    entry.protocol = 'legacy'
    entry.liveDataInstalled = true
    entry.lastLiveFetchSeq = Math.max(entry.lastLiveFetchSeq, myFetchSeq)
    entry.staticNotice = null

    const verifiedAtMs = runtime.now()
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
      verifiedAtMs,
      fetchSeq: myFetchSeq,
      lastAccessedAtMs: verifiedAtMs
    })
    entry.lastError = null
    entry.freshness = 'fresh'

    // Drop any hydrated legacy slices for queried providers to avoid double memory & stale 0s.
    for (const pid of needed) {
      entry.slices.delete(sliceKey(selection.scope, selection.range, pid))
    }

    const outcome = evaluateLegacyHostOutcome(env, mergedSnapshots, request)
    if (outcome.response) {
      const usableProviders = resolveUsableLegacyProviders(mergedSnapshots, needed)
      const persistable = buildPersistableSliceReplicas({
        kind: 'legacy',
        response: outcome.response,
        coveredProviders: usableProviders,
        observedAtMs: verifiedAtMs,
        verifiedAtMs
      })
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
    entry.estimatedBytes = estimateHostEntryBytes(entry)
    entry.lastAccessedAtMs = verifiedAtMs
    entry.dataVersion += 1
    runtime.onHostMutated(entry)
  } finally {
    if (entry.inFlightTasks.get(taskKey) === taskToken) {
      entry.inFlightTasks.delete(taskKey)
    }
  }
}
