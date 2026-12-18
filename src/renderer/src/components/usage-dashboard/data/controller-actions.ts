import type {
  UsageDashboardReplicaErrorReason,
  UsageDashboardReplicaHostBinding
} from '../../../../../shared/usage-dashboard/replica-types'
import {
  isUsageDashboardHostReachable,
  resolveEffectiveEnvFilter,
  type UsageDashboardEnvironmentDescriptor
} from '../usage-dashboard-environments'
import {
  enforceHostMutationBudget,
  getOrCreateHostEntry,
  stripAllScopeFromHostEntry
} from './controller-catalog'
import type { UsageDashboardControllerTimers } from './controller-timers'
import { resolveActiveReplicaProfileId } from './host-binding'
import {
  hostHasCoverageForSelection,
  isHostFreshForSelection,
  isHostInErrorBackoff
} from './host-coverage'
import { runHostProtocolFetch } from './host-fallback-runner'
import { clearHostCachedPayloads } from './memory-budget'
import type { UsageDashboardReplicaBridge } from './replica-bridge'
import { hydrateHostFromReplica, type ControllerSyncRuntime } from './replica-hydration'
import type {
  HostCatalogContext,
  ReplicaActionOutcome,
  UsageDashboardHostEntry,
  UsageDashboardSelectionParams,
  UsageDashboardSyncTrigger
} from './types'

export function resolveReachableTargets(
  context: HostCatalogContext,
  envFilter: UsageDashboardSelectionParams['envFilter']
): UsageDashboardEnvironmentDescriptor[] {
  const effectiveEnvs = context.isWebClient
    ? context.environments.filter((env) => env.kind !== 'local')
    : context.environments
  const effectiveEnvFilter = resolveEffectiveEnvFilter(envFilter, effectiveEnvs)
  return effectiveEnvs.filter(
    (env) =>
      (effectiveEnvFilter === 'all' || env.id === effectiveEnvFilter) &&
      isUsageDashboardHostReachable(env)
  )
}

export function enforceSelectionMemoryBudget(
  hosts: Map<string, UsageDashboardHostEntry>,
  mutatedHostId: string,
  context: HostCatalogContext | null,
  selection: UsageDashboardSelectionParams | null,
  budgetBytes: number
): void {
  const targetIds =
    selection && context
      ? resolveReachableTargets(context, selection.envFilter).map((e) => e.id)
      : []
  enforceHostMutationBudget(hosts, mutatedHostId, targetIds, budgetBytes, selection)
}

export function dispatchEnsureSelection(input: {
  readonly context: HostCatalogContext
  readonly selection: UsageDashboardSelectionParams
  readonly trigger: UsageDashboardSyncTrigger
  readonly hosts: Map<string, UsageDashboardHostEntry>
  readonly runtime: ControllerSyncRuntime
  readonly allowV2: boolean
  readonly onlyHostIds?: ReadonlySet<string>
  readonly bypassFreshCheck?: boolean
}): void {
  const { context, selection, trigger, hosts, runtime, allowV2, onlyHostIds, bypassFreshCheck } =
    input
  const targets = resolveReachableTargets(context, selection.envFilter)
  const nowMs = runtime.now()
  for (const env of targets) {
    if (onlyHostIds && !onlyHostIds.has(env.id)) {
      continue
    }
    const entry = getOrCreateHostEntry(hosts, env, nowMs)
    entry.lastAccessedAtMs = nowMs
    if (entry.binding && !entry.replicaHydrated && !entry.hydrating) {
      void hydrateHostFromReplica(runtime, entry)
    }
    if (
      !bypassFreshCheck &&
      (isHostFreshForSelection(entry, selection, nowMs) || isHostInErrorBackoff(entry, nowMs))
    ) {
      continue
    }
    const background =
      trigger === 'background' ? true : hostHasCoverageForSelection(entry, selection)
    void runHostProtocolFetch(runtime, env, entry, {
      selection,
      trigger,
      force: false,
      background,
      allowV2
    })
  }
}

