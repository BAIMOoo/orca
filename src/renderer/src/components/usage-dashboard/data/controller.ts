import { AllScopeAdmissionTracker } from './all-scope-admission'
import {
  dispatchEnsureSelection,
  dispatchRetryHost,
  dispatchVerifySelection,
  executeClearLocalCache,
  executePrefetchIdleReplicas,
  resolveReachableTargets
} from './controller-actions'
import {
  clearCacheFlagsIfNeeded,
  clearPendingVerificationsOnDetach,
  enforceHostMutationBudget,
  reconcileHostCatalog
} from './controller-catalog'
import { ControllerVersionNotifier, UsageDashboardControllerTimers } from './controller-timers'
import { UsageDashboardLimitsLease, type OwnerAccountsStreamAdapter } from './limits-lease'
import { computeTotalMemoryBytes, MAX_MEMORY_CACHE_BYTES } from './memory-budget'
import { isSyncV2KillSwitchEnabled, UsageDashboardReplicaBridge } from './replica-bridge'
import type { ControllerSyncRuntime } from './replica-hydration'
import { buildSelectorVersionKey, selectUsageDashboardView } from './selector'
import {
  isV1OnlyClientDeps,
  type HostCatalogContext,
  type ReplicaActionOutcome,
  type UsageDashboardControllerDeps,
  type UsageDashboardHostEntry,
  type UsageDashboardSelectionParams,
  type UsageDashboardSyncTrigger,
  type UsageDashboardViewSnapshot
} from './types'

export class UsageDashboardDataController {
  readonly limitsLease: UsageDashboardLimitsLease
  private readonly replicaBridge: UsageDashboardReplicaBridge
  private readonly admission: AllScopeAdmissionTracker
  private readonly timers = new UsageDashboardControllerTimers()
  private readonly notifier = new ControllerVersionNotifier()
  private readonly hosts = new Map<string, UsageDashboardHostEntry>()
  private readonly now: () => number
  private readonly memoryBudgetBytes: number
  private activeModalCount = 0
  private usagePollingActive = true
  private verifySeq = 0
  private readonly viewFlags = { memoryCleared: false, cleared: false, clearFailed: false }
  private lastContext: HostCatalogContext | null = null
  private lastSelection: UsageDashboardSelectionParams | null = null
  private memoKey = ''
  private memoSnapshot: UsageDashboardViewSnapshot | null = null

  constructor(
    private readonly deps: UsageDashboardControllerDeps,
    options?: {
      readonly limitsAdapter?: OwnerAccountsStreamAdapter
      readonly memoryBudgetBytes?: number
      readonly initialAdmittedHostKeys?: readonly string[]
    }
  ) {
    this.now = deps.now ?? Date.now
    this.memoryBudgetBytes = options?.memoryBudgetBytes ?? MAX_MEMORY_CACHE_BYTES
    this.replicaBridge = new UsageDashboardReplicaBridge(deps)
    this.limitsLease = new UsageDashboardLimitsLease(options?.limitsAdapter)
    this.admission = new AllScopeAdmissionTracker(options?.initialAdmittedHostKeys)
  }

  subscribe = (listener: () => void): (() => void) => this.notifier.subscribe(listener)
  getVersion = (): number => this.notifier.getVersion()
  isHostAllScopeAdmitted = (entry: UsageDashboardHostEntry): boolean =>
    this.admission.isHostAdmitted(entry)
  getMemoryUsageBytes = (): number => computeTotalMemoryBytes(this.hosts)
  getHostEntry = (hostId: string): UsageDashboardHostEntry | undefined => this.hosts.get(hostId)
  isAllScopeAdmittedForContext = (
    context: HostCatalogContext,
    envFilter: UsageDashboardSelectionParams['envFilter'] = 'all'
  ): boolean => this.admission.isAdmittedForContext(context, envFilter)

  private createRuntime(): ControllerSyncRuntime {
    return {
      deps: this.deps,
      replicaBridge: this.replicaBridge,
      now: this.now,
      isHostAllScopeAdmitted: this.isHostAllScopeAdmitted,
      hasActiveModal: () => this.activeModalCount > 0,
      onHostMutated: (entry) => this.handleHostMutated(entry),
      scheduleHostTimer: (id, slot, ms, task) => this.timers.scheduleHost(id, slot, ms, task),
      clearHostTimer: (id, slot) => this.timers.clearHost(id, slot),
      nextVerifyId: () => `vrf-${Math.trunc(this.now())}-${(this.verifySeq += 1)}`
    }
  }

  private handleHostMutated(entry: UsageDashboardHostEntry): void {
    const targetIds =
      this.lastSelection && this.lastContext
        ? resolveReachableTargets(this.lastContext, this.lastSelection.envFilter).map((e) => e.id)
        : []
    enforceHostMutationBudget(
      this.hosts,
      entry.hostId,
      targetIds,
      this.memoryBudgetBytes,
      this.lastSelection
    )
    this.bumpVersion()
  }

  private bumpVersion = (): void => {
    this.notifier.bump(() => {
      this.memoKey = ''
    })
  }

  private runBatched = (fn: () => void): void => {
    this.notifier.runBatched(fn)
  }

  private schedulePollIfActive(): void {
    if (this.activeModalCount <= 0 || !this.usagePollingActive) {
      return
    }
    this.timers.scheduleForegroundPoll(
      () => this.activeModalCount > 0 && this.usagePollingActive,
      () => {
        if (this.lastContext && this.lastSelection && !this.viewFlags.memoryCleared) {
          this.ensureSelection(this.lastContext, this.lastSelection, { trigger: 'background' })
        }
      }
    )
  }

