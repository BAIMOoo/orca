import { AllScopeAdmissionTracker, type AllScopeAdmissionRuntime } from './all-scope-admission'
import {
  dispatchEnsureSelection,
  dispatchRetryHost,
  dispatchVerifySelection,
  enforceSelectionMemoryBudget,
  executeClearLocalCache,
  executePrefetchIdleReplicas
} from './controller-actions'
import {
  clearCacheFlagsIfNeeded,
  clearPendingVerificationsOnDetach,
  clearViewFlagsForClearStart,
  createCacheViewFlags,
  finishViewFlagsForClear,
  reconcileHostCatalog
} from './controller-catalog'
import {
  ControllerVersionNotifier,
  isDocumentHidden,
  UsageDashboardControllerTimers
} from './controller-timers'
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
  private readonly runtime: ControllerSyncRuntime
  private readonly actionRuntime: AllScopeAdmissionRuntime
  private activeModalCount = 0
  private modalSessionGen = 0
  private usagePollingActive = true
  private verifySeq = 0
  private readonly viewFlags = createCacheViewFlags()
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
    this.actionRuntime = {
      hosts: this.hosts,
      timers: this.timers,
      replicaBridge: this.replicaBridge,
      now: this.now,
      runBatched: this.runBatched,
      bumpVersion: this.bumpVersion
    }
    this.admission = new AllScopeAdmissionTracker(
      this.actionRuntime,
      options?.initialAdmittedHostKeys
    )
    this.runtime = {
      deps: this.deps,
      replicaBridge: this.replicaBridge,
      now: this.now,
      isHostAllScopeAdmitted: this.isHostAllScopeAdmitted,
      hasActiveModal: () => this.activeModalCount > 0,
      getModalSessionGen: () => this.modalSessionGen,
      onHostMutated: (entry) => this.handleHostMutated(entry),
      scheduleHostTimer: (id, slot, ms, task) => this.timers.scheduleHost(id, slot, ms, task),
      clearHostTimer: (id, slot) => this.timers.clearHost(id, slot),
      nextVerifyId: () => `vrf-${Math.trunc(this.now())}-${(this.verifySeq += 1)}`
    }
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

  private handleHostMutated(entry: UsageDashboardHostEntry): void {
    enforceSelectionMemoryBudget(
      this.hosts,
      entry.hostId,
      this.lastContext,
      this.lastSelection,
      this.memoryBudgetBytes
    )
    this.bumpVersion()
  }

  private readonly bumpVersion = (): void =>
    this.notifier.bump(() => {
      this.memoKey = ''
    })
  private readonly runBatched = (fn: () => void): void => this.notifier.runBatched(fn)
  private readonly isPollingActive = (): boolean =>
    this.activeModalCount > 0 && this.usagePollingActive
  private readonly onBackgroundTick = (): void => {
    if (this.lastContext && this.lastSelection && !this.viewFlags.memoryCleared) {
      this.ensureSelection(this.lastContext, this.lastSelection, { trigger: 'background' })
    }
  }

  syncCatalog(context: HostCatalogContext, skipRestartRevalidate = false): void {
    this.lastContext = context
    let restarted: string[] = []
    this.runBatched(() => {
      const res = reconcileHostCatalog(
        this.hosts,
        context,
        this.now(),
        this.timers,
        this.replicaBridge
      )
      restarted = res.restartedHostIds
      if (res.mutated) {
        this.bumpVersion()
      }
    })
    void this.admission.resumePendingRevokesForProfile(context)
    if (
      !skipRestartRevalidate &&
      restarted.length > 0 &&
      this.isPollingActive() &&
      this.lastSelection &&
      !this.viewFlags.memoryCleared &&
      !isDocumentHidden()
    ) {
      dispatchEnsureSelection({
        ...this.syncParams(context, this.lastSelection),
        trigger: 'background',
        onlyHostIds: new Set(restarted),
        bypassFreshCheck: true
      })
    }
  }

  getViewSnapshot(
    context: HostCatalogContext,
    selection: UsageDashboardSelectionParams
  ): UsageDashboardViewSnapshot {
    const { viewFlags: vf, admission: adm } = this
    const input = {
      hosts: this.hosts,
      context,
      selection,
      allScopeAdmitted: adm.isAdmittedForContext(context, selection.envFilter),
      cacheMemoryCleared: vf.memoryCleared,
      cacheClearing: vf.clearing,
      cacheCleared: vf.cleared,
      cacheClearFailed: vf.clearFailed,
      externalScopeRevoked: adm.revoked,
      externalScopeRevoking: adm.revoking,
      externalScopeRevokeFailed: adm.revokeFailed,
      nowMs: this.now()
    }
    const key = buildSelectorVersionKey(input)
    return this.memoSnapshot && this.memoKey === key
      ? this.memoSnapshot
      : ((this.memoKey = key), (this.memoSnapshot = selectUsageDashboardView(input)))
  }

  attachModal(): void {
    this.activeModalCount += 1
    this.modalSessionGen += 1
    this.admission.resetAutoResume()
    if (this.lastContext) {
      void this.admission.resumePendingRevokesForProfile(this.lastContext)
    }
    this.timers.attachModalSession(this.isPollingActive, this.onBackgroundTick)
  }

  setUsagePollingActive(active: boolean): void {
    this.usagePollingActive = active
    if (active) {
      this.timers.scheduleForegroundPoll(this.isPollingActive, this.onBackgroundTick)
    } else {
      this.timers.pauseForegroundPoll()
    }
  }

  detachModal(): void {
    this.activeModalCount = Math.max(0, this.activeModalCount - 1)
    this.modalSessionGen += 1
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
    const allowV2 =
      !isV1OnlyClientDeps(this.deps) &&
      !(this.deps.isSyncV2Disabled ? this.deps.isSyncV2Disabled() : isSyncV2KillSwitchEnabled())
    return { context, selection, hosts: this.hosts, runtime: this.runtime, allowV2 }
  }

  ensureSelection(
    context: HostCatalogContext,
    selection: UsageDashboardSelectionParams,
    options?: { readonly trigger?: UsageDashboardSyncTrigger }
  ): void {
    this.syncCatalog(context, true)
    this.lastSelection = selection
    const trigger = options?.trigger ?? 'foreground'
    if (this.viewFlags.memoryCleared || (trigger === 'background' && isDocumentHidden())) {
      return
    }
    if (selection.scope === 'all') {
      void this.admission.admitForSelection(context, selection.envFilter)
    }
    dispatchEnsureSelection({ ...this.syncParams(context, selection), trigger })
  }

  verifySelection(context: HostCatalogContext, selection: UsageDashboardSelectionParams): void {
    this.syncCatalog(context, true)
    this.lastSelection = selection
    if (clearCacheFlagsIfNeeded(this.viewFlags, this.admission)) {
      this.bumpVersion()
    }
    if (selection.scope === 'all') {
      void this.admission.admitForSelection(context, selection.envFilter)
    }
    dispatchVerifySelection(this.syncParams(context, selection))
  }

  retryHost(
    hostId: string,
    context: HostCatalogContext,
    selection: UsageDashboardSelectionParams
  ): void {
    this.syncCatalog(context, true)
    dispatchRetryHost({
      ...this.syncParams(context, selection),
      hostId,
      bumpVersion: this.bumpVersion
    })
  }

  admitAllScopeForSelection = (
    context: HostCatalogContext,
    envFilter: UsageDashboardSelectionParams['envFilter'] = 'all'
  ): Promise<ReplicaActionOutcome> => this.admission.admitForSelection(context, envFilter)

  revokeAllScope(context: HostCatalogContext): Promise<ReplicaActionOutcome> {
    this.syncCatalog(context, true)
    return this.admission.revokeForProfile(context)
  }

  async clearLocalCache(context: HostCatalogContext): Promise<ReplicaActionOutcome> {
    const outcome = await executeClearLocalCache({
      ...this.actionRuntime,
      context,
      onMemoryCleared: () => {
        clearViewFlagsForClearStart(this.viewFlags)
        this.bumpVersion()
      }
    })
    finishViewFlagsForClear(this.viewFlags, outcome.ok)
    this.bumpVersion()
    return outcome
  }

  prefetchIdleReplicas(context: HostCatalogContext): Promise<void> {
    this.syncCatalog(context, true)
    return this.viewFlags.memoryCleared
      ? Promise.resolve()
      : executePrefetchIdleReplicas({ context, hosts: this.hosts, runtime: this.runtime })
  }

  dispose(): void {
    this.activeModalCount = 0
    this.modalSessionGen += 1
    this.timers.clearAll()
    this.limitsLease.releaseAll()
    this.hosts.clear()
    this.notifier.clear()
    this.memoSnapshot = null
    this.memoKey = ''
  }
}