export function dispatchVerifySelection(input: {
  readonly context: HostCatalogContext
  readonly selection: UsageDashboardSelectionParams
  readonly hosts: Map<string, UsageDashboardHostEntry>
  readonly runtime: ControllerSyncRuntime
  readonly allowV2: boolean
}): void {
  const { context, selection, hosts, runtime, allowV2 } = input
  const targets = resolveReachableTargets(context, selection.envFilter)
  const nowMs = runtime.now()
  for (const env of targets) {
    const entry = getOrCreateHostEntry(hosts, env, nowMs)
    entry.lastError = null
    void runHostProtocolFetch(runtime, env, entry, {
      selection,
      trigger: 'verify',
      force: true,
      background: false,
      allowV2
    })
  }
}

export function dispatchRetryHost(input: {
  readonly hostId: string
  readonly context: HostCatalogContext
  readonly selection: UsageDashboardSelectionParams
  readonly hosts: Map<string, UsageDashboardHostEntry>
  readonly runtime: ControllerSyncRuntime
  readonly allowV2: boolean
  readonly bumpVersion: () => void
}): void {
  const env = input.context.environments.find((item) => item.id === input.hostId)
  if (!env || !isUsageDashboardHostReachable(env)) {
    return
  }
  const entry = getOrCreateHostEntry(input.hosts, env, input.runtime.now())
  entry.lastError = null
  input.bumpVersion()
  void runHostProtocolFetch(input.runtime, env, entry, {
    selection: input.selection,
    trigger: 'verify',
    force: true,
    background: false,
    allowV2: input.allowV2
  })
}

export async function executeAdmitAllScopeForTargets(input: {
  readonly context: HostCatalogContext
  readonly targets: readonly UsageDashboardHostEntry[]
  readonly replicaBridge: UsageDashboardReplicaBridge
  readonly isHostAllAdmitted: (entry: UsageDashboardHostEntry) => boolean
}): Promise<ReplicaActionOutcome> {
  if (input.context.isWebClient) {
    return { ok: true }
  }
  const jobs: Promise<{ ok: boolean; reason?: UsageDashboardReplicaErrorReason }>[] = []
  const localEntry = input.targets.find((entry) => entry.kind === 'local')
  if (localEntry) {
    const localGen = localEntry.requestGen
    const localEpoch = localEntry.sessionEpoch
    jobs.push(
      input.replicaBridge.setAllScopeAdmitted(
        { target: 'local', admitted: true },
        () =>
          localEntry.requestGen === localGen &&
          localEntry.sessionEpoch === localEpoch &&
          input.isHostAllAdmitted(localEntry)
      )
    )
  }
  // Enqueue replica admission immediately in parallel with local admission, guarded by (bindingKey, sessionEpoch, requestGen, isHostAllAdmitted).
  for (const entry of input.targets) {
    if (!entry.binding) {
      continue
    }
    const binding = entry.binding
    const bindingKey = entry.bindingKey
    const sessionEpoch = entry.sessionEpoch
    const requestGen = entry.requestGen
    jobs.push(
      input.replicaBridge.setAllScopeAdmitted(
        { target: 'replica', binding, admitted: true },
        () =>
          entry.bindingKey === bindingKey &&
          entry.sessionEpoch === sessionEpoch &&
          entry.requestGen === requestGen &&
          input.isHostAllAdmitted(entry)
      )
    )
  }
  const results = await Promise.all(jobs)
  const failed = results.find((res) => !res.ok)
  return failed ? { ok: false, reason: failed.reason } : { ok: true }
}

