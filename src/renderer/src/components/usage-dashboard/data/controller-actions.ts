import {
  isUsageDashboardHostReachable,
  resolveEffectiveEnvFilter,
  type UsageDashboardEnvironmentDescriptor
} from '../usage-dashboard-environments'
import { getOrCreateHostEntry, stripAllScopeFromHostEntry } from './controller-catalog'
import { resolveActiveReplicaProfileId } from './host-binding'
import {
  hostHasCoverageForSelection,
  isHostFreshForSelection,
  isHostInErrorBackoff
} from './host-coverage'
import { runHostProtocolFetch } from './host-fallback-runner'
import { clearHostCachedPayloads } from './memory-budget'
import { type UsageDashboardReplicaBridge, writePersistedAllScopeAdmitted } from './replica-bridge'
import { hydrateHostFromReplica, type ControllerSyncRuntime } from './replica-hydration'
import type {
  HostCatalogContext,
  UsageDashboardHostEntry,
  UsageDashboardSelectionParams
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

export function dispatchEnsureSelection(input: {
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
    entry.lastAccessedAtMs = nowMs
    if (entry.binding && !entry.replicaHydrated && !entry.hydrating) {
      void hydrateHostFromReplica(runtime, entry)
    }
    if (isHostFreshForSelection(entry, selection, nowMs) || isHostInErrorBackoff(entry, nowMs)) {
      continue
    }
    void runHostProtocolFetch(runtime, env, entry, {
      selection,
      force: false,
      background: hostHasCoverageForSelection(entry, selection),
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
    force: true,
    background: false,
    allowV2: input.allowV2
  })
}

export async function executeAdmitAllScope(input: {
  readonly context: HostCatalogContext
  readonly hosts: ReadonlyMap<string, UsageDashboardHostEntry>
  readonly replicaBridge: UsageDashboardReplicaBridge
}): Promise<void> {
  writePersistedAllScopeAdmitted(true)
  if (input.context.isWebClient) {
    return
  }
  await input.replicaBridge.setAllScopeAdmitted({ target: 'local', admitted: true })
  const jobs = [...input.hosts.values()].flatMap((entry) => {
    if (!entry.binding) {
      return []
    }
    const binding = entry.binding
    const key = entry.bindingKey
    return [
      input.replicaBridge.setAllScopeAdmitted(
        { target: 'replica', binding, admitted: true },
        () => entry.bindingKey === key
      )
    ]
  })
  await Promise.all(jobs)
}

export async function executeRevokeAllScope(input: {
  readonly context: HostCatalogContext
  readonly hosts: ReadonlyMap<string, UsageDashboardHostEntry>
  readonly replicaBridge: UsageDashboardReplicaBridge
  readonly runBatched: (fn: () => void) => void
  readonly bumpVersion: () => void
}): Promise<void> {
  writePersistedAllScopeAdmitted(false)
  const replicaJobs: Promise<unknown>[] = []
  input.runBatched(() => {
    for (const entry of input.hosts.values()) {
      stripAllScopeFromHostEntry(entry)
      if (!input.context.isWebClient && entry.binding) {
        replicaJobs.push(
          input.replicaBridge.setAllScopeAdmitted({
            target: 'replica',
            binding: entry.binding,
            admitted: false
          })
        )
      }
    }
    input.bumpVersion()
  })
  if (!input.context.isWebClient) {
    await input.replicaBridge.setAllScopeAdmitted({ target: 'local', admitted: false })
    await Promise.all(replicaJobs)
  }
}

export async function executeClearLocalCache(input: {
  readonly context: HostCatalogContext
  readonly hosts: Map<string, UsageDashboardHostEntry>
  readonly hostTimers: Map<string, ReturnType<typeof setTimeout>>
  readonly replicaBridge: UsageDashboardReplicaBridge
  readonly runBatched: (fn: () => void) => void
  readonly onCleared: () => void
}): Promise<void> {
  const profileId = resolveActiveReplicaProfileId(
    input.context.activeOrcaProfileId,
    input.context.orcaProfileAuthStatus
  )
  input.runBatched(() => {
    for (const timer of input.hostTimers.values()) {
      clearTimeout(timer)
    }
    input.hostTimers.clear()
    for (const entry of input.hosts.values()) {
      entry.requestGen += 1
      entry.activeVerifyId = null
      entry.inFlightKeys.clear()
      entry.lastError = null
      entry.staticNoticeKind = null
      entry.replicaHydrated = false
      entry.freshness = 'idle'
      clearHostCachedPayloads(entry)
    }
    input.hosts.clear()
    input.onCleared()
  })
  if (!input.context.isWebClient) {
    await input.replicaBridge.clearReplicaCache({ profileId })
  }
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
