import type { UsageDashboardReplicaHostBinding } from '../../../../../shared/usage-dashboard/replica-types'
import {
  readPersistedAdmittedHostKeys,
  readPersistedPendingRevokes,
  USAGE_DASHBOARD_ALL_ADMITTED_HOSTS_KEY,
  USAGE_DASHBOARD_PENDING_ALL_REVOKES_KEY,
  writePersistedAdmittedHostKeys,
  writePersistedPendingRevokes
} from './all-scope-admission-storage'
import {
  executeAdmitAllScopeForTargets,
  executeRevokeAllScope,
  resolveReachableTargets
} from './controller-actions'
import { getOrCreateHostEntry } from './controller-catalog'
import type { UsageDashboardControllerTimers } from './controller-timers'
import { resolveActiveReplicaProfileId, resolveHostReplicaBinding } from './host-binding'
import type { UsageDashboardReplicaBridge } from './replica-bridge'
import type {
  HostCatalogContext,
  ReplicaActionOutcome,
  UsageDashboardHostEntry,
  UsageDashboardSelectionParams
} from './types'

export {
  readPersistedAdmittedHostKeys,
  USAGE_DASHBOARD_ALL_ADMITTED_HOSTS_KEY,
  USAGE_DASHBOARD_PENDING_ALL_REVOKES_KEY,
  writePersistedAdmittedHostKeys
}

export type AllScopeAdmissionRuntime = {
  readonly hosts: Map<string, UsageDashboardHostEntry>
  readonly timers: UsageDashboardControllerTimers
  readonly replicaBridge: UsageDashboardReplicaBridge
  readonly now: () => number
  readonly runBatched: (fn: () => void) => void
  readonly bumpVersion: () => void
}

/**
 * Tracks per-(profileId, hostIdentity) `all` scope admission and fail-closed durable revocation
 * retries so consent never resurrects across restarts and offline authorized hosts stay revocable.
 */
export class AllScopeAdmissionTracker {
  private readonly admittedHostKeys: Set<string>
  private readonly pendingRevokeBindingsByProfile: Map<
    string,
    Map<string, UsageDashboardReplicaHostBinding>
  >
  private readonly pendingRevokeLocalProfiles: Set<string>
  private readonly autoResumingProfiles = new Set<string>()
  private readonly autoResumeAttempted = new Set<string>()
  revoked = false
  revoking = false
  revokeFailed = false

  constructor(
    private readonly runtime: AllScopeAdmissionRuntime,
    initialAdmittedHostKeys?: readonly string[]
  ) {
    this.admittedHostKeys = initialAdmittedHostKeys
      ? new Set(initialAdmittedHostKeys)
      : readPersistedAdmittedHostKeys()
    const pending = initialAdmittedHostKeys
      ? {
          localProfiles: new Set<string>(),
          bindingsByProfile: new Map<string, Map<string, UsageDashboardReplicaHostBinding>>()
        }
      : readPersistedPendingRevokes()
    this.pendingRevokeLocalProfiles = pending.localProfiles
    this.pendingRevokeBindingsByProfile = pending.bindingsByProfile
  }

  private persistPendingRevokes(): void {
    writePersistedPendingRevokes(
      this.pendingRevokeLocalProfiles,
      this.pendingRevokeBindingsByProfile
    )
  }

  private hasPendingRevokeForProfile(profileId: string): boolean {
    return (
      this.pendingRevokeLocalProfiles.has(profileId) ||
      (this.pendingRevokeBindingsByProfile.get(profileId)?.size ?? 0) > 0
    )
  }

  resetAutoResume(): void {
    this.autoResumeAttempted.clear()
  }

  isHostAdmitted(entry: UsageDashboardHostEntry): boolean {
    return entry.admissionKey !== null && this.admittedHostKeys.has(entry.admissionKey)
  }

  isAdmittedForContext(
    context: HostCatalogContext,
    _envFilter: UsageDashboardSelectionParams['envFilter'] = 'all'
  ): boolean {
    const profileId = resolveActiveReplicaProfileId(
      context.activeOrcaProfileId,
      context.orcaProfileAuthStatus
    )
    if (this.hasPendingRevokeForProfile(profileId)) {
      return true
    }
    const prefix = `${profileId}::`
    for (const key of this.admittedHostKeys) {
      if (key.startsWith(prefix)) {
        return true
      }
    }
    return false
  }

  admitForSelection(
    context: HostCatalogContext,
    envFilter: UsageDashboardSelectionParams['envFilter']
  ): Promise<ReplicaActionOutcome> {
    const targets = resolveReachableTargets(context, envFilter)
    const newlyAdmitted: UsageDashboardHostEntry[] = []
    for (const env of targets) {
      const entry = getOrCreateHostEntry(this.runtime.hosts, env, this.runtime.now())
      if (entry.admissionKey && !this.admittedHostKeys.has(entry.admissionKey)) {
        this.admittedHostKeys.add(entry.admissionKey)
        newlyAdmitted.push(entry)
      }
    }
    if (newlyAdmitted.length === 0) {
      return Promise.resolve({ ok: true })
    }
    const profileId = resolveActiveReplicaProfileId(
      context.activeOrcaProfileId,
      context.orcaProfileAuthStatus
    )
    let pendingChanged = false
    for (const entry of newlyAdmitted) {
      if (entry.kind === 'local' && this.pendingRevokeLocalProfiles.delete(profileId)) {
        pendingChanged = true
      }
      if (entry.binding) {
        const bKey = `${entry.binding.profileId}::${entry.binding.hostIdentity}`
        const map = this.pendingRevokeBindingsByProfile.get(profileId)
        if (map?.delete(bKey)) {
          pendingChanged = true
          if (map.size === 0) {
            this.pendingRevokeBindingsByProfile.delete(profileId)
          }
        }
      }
    }
    writePersistedAdmittedHostKeys(this.admittedHostKeys)
    if (pendingChanged) {
      this.persistPendingRevokes()
    }
    this.revoked = false
    this.revokeFailed = false
    this.runtime.bumpVersion()
    return executeAdmitAllScopeForTargets({
      context,
      targets: newlyAdmitted,
      replicaBridge: this.runtime.replicaBridge,
      isHostAllAdmitted: (entry) => this.isHostAdmitted(entry)
    })
  }