  private isSyncV2Enabled(): boolean {
    return (
      !isV1OnlyClientDeps(this.deps) &&
      !(this.deps.isSyncV2Disabled ? this.deps.isSyncV2Disabled() : isSyncV2KillSwitchEnabled())
    )
  }

  syncCatalog(context: HostCatalogContext): void {
    this.lastContext = context
    this.runBatched(() => {
      if (reconcileHostCatalog(this.hosts, context, this.now(), this.timers, this.replicaBridge)) {
        this.bumpVersion()
      }
    })
  }

  getViewSnapshot(
    context: HostCatalogContext,
    selection: UsageDashboardSelectionParams
  ): UsageDashboardViewSnapshot {
    const input = {
      hosts: this.hosts,
      context,
      selection,
      allScopeAdmitted: this.admission.isAdmittedForContext(context, selection.envFilter),
      cacheMemoryCleared: this.viewFlags.memoryCleared,
      cacheCleared: this.viewFlags.cleared,
      cacheClearFailed: this.viewFlags.clearFailed,
      externalScopeRevoked: this.admission.revoked,
      externalScopeRevoking: this.admission.revoking,
      externalScopeRevokeFailed: this.admission.revokeFailed,
      nowMs: this.now()
    }
    const key = buildSelectorVersionKey(input)
    return this.memoSnapshot && this.memoKey === key
      ? this.memoSnapshot
      : ((this.memoKey = key), (this.memoSnapshot = selectUsageDashboardView(input)))
  }

  attachModal(): void {
    this.activeModalCount += 1
    this.schedulePollIfActive()
  }

  setUsagePollingActive(active: boolean): void {
    this.usagePollingActive = active
    if (active) {
      this.schedulePollIfActive()
    } else {
      this.timers.pauseForegroundPoll()
    }
  }

  detachModal(): void {
    this.activeModalCount = Math.max(0, this.activeModalCount - 1)
    if (this.activeModalCount > 0) {
      return
    }
    this.timers.clearAll()
    this.limitsLease.releaseAll()
    if (clearPendingVerificationsOnDetach(this.hosts)) {
      this.bumpVersion()
    }
  }

  private syncParams(context: HostCatalogContext, selection: UsageDashboardSelectionParams) {
    return {
      context,
      selection,
      hosts: this.hosts,
      runtime: this.createRuntime(),
      allowV2: this.isSyncV2Enabled()
    }
  }

  ensureSelection(
    context: HostCatalogContext,
    selection: UsageDashboardSelectionParams,
    options?: { readonly trigger?: UsageDashboardSyncTrigger }
  ): void {
    this.syncCatalog(context)
    this.lastSelection = selection
    if (this.viewFlags.memoryCleared) {
      return
    }
    if (selection.scope === 'all') {
      void this.admitAllScopeForSelection(context, selection.envFilter)
    }
    dispatchEnsureSelection({
      ...this.syncParams(context, selection),
      trigger: options?.trigger ?? 'foreground'
    })
  }

  verifySelection(context: HostCatalogContext, selection: UsageDashboardSelectionParams): void {
    this.syncCatalog(context)
    this.lastSelection = selection
    if (clearCacheFlagsIfNeeded(this.viewFlags, this.admission)) {
      this.bumpVersion()
    }
    if (selection.scope === 'all') {
      void this.admitAllScopeForSelection(context, selection.envFilter)
    }
    dispatchVerifySelection(this.syncParams(context, selection))
  }

  retryHost(
    hostId: string,
    context: HostCatalogContext,
    selection: UsageDashboardSelectionParams
  ): void {
    this.syncCatalog(context)
    dispatchRetryHost({
      ...this.syncParams(context, selection),
      hostId,
      bumpVersion: this.bumpVersion
    })
  }

  admitAllScopeForSelection(
    context: HostCatalogContext,
    envFilter: UsageDashboardSelectionParams['envFilter'] = 'all'
  ): Promise<ReplicaActionOutcome> {
    return this.admission.admitForSelection({
      context,
      envFilter,
      hosts: this.hosts,
      nowMs: this.now(),
      replicaBridge: this.replicaBridge,
      bumpVersion: this.bumpVersion
    })
  }

  revokeAllScope(context: HostCatalogContext): Promise<ReplicaActionOutcome> {
    this.syncCatalog(context)
    return this.admission.revokeForProfile({
      context,
      hosts: this.hosts,
      replicaBridge: this.replicaBridge,
      runBatched: this.runBatched,
      bumpVersion: this.bumpVersion
    })
  }

  async clearLocalCache(context: HostCatalogContext): Promise<ReplicaActionOutcome> {
    const outcome = await executeClearLocalCache({
      context,
      hosts: this.hosts,
      timers: this.timers,
      replicaBridge: this.replicaBridge,
      runBatched: this.runBatched,
      onMemoryCleared: () => {
        Object.assign(this.viewFlags, { memoryCleared: true, cleared: false, clearFailed: false })
        this.bumpVersion()
      }
    })
    Object.assign(this.viewFlags, { cleared: outcome.ok, clearFailed: !outcome.ok })
    this.bumpVersion()
    return outcome
  }

  prefetchIdleReplicas(context: HostCatalogContext): Promise<void> {
    this.syncCatalog(context)
    return this.viewFlags.memoryCleared
      ? Promise.resolve()
      : executePrefetchIdleReplicas({ context, hosts: this.hosts, runtime: this.createRuntime() })
  }

  dispose(): void {
    this.activeModalCount = 0
    this.timers.clearAll()
    this.limitsLease.releaseAll()
    this.hosts.clear()
    this.notifier.clear()
    this.memoSnapshot = null
    this.memoKey = ''
  }
}
