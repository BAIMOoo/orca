import type { UsageDashboardEnvironmentDescriptor } from '../usage-dashboard-environments'
import { formatLocalDayKey } from '../usage-dashboard-buckets'
import {
  evaluateLegacyHostOutcome,
  requestedLegacyProviders
} from '../usage-dashboard-legacy-fetch'
import type { LegacyUsageProviderId, LegacyUsageSnapshots } from '../usage-dashboard-legacy-adapter'
import { hasCalendarWindowRolledOver } from './block-boundaries'
import { estimateHostEntryBytes } from './memory-budget'
import type { ControllerSyncRuntime } from './replica-hydration'
import { buildPersistableSliceReplicas } from './replica-sanitization'
import {
  scopeRangeKey,
  sliceKey,
  type CachedLegacySnapshotGroup,
  type LegacyProviderMeta,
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

const LEGACY_PROVIDERS: readonly LegacyUsageProviderId[] = ['claude', 'codex', 'opencode', 'muse']

function buildMergedLegacyGroup(input: {
  readonly prev: CachedLegacySnapshotGroup | undefined
  readonly incoming: LegacyUsageSnapshots
  readonly needed: readonly LegacyUsageProviderId[]
  readonly range: UsageDashboardSelectionParams['range']
  readonly asOfMs: number
  readonly verifiedAtMs: number
  readonly fetchSeq: number
}): {
  readonly group: CachedLegacySnapshotGroup
  readonly droppedProviders: LegacyUsageProviderId[]
} {
  const { prev, incoming, needed, range, asOfMs, verifiedAtMs, fetchSeq } = input
  const neededSet = new Set<LegacyUsageProviderId>(needed)
  const incomingDayKey = formatLocalDayKey(new Date(asOfMs))
  const snapshots: LegacyUsageSnapshots = {}
  const errors: Partial<Record<LegacyUsageProviderId, string>> = {}
  const refreshErrors: Partial<Record<LegacyUsageProviderId, string>> = {}
  const requestedProviders = new Set<LegacyUsageProviderId>()
  const providerMeta: Partial<Record<LegacyUsageProviderId, LegacyProviderMeta>> = {}
  const droppedProviders: LegacyUsageProviderId[] = []

  const copyProvider = <K extends LegacyUsageProviderId>(
    source: LegacyUsageSnapshots | undefined,
    pid: K
  ): void => {
    const snap = source?.[pid]
    if (snap !== undefined) {
      snapshots[pid] = snap
    }
    if (source?.errors?.[pid]) {
      errors[pid] = source.errors[pid]
    }
    if (source?.refreshErrors?.[pid]) {
      refreshErrors[pid] = source.refreshErrors[pid]
    }
  }

  for (const pid of LEGACY_PROVIDERS) {
    if (neededSet.has(pid)) {
      copyProvider(incoming, pid)
      requestedProviders.add(pid)
      providerMeta[pid] = {
        asOfMs,
        dayKey: incomingDayKey,
        observedAtMs: verifiedAtMs,
        verifiedAtMs
      }
      continue
    }
    const prevMeta = prev?.providerMeta[pid]
    const prevAsOf = prevMeta?.asOfMs ?? prev?.asOfMs
    const prevDayKey =
      prevMeta?.dayKey ?? (prevAsOf !== undefined ? formatLocalDayKey(new Date(prevAsOf)) : null)
    const sameDay =
      prev !== undefined &&
      prevAsOf !== undefined &&
      prevDayKey === incomingDayKey &&
      !hasCalendarWindowRolledOver(prevAsOf, asOfMs, range)
    if (!sameDay) {
      droppedProviders.push(pid)
      continue
    }
    copyProvider(prev.snapshots, pid)
    if (prev.requestedProviders.has(pid)) {
      requestedProviders.add(pid)
    }
    providerMeta[pid] = prevMeta ?? {
      asOfMs: prevAsOf,
      dayKey: prevDayKey,
      observedAtMs: prev.observedAtMs,
      verifiedAtMs: prev.verifiedAtMs
    }
  }

  if (Object.keys(errors).length > 0) {
    snapshots.errors = errors
  }
  if (Object.keys(refreshErrors).length > 0) {
    snapshots.refreshErrors = refreshErrors
  }
  const metas = Object.values(providerMeta).filter((m): m is LegacyProviderMeta => m !== undefined)
  const oldestObserved = metas.reduce((acc, m) => Math.min(acc, m.observedAtMs), Infinity)
  const oldestVerified = metas.reduce((acc, m) => Math.min(acc, m.verifiedAtMs), Infinity)
  return {
    group: {
      snapshots,
      requestedProviders,
      providerMeta,
      asOfMs,
      observedAtMs: Number.isFinite(oldestObserved) ? oldestObserved : verifiedAtMs,
      verifiedAtMs: Number.isFinite(oldestVerified) ? oldestVerified : verifiedAtMs,
      fetchSeq,
      lastAccessedAtMs: verifiedAtMs
    },
    droppedProviders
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
    const { group: mergedGroup, droppedProviders } = buildMergedLegacyGroup({
      prev,
      incoming: snapshots,
      needed,
      range: selection.range,
      asOfMs: request.nowMs,
      verifiedAtMs,
      fetchSeq: myFetchSeq
    })
    entry.legacySnapshots.set(key, mergedGroup)
    entry.lastError = null
    entry.freshness = 'fresh'

    // Drop any hydrated legacy slices for queried or cross-day dropped providers.
    for (const pid of [...needed, ...droppedProviders]) {
      entry.slices.delete(sliceKey(selection.scope, selection.range, pid))
    }

    const outcome = evaluateLegacyHostOutcome(env, mergedGroup.snapshots, request)
    if (outcome.response) {
      const usableProviders = resolveUsableLegacyProviders(mergedGroup.snapshots, needed)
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
