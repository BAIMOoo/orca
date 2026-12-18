import {
  readOwnerAccounts,
  subscribeOwnerAccounts,
  type OwnerAccountsState
} from '@/runtime/provider-accounts/observations/owner-accounts-stream'

export type OwnerAccountsStreamAdapter = {
  readonly subscribe: (environmentId: string, listener: () => void) => () => void
  readonly read: (environmentId: string) => OwnerAccountsState | null
}

const defaultAdapter: OwnerAccountsStreamAdapter = {
  subscribe: subscribeOwnerAccounts,
  read: readOwnerAccounts
}

export type LimitsLeaseSnapshot = Readonly<Record<string, OwnerAccountsState | null>>

/**
 * Holds remote `owner-accounts-stream` subscriptions for the lifetime of an open Usage Dashboard
 * modal session. Switching Usage <-> Limits never disconnects streams, host selection updates
 * diff incrementally by ID, and closing the modal releases every handle cleanly.
 */
export class UsageDashboardLimitsLease {
  private readonly adapter: OwnerAccountsStreamAdapter
  private readonly subscriptions = new Map<string, () => void>()
  private readonly listeners = new Set<() => void>()
  private active = false
  private snapshot: LimitsLeaseSnapshot = {}

  constructor(adapter: OwnerAccountsStreamAdapter = defaultAdapter) {
    this.adapter = adapter
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = (): LimitsLeaseSnapshot => this.snapshot

  isActive(): boolean {
    return this.active
  }

  activeEnvironmentIds(): readonly string[] {
    return [...this.subscriptions.keys()]
  }

  activate(remoteEnvironmentIds: readonly string[]): void {
    this.active = true
    this.syncRemoteIds(remoteEnvironmentIds)
  }

  syncIfActive(remoteEnvironmentIds: readonly string[]): void {
    if (!this.active) {
      return
    }
    this.syncRemoteIds(remoteEnvironmentIds)
  }

  private syncRemoteIds(remoteEnvironmentIds: readonly string[]): void {
    const desired = new Set(remoteEnvironmentIds)
    let snapshotChanged = false
    const nextSnapshot: Record<string, OwnerAccountsState | null> = { ...this.snapshot }

    for (const [envId, unsubscribe] of this.subscriptions) {
      if (!desired.has(envId)) {
        this.subscriptions.delete(envId)
        unsubscribe()
        if (envId in nextSnapshot) {
          delete nextSnapshot[envId]
          snapshotChanged = true
        }
      }
    }

    for (const envId of desired) {
      if (this.subscriptions.has(envId)) {
        continue
      }
      nextSnapshot[envId] = this.adapter.read(envId)
      snapshotChanged = true
      const unsubscribe = this.adapter.subscribe(envId, () => {
        if (!this.subscriptions.has(envId)) {
          return
        }
        const latest = this.adapter.read(envId)
        if (this.snapshot[envId] === latest) {
          return
        }
        this.snapshot = { ...this.snapshot, [envId]: latest }
        this.emit()
      })
      this.subscriptions.set(envId, unsubscribe)
    }

    if (snapshotChanged) {
      this.snapshot = nextSnapshot
      this.emit()
    }
  }

  releaseAll(): void {
    this.active = false
    if (this.subscriptions.size === 0 && Object.keys(this.snapshot).length === 0) {
      return
    }
    const handles = [...this.subscriptions.values()]
    this.subscriptions.clear()
    this.snapshot = {}
    for (const unsubscribe of handles) {
      unsubscribe()
    }
    this.emit()
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener()
    }
  }
}
