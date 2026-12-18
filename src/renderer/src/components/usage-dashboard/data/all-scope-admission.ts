import type { UsageDashboardReplicaHostBinding } from '../../../../../shared/usage-dashboard/replica-types'
import {
  executeAdmitAllScopeForTargets,
  executeRevokeAllScope,
  resolveReachableTargets
} from './controller-actions'
import { getOrCreateHostEntry } from './controller-catalog'
import { resolveActiveReplicaProfileId, resolveHostReplicaBinding } from './host-binding'
import type { UsageDashboardReplicaBridge } from './replica-bridge'
import type {
  HostCatalogContext,
  ReplicaActionOutcome,
  UsageDashboardHostEntry,
  UsageDashboardSelectionParams
} from './types'

export const USAGE_DASHBOARD_ALL_ADMITTED_HOSTS_KEY = 'orca.usageDashboard.allScopeAdmittedHosts.v2'

export function readPersistedAdmittedHostKeys(): Set<string> {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return new Set()
    }
    const raw = window.localStorage.getItem(USAGE_DASHBOARD_ALL_ADMITTED_HOSTS_KEY)
    if (!raw) {
      return new Set()
    }
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return new Set()
    }
    return new Set(
      parsed.filter((item): item is string => typeof item === 'string' && item.includes('::'))
    )
  } catch {
    return new Set()
  }
}

export function writePersistedAdmittedHostKeys(keys: ReadonlySet<string>): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return
    }
    if (keys.size === 0) {
      window.localStorage.removeItem(USAGE_DASHBOARD_ALL_ADMITTED_HOSTS_KEY)
      return
    }
    window.localStorage.setItem(
      USAGE_DASHBOARD_ALL_ADMITTED_HOSTS_KEY,
      JSON.stringify([...keys].sort())
    )
  } catch {
    // Ignore storage quota or sandbox restrictions.
  }
}

/**
 * Tracks per-(profileId, hostIdentity) `all` scope admission and durable revocation retries
 * so enabling `all` on one profile or host never leaks to newly paired hosts or other profiles.
 */
export class AllScopeAdmissionTracker {
  private readonly admittedHostKeys: Set<string>
  private readonly pendingRevokeBindingsByProfile = new Map<
    string,
    Map<string, UsageDashboardReplicaHostBinding>
  >()
  private readonly pendingRevokeLocalProfiles = new Set<string>()
  revoked = false
  revoking = false
  revokeFailed = false

  constructor(initialAdmittedHostKeys?: readonly string[]) {
    this.admittedHostKeys = initialAdmittedHostKeys
      ? new Set(initialAdmittedHostKeys)
      : readPersistedAdmittedHostKeys()
  }

  isHostAdmitted(entry: UsageDashboardHostEntry): boolean {
    return entry.admissionKey !== null && this.admittedHostKeys.has(entry.admissionKey)
  }

  isAdmittedForContext(
    context: HostCatalogContext,
    envFilter: UsageDashboardSelectionParams['envFilter'] = 'all'
  ): boolean {
    const profileId = resolveActiveReplicaProfileId(
      context.activeOrcaProfileId,
      context.orcaProfileAuthStatus
    )
    if (
      this.pendingRevokeLocalProfiles.has(profileId) ||
      (this.pendingRevokeBindingsByProfile.get(profileId)?.size ?? 0) > 0
    ) {
      return true
    }
    return resolveReachableTargets(context, envFilter).some((env) =>
      this.admittedHostKeys.has(resolveHostReplicaBinding(env, context).admissionKey)
    )
  }

  admitForSelection(input: {
    readonly context: HostCatalogContext
    readonly envFilter: UsageDashboardSelectionParams['envFilter']
    readonly hosts: Map<string, UsageDashboardHostEntry>
    readonly nowMs: number
    readonly replicaBridge: UsageDashboardReplicaBridge
    readonly bumpVersion: () => void
  }): Promise<ReplicaActionOutcome> {
    const targets = resolveReachableTargets(input.context, input.envFilter)
    const newlyAdmitted: UsageDashboardHostEntry[] = []
    for (const env of targets) {
      const entry = getOrCreateHostEntry(input.hosts, env, input.nowMs)
      if (entry.admissionKey && !this.admittedHostKeys.has(entry.admissionKey)) {
        this.admittedHostKeys.add(entry.admissionKey)
        newlyAdmitted.push(entry)
      }
    }
    if (newlyAdmitted.length === 0) {
      return Promise.resolve({ ok: true })
    }
    writePersistedAdmittedHostKeys(this.admittedHostKeys)
    this.revoked = false
    this.revokeFailed = false
    input.bumpVersion()
    return executeAdmitAllScopeForTargets({
      context: input.context,
      targets: newlyAdmitted,
      replicaBridge: input.replicaBridge,
      isHostAllAdmitted: (entry) => this.isHostAdmitted(entry)
    })
  }

  async revokeForProfile(input: {
    readonly context: HostCatalogContext
    readonly hosts: ReadonlyMap<string, UsageDashboardHostEntry>
    readonly replicaBridge: UsageDashboardReplicaBridge
    readonly runBatched: (fn: () => void) => void
    readonly bumpVersion: () => void
  }): Promise<ReplicaActionOutcome> {
    const profileId = resolveActiveReplicaProfileId(
      input.context.activeOrcaProfileId,
      input.context.orcaProfileAuthStatus
    )
    const prefix = `${profileId}::`
    const extraBindings = this.pendingRevokeBindingsByProfile.get(profileId) ?? new Map()
    const outcome = await executeRevokeAllScope({
      context: input.context,
      hosts: input.hosts,
      extraBindings,
      includeLocal: true,
      replicaBridge: input.replicaBridge,
      runBatched: input.runBatched,
      onMemoryRevoked: () => {
        for (const key of this.admittedHostKeys) {
          if (key.startsWith(prefix)) {
            this.admittedHostKeys.delete(key)
          }
        }
        this.revoking = true
        this.revoked = false
        this.revokeFailed = false
        input.bumpVersion()
      }
    })
    if (outcome.ok) {
      this.pendingRevokeLocalProfiles.delete(profileId)
      this.pendingRevokeBindingsByProfile.delete(profileId)
      writePersistedAdmittedHostKeys(this.admittedHostKeys)
      this.revoking = false
      this.revoked = true
      this.revokeFailed = false
      input.bumpVersion()
      return { ok: true }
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
    this.revoking = false
    this.revoked = false
    this.revokeFailed = true
    input.bumpVersion()
    return { ok: false, ...(outcome.reason ? { reason: outcome.reason } : {}) }
  }
}
