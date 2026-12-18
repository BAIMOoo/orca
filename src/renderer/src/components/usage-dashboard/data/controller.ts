import {
  dispatchEnsureSelection,
  dispatchRetryHost,
  dispatchVerifySelection,
  executeAdmitAllScope,
  executeClearLocalCache,
  executePrefetchIdleReplicas,
  executeRevokeAllScope,
  resolveReachableTargets
} from './controller-actions'
import { reconcileHostCatalog } from './controller-catalog'
import { UsageDashboardControllerTimers } from './controller-timers'
import { UsageDashboardLimitsLease, type OwnerAccountsStreamAdapter } from './limits-lease'
import {
  computeTotalMemoryBytes,
  enforceMemoryBudget,
  MAX_MEMORY_CACHE_BYTES
} from './memory-budget'
import {
  isSyncV2KillSwitchEnabled,
  readPersistedAllScopeAdmitted,
  UsageDashboardReplicaBridge
} from './replica-bridge'
import type { ControllerSyncRuntime } from './replica-hydration'
import { buildSelectorVersionKey, selectUsageDashboardView } from './selector'
import {
  isV1OnlyClientDeps,
  type HostCatalogContext,
  type UsageDashboardControllerDeps,
  type UsageDashboardHostEntry,
  type UsageDashboardSelectionParams,
  type UsageDashboardViewSnapshot
} from './types'

export class UsageDashboardDataController {
  readonly limitsLease: UsageDashboardLimitsLease
  private readonly replicaBridge: UsageDashboardReplicaBridge
  private readonly timers = new UsageDashboardControllerTimers()
  private readonly hosts = new Map<string, UsageDashboardHostEntry>()
  private readonly listeners = new Set<() => void>()
  private readonly now: () => number
  private readonly memoryBudgetBytes: number
  private version = 0
  private activeModalCount = 0
  private verifySeq = 0
  private allScopeAdmitted: boolean
  private cacheCleared = false
  private externalScopeRevoked = false
  private lastContext: HostCatalogContext | null = null
  private lastSelection: UsageDashboardSelectionParams | null = null
  private memoKey = ''
  private memoSnapshot: UsageDashboardViewSnapshot | null = null
  private batchDepth = 0
  private pendingNotify = false

