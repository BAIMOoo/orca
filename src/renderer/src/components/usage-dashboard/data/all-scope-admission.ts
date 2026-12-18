import type { UsageDashboardReplicaHostBinding } from '../../../../../shared/usage-dashboard/replica-types'
import {
  buildPendingRevokeAttemptSignature,
  prunePendingRevokesForEntries,
  readPersistedAdmittedHostKeys,
  readPersistedPendingRevokes,
  resolvePendingRevokeTargets,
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
import { resolveActiveReplicaProfileId } from './host-binding'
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
  private readonly pendingRevokeHostKeysByProfile: Map<string, Set<string>>
  private readonly pendingRevokeLocalProfiles: Set<string>
  private readonly autoResumingProfiles = new Set<string>()
  private readonly autoResumeAttempted = new Map<string, string>()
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
          bindingsByProfile: new Map<string, Map<string, UsageDashboardReplicaHostBinding>>(),
          hostKeysByProfile: new Map<string, Set<string>>()
        }
      : readPersistedPendingRevokes()
    this.pendingRevokeLocalProfiles = pending.localProfiles
    this.pendingRevokeBindingsByProfile = pending.bindingsByProfile
    this.pendingRevokeHostKeysByProfile = pending.hostKeysByProfile
  }

  private persistPendingRevokes(): void {
    writePersistedPendingRevokes(
      this.pendingRevokeLocalProfiles,
      this.pendingRevokeBindingsByProfile,
      this.pendingRevokeHostKeysByProfile
    )
  }

  private hasPendingRevokeForProfile(profileId: string): boolean {
    return (
      this.pendingRevokeLocalProfiles.has(profileId) ||
      (this.pendingRevokeBindingsByProfile.get(profileId)?.size ?? 0) > 0 ||
      (this.pendingRevokeHostKeysByProfile.get(profileId)?.size ?? 0) > 0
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
    const pendingChanged = prunePendingRevokesForEntries({
      profileId,
      entries: newlyAdmitted,
      localProfiles: this.pendingRevokeLocalProfiles,
      bindingsByProfile: this.pendingRevokeBindingsByProfile,
      hostKeysByProfile: this.pendingRevokeHostKeysByProfile
    })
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
    unresolvedHostKeys: ReadonlySet<string>,
    markRevokedOnSuccess: boolean
  ): boolean {
    if (outcome.ok && unresolvedHostKeys.size === 0) {
      this.pendingRevokeLocalProfiles.delete(profileId)
      this.pendingRevokeBindingsByProfile.delete(profileId)
      this.pendingRevokeHostKeysByProfile.delete(profileId)
      this.persistPendingRevokes()
      writePersistedAdmittedHostKeys(this.admittedHostKeys)
      this.revoking = false
      if (markRevokedOnSuccess) {
        this.revoked = true
      }
      this.revokeFailed = false
      return true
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
    if (unresolvedHostKeys.size > 0) {
      this.pendingRevokeHostKeysByProfile.set(profileId, new Set(unresolvedHostKeys))
    } else {
      this.pendingRevokeHostKeysByProfile.delete(profileId)
    }
    this.persistPendingRevokes()
    this.revoking = false
    this.revoked = false
    this.revokeFailed = true
    return false
  }

  async revokeForProfile(context: HostCatalogContext): Promise<ReplicaActionOutcome> {
    const profileId = resolveActiveReplicaProfileId(
      context.activeOrcaProfileId,
      context.orcaProfileAuthStatus
    )
    this.autoResumeAttempted.delete(profileId)
    const prefix = `${profileId}::`
    const { bindings: initialBindings, unresolvedHostKeys } = resolvePendingRevokeTargets({
      profileId,
      context,
      hosts: this.runtime.hosts,
      existingBindings: this.pendingRevokeBindingsByProfile.get(profileId),
      existingHostKeys: this.pendingRevokeHostKeysByProfile.get(profileId),
      admittedHostKeys: this.admittedHostKeys,
      includeAllAvailable: true
    })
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
          if (unresolvedHostKeys.size > 0) {
            this.pendingRevokeHostKeysByProfile.set(profileId, new Set(unresolvedHostKeys))
          }
          this.persistPendingRevokes()
        }
        this.revoking = true
        this.revoked = false
        this.revokeFailed = false
        this.runtime.bumpVersion()
      }
    })
    const fullyRevoked = this.applyRevokeOutcome(profileId, outcome, unresolvedHostKeys, true)
    this.runtime.bumpVersion()
    return fullyRevoked ? { ok: true } : { ok: false, reason: outcome.reason ?? 'binding-changed' }
  }

  async resumePendingRevokesForProfile(context: HostCatalogContext): Promise<void> {
    if (context.isWebClient) {
      return
    }
    const profileId = resolveActiveReplicaProfileId(
      context.activeOrcaProfileId,
      context.orcaProfileAuthStatus
    )
    if (!this.hasPendingRevokeForProfile(profileId) || this.autoResumingProfiles.has(profileId)) {
      return
    }
    const includeLocal = this.pendingRevokeLocalProfiles.has(profileId)
    const { bindings: extraBindings, unresolvedHostKeys: stillUnresolvedHostKeys } =
      resolvePendingRevokeTargets({
        profileId,
        context,
        hosts: this.runtime.hosts,
        existingBindings: this.pendingRevokeBindingsByProfile.get(profileId),
        existingHostKeys: this.pendingRevokeHostKeysByProfile.get(profileId),
        includeAllAvailable: false
      })
    if (!includeLocal && extraBindings.size === 0) {
      return
    }
    const attemptSig = buildPendingRevokeAttemptSignature(includeLocal, extraBindings)
    if (this.autoResumeAttempted.get(profileId) === attemptSig) {
      return
    }
    this.autoResumingProfiles.add(profileId)
    this.autoResumeAttempted.set(profileId, attemptSig)
    try {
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
      this.applyRevokeOutcome(profileId, outcome, stillUnresolvedHostKeys, false)
      this.runtime.bumpVersion()
    } finally {
      this.autoResumingProfiles.delete(profileId)
    }
  }
}