  private applyRevokeOutcome(
    profileId: string,
    outcome: {
      readonly ok: boolean
      readonly localFailed: boolean
      readonly failedBindings: Map<string, UsageDashboardReplicaHostBinding>
    },
    markRevokedOnSuccess: boolean
  ): void {
    if (outcome.ok) {
      this.pendingRevokeLocalProfiles.delete(profileId)
      this.pendingRevokeBindingsByProfile.delete(profileId)
      this.persistPendingRevokes()
      writePersistedAdmittedHostKeys(this.admittedHostKeys)
      this.revoking = false
      if (markRevokedOnSuccess) {
        this.revoked = true
      }
      this.revokeFailed = false
      return
    }
    if (outcome.localFailed) {
      this.pendingRevokeLocalProfiles.add(profileId)
    } else {
      this.pendingRevokeLocalProfiles.delete(profileId)
    }
    if (outcome.failedBindings.size > 0) {
      this.pendingRevokeBindingsByProfile.set(profileId, outcome.failedBindings)
    } else {
      this.pendingRevokeBindingsByProfile.delete(profileId)
    }
    this.persistPendingRevokes()
    this.revoking = false
    this.revoked = false
    this.revokeFailed = true
  }

  async revokeForProfile(context: HostCatalogContext): Promise<ReplicaActionOutcome> {
    const profileId = resolveActiveReplicaProfileId(
      context.activeOrcaProfileId,
      context.orcaProfileAuthStatus
    )
    const prefix = `${profileId}::`
    const initialBindings = new Map<string, UsageDashboardReplicaHostBinding>(
      this.pendingRevokeBindingsByProfile.get(profileId) ?? []
    )
    if (!context.isWebClient) {
      for (const env of context.environments) {
        const binding = resolveHostReplicaBinding(env, context).binding
        if (binding && binding.profileId === profileId) {
          initialBindings.set(`${binding.profileId}::${binding.hostIdentity}`, binding)
        }
      }
      for (const entry of this.runtime.hosts.values()) {
        if (entry.binding && entry.binding.profileId === profileId) {
          initialBindings.set(
            `${entry.binding.profileId}::${entry.binding.hostIdentity}`,
            entry.binding
          )
        }
      }
    }
    const outcome = await executeRevokeAllScope({
      context,
      hosts: this.runtime.hosts,
      timers: this.runtime.timers,
      extraBindings: initialBindings,
      includeLocal: true,
      replicaBridge: this.runtime.replicaBridge,
      runBatched: this.runtime.runBatched,
      onMemoryRevoked: () => {
        for (const key of this.admittedHostKeys) {
          if (key.startsWith(prefix)) {
            this.admittedHostKeys.delete(key)
          }
        }
        // Fail-closed: persist consent removal and pending durable erase BEFORE awaiting IPCs (B6).
        writePersistedAdmittedHostKeys(this.admittedHostKeys)
        if (!context.isWebClient) {
          this.pendingRevokeLocalProfiles.add(profileId)
          if (initialBindings.size > 0) {
            this.pendingRevokeBindingsByProfile.set(profileId, new Map(initialBindings))
          }
          this.persistPendingRevokes()
        }
        this.revoking = true
        this.revoked = false
        this.revokeFailed = false
        this.runtime.bumpVersion()
      }
    })
    this.applyRevokeOutcome(profileId, outcome, true)
    this.runtime.bumpVersion()
    return outcome.ok
      ? { ok: true }
      : { ok: false, ...(outcome.reason ? { reason: outcome.reason } : {}) }
  }

  async resumePendingRevokesForProfile(context: HostCatalogContext): Promise<void> {
    if (context.isWebClient) {
      return
    }
    const profileId = resolveActiveReplicaProfileId(
      context.activeOrcaProfileId,
      context.orcaProfileAuthStatus
    )
    if (
      !this.hasPendingRevokeForProfile(profileId) ||
      this.autoResumingProfiles.has(profileId) ||
      this.autoResumeAttempted.has(profileId)
    ) {
      return
    }
    this.autoResumingProfiles.add(profileId)
    this.autoResumeAttempted.add(profileId)
    try {
      const includeLocal = this.pendingRevokeLocalProfiles.has(profileId)
      const extraBindings = new Map<string, UsageDashboardReplicaHostBinding>(
        this.pendingRevokeBindingsByProfile.get(profileId) ?? []
      )
      const outcome = await executeRevokeAllScope({
        context,
        hosts: this.runtime.hosts,
        timers: this.runtime.timers,
        extraBindings,
        includeLocal,
        replicaBridge: this.runtime.replicaBridge,
        runBatched: this.runtime.runBatched,
        onMemoryRevoked: () => {
          this.revoking = true
          this.runtime.bumpVersion()
        }
      })
      this.applyRevokeOutcome(profileId, outcome, false)
      this.runtime.bumpVersion()
    } finally {
      this.autoResumingProfiles.delete(profileId)
    }
  }
}