  constructor(
    private readonly deps: UsageDashboardControllerDeps,
    options?: {
      readonly limitsAdapter?: OwnerAccountsStreamAdapter
      readonly memoryBudgetBytes?: number
      readonly initialAllScopeAdmitted?: boolean
    }
  ) {
    this.now = deps.now ?? Date.now
    this.memoryBudgetBytes = options?.memoryBudgetBytes ?? MAX_MEMORY_CACHE_BYTES
    this.replicaBridge = new UsageDashboardReplicaBridge(deps)
    this.limitsLease = new UsageDashboardLimitsLease(options?.limitsAdapter)
    this.allScopeAdmitted = options?.initialAllScopeAdmitted ?? readPersistedAllScopeAdmitted()
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getVersion = (): number => this.version
  isAllScopeAdmitted = (): boolean => this.allScopeAdmitted
  getMemoryUsageBytes = (): number => computeTotalMemoryBytes(this.hosts)
  getHostEntry = (hostId: string): UsageDashboardHostEntry | undefined => this.hosts.get(hostId)

  private createRuntime(): ControllerSyncRuntime {
    return {
      deps: this.deps,
      replicaBridge: this.replicaBridge,
      now: this.now,
      isAllScopeAdmitted: () => this.allScopeAdmitted,
      hasActiveModal: () => this.activeModalCount > 0,
      onHostMutated: (entry) => this.handleHostMutated(entry),
      scheduleHostTimer: (id, ms, task) => this.timers.scheduleHost(id, ms, task),
      nextVerifyId: () => `vrf-${Math.trunc(this.now())}-${(this.verifySeq += 1)}`
    }
  }

  private handleHostMutated(entry: UsageDashboardHostEntry): void {
    const pinned = new Set<string>([entry.hostId])
    if (this.lastSelection && this.lastContext) {
      resolveReachableTargets(this.lastContext, this.lastSelection.envFilter).forEach((env) =>
        pinned.add(env.id)
      )
    }
    enforceMemoryBudget(this.hosts, pinned, this.memoryBudgetBytes)
    this.bumpVersion()
  }
  private bumpVersion = (): void => {
    this.version += 1
    this.memoKey = ''
    if (this.batchDepth > 0) {
      this.pendingNotify = true
      return
    }
    this.listeners.forEach((listener) => listener())
  }
  private runBatched = (fn: () => void): void => {
    this.batchDepth += 1
    try {
      fn()
    } finally {
      this.batchDepth -= 1
      if (this.batchDepth === 0 && this.pendingNotify) {
        this.pendingNotify = false
        this.listeners.forEach((listener) => listener())
      }
    }
  }
  syncCatalog(context: HostCatalogContext): void {
    this.lastContext = context
    this.runBatched(() => {
      if (
        reconcileHostCatalog(
          this.hosts,
          context,
          this.now(),
          this.timers.getHostTimerMap(),
          this.replicaBridge
        )
      ) {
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
      environments: context.environments,
      selection,
      isWebClient: context.isWebClient,
      allScopeAdmitted: this.allScopeAdmitted,
      cacheCleared: this.cacheCleared,
      externalScopeRevoked: this.externalScopeRevoked,
      nowMs: this.now()
    }
    const key = buildSelectorVersionKey(input)
    if (this.memoSnapshot && this.memoKey === key) {
      return this.memoSnapshot
    }
    const snapshot = selectUsageDashboardView(input)
    this.memoKey = key
    this.memoSnapshot = snapshot
    return snapshot
  }

  attachModal(): void {
    this.activeModalCount += 1
    this.timers.scheduleForegroundPoll(
      () => this.activeModalCount > 0,
      () => {
        if (this.lastContext && this.lastSelection && !this.cacheCleared) {
          this.ensureSelection(this.lastContext, this.lastSelection)
        }
      }
    )
  }

  detachModal(): void {
    this.activeModalCount = Math.max(0, this.activeModalCount - 1)
    if (this.activeModalCount === 0) {
      this.timers.clearAll()
      this.limitsLease.releaseAll()
    }
  }

  ensureSelection(context: HostCatalogContext, selection: UsageDashboardSelectionParams): void {
    this.syncCatalog(context)
    this.lastSelection = selection
    if (this.cacheCleared) {
      return
    }
    if (selection.scope === 'all' && !this.allScopeAdmitted) {
      void this.admitAllScope(context)
    }
    dispatchEnsureSelection({
      context,
      selection,
      hosts: this.hosts,
      runtime: this.createRuntime(),
      allowV2: this.isSyncV2Enabled()
    })
  }

  verifySelection(context: HostCatalogContext, selection: UsageDashboardSelectionParams): void {
    this.syncCatalog(context)
    this.lastSelection = selection
    if (this.cacheCleared || this.externalScopeRevoked) {
      this.cacheCleared = false
      this.externalScopeRevoked = false
      this.bumpVersion()
    }
    if (selection.scope === 'all' && !this.allScopeAdmitted) {
      void this.admitAllScope(context)
    }
    dispatchVerifySelection({
      context,
      selection,
      hosts: this.hosts,
      runtime: this.createRuntime(),
      allowV2: this.isSyncV2Enabled()
    })
  }

  retryHost(
    hostId: string,
    context: HostCatalogContext,
    selection: UsageDashboardSelectionParams
  ): void {
    this.syncCatalog(context)
    dispatchRetryHost({
      hostId,
      context,
      selection,
      hosts: this.hosts,
      runtime: this.createRuntime(),
      allowV2: this.isSyncV2Enabled(),
      bumpVersion: this.bumpVersion
    })
  }

  admitAllScope(context: HostCatalogContext): Promise<void> {
    this.allScopeAdmitted = true
    this.externalScopeRevoked = false
    this.bumpVersion()
    return executeAdmitAllScope({ context, hosts: this.hosts, replicaBridge: this.replicaBridge })
  }

  revokeAllScope(context: HostCatalogContext): Promise<void> {
    this.allScopeAdmitted = false
    this.externalScopeRevoked = true
    return executeRevokeAllScope({
      context,
      hosts: this.hosts,
      replicaBridge: this.replicaBridge,
      runBatched: this.runBatched,
      bumpVersion: this.bumpVersion
    })
  }

  clearLocalCache(context: HostCatalogContext): Promise<void> {
    return executeClearLocalCache({
      context,
      hosts: this.hosts,
      hostTimers: this.timers.getHostTimerMap(),
      replicaBridge: this.replicaBridge,
      runBatched: this.runBatched,
      onCleared: () => {
        this.cacheCleared = true
        this.bumpVersion()
      }
    })
  }

  prefetchIdleReplicas(context: HostCatalogContext): Promise<void> {
    this.syncCatalog(context)
    return executePrefetchIdleReplicas({
      context,
      hosts: this.hosts,
      runtime: this.createRuntime()
    })
  }

  private isSyncV2Enabled(): boolean {
    return (
      !isV1OnlyClientDeps(this.deps) &&
      !(this.deps.isSyncV2Disabled ? this.deps.isSyncV2Disabled() : isSyncV2KillSwitchEnabled())
    )
  }

  dispose(): void {
    this.activeModalCount = 0
    this.timers.clearAll()
    this.limitsLease.releaseAll()
    this.hosts.clear()
    this.listeners.clear()
    this.memoSnapshot = null
    this.memoKey = ''
  }
}