export async function executeRevokeAllScope(input: {
  readonly context: HostCatalogContext
  readonly hosts: ReadonlyMap<string, UsageDashboardHostEntry>
  readonly timers?: UsageDashboardControllerTimers
  readonly extraBindings: ReadonlyMap<string, UsageDashboardReplicaHostBinding>
  readonly includeLocal: boolean
  readonly replicaBridge: UsageDashboardReplicaBridge
  readonly runBatched: (fn: () => void) => void
  readonly onMemoryRevoked: () => void
}): Promise<{
  readonly ok: boolean
  readonly reason?: UsageDashboardReplicaErrorReason
  readonly localFailed: boolean
  readonly failedBindings: Map<string, UsageDashboardReplicaHostBinding>
}> {
  const bindingsByKey = new Map<string, UsageDashboardReplicaHostBinding>(input.extraBindings)
  input.runBatched(() => {
    for (const entry of input.hosts.values()) {
      stripAllScopeFromHostEntry(entry, input.timers)
    }
    input.onMemoryRevoked()
  })

  if (input.context.isWebClient) {
    return { ok: true, localFailed: false, failedBindings: new Map() }
  }

  const localPromise = input.includeLocal
    ? input.replicaBridge.setAllScopeAdmitted({ target: 'local', admitted: false })
    : Promise.resolve({ ok: true as const, value: null })
  const replicaEntries = [...bindingsByKey.entries()]
  const replicaPromises = replicaEntries.map(([, binding]) =>
    input.replicaBridge.setAllScopeAdmitted({ target: 'replica', binding, admitted: false })
  )

  const [localRes, ...replicaResults] = await Promise.all([localPromise, ...replicaPromises])
  const failedBindings = new Map<string, UsageDashboardReplicaHostBinding>()
  let firstFailureReason: UsageDashboardReplicaErrorReason | undefined
  const localFailed = !localRes.ok
  if (!localRes.ok) {
    firstFailureReason = localRes.reason
  }
  replicaResults.forEach((res, index) => {
    if (!res.ok) {
      const [key, binding] = replicaEntries[index]
      failedBindings.set(key, binding)
      firstFailureReason ??= res.reason
    }
  })

  return {
    ok: !localFailed && failedBindings.size === 0,
    ...(firstFailureReason ? { reason: firstFailureReason } : {}),
    localFailed,
    failedBindings
  }
}

export async function executeClearLocalCache(input: {
  readonly context: HostCatalogContext
  readonly hosts: Map<string, UsageDashboardHostEntry>
  readonly timers: UsageDashboardControllerTimers
  readonly replicaBridge: UsageDashboardReplicaBridge
  readonly runBatched: (fn: () => void) => void
  readonly onMemoryCleared: () => void
}): Promise<ReplicaActionOutcome> {
  const profileId = resolveActiveReplicaProfileId(
    input.context.activeOrcaProfileId,
    input.context.orcaProfileAuthStatus
  )
  input.runBatched(() => {
    input.timers.clearAllHostTimers()
    for (const entry of input.hosts.values()) {
      entry.requestGen += 1
      entry.protocolGen += 1
      entry.activeVerifyId = null
      entry.inFlightTasks.clear()
      entry.lastError = null
      entry.staticNotice = null
      entry.liveDataInstalled = false
      entry.replicaHydrated = false
      entry.freshness = 'idle'
      clearHostCachedPayloads(entry)
    }
    input.hosts.clear()
    input.onMemoryCleared()
  })
  if (input.context.isWebClient) {
    return { ok: true }
  }
  const res = await input.replicaBridge.clearReplicaCache({ profileId })
  return res.ok ? { ok: true } : { ok: false, reason: res.reason }
}

export async function executePrefetchIdleReplicas(input: {
  readonly context: HostCatalogContext
  readonly hosts: ReadonlyMap<string, UsageDashboardHostEntry>
  readonly runtime: ControllerSyncRuntime
}): Promise<void> {
  if (input.context.isWebClient) {
    return
  }
  const jobs = input.context.environments.flatMap((env) => {
    const entry = input.hosts.get(env.id)
    return entry?.binding && !entry.replicaHydrated && !entry.hydrating
      ? [hydrateHostFromReplica(input.runtime, entry)]
      : []
  })
  await Promise.all(jobs)
}
