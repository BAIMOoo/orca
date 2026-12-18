import type { UsageDashboardReplicaHostBinding } from '../../../../../shared/usage-dashboard/replica-types'

export const USAGE_DASHBOARD_ALL_ADMITTED_HOSTS_KEY = 'orca.usageDashboard.allScopeAdmittedHosts.v2'
export const USAGE_DASHBOARD_PENDING_ALL_REVOKES_KEY = 'orca.usageDashboard.pendingAllRevokes.v1'

type PersistedPendingRevokeProfile = {
  readonly local: boolean
  readonly bindings: readonly UsageDashboardReplicaHostBinding[]
}

function isReplicaBinding(value: unknown): value is UsageDashboardReplicaHostBinding {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const fields = ['profileId', 'tenantKey', 'hostIdentity', 'pairingEpoch', 'authEpoch'] as const
  return fields.every((field) => {
    const val = Reflect.get(value, field)
    return typeof val === 'string' && val.trim().length > 0
  })
}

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

export function readPersistedPendingRevokes(): {
  readonly localProfiles: Set<string>
  readonly bindingsByProfile: Map<string, Map<string, UsageDashboardReplicaHostBinding>>
} {
  const localProfiles = new Set<string>()
  const bindingsByProfile = new Map<string, Map<string, UsageDashboardReplicaHostBinding>>()
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { localProfiles, bindingsByProfile }
    }
    const raw = window.localStorage.getItem(USAGE_DASHBOARD_PENDING_ALL_REVOKES_KEY)
    if (!raw) {
      return { localProfiles, bindingsByProfile }
    }
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { localProfiles, bindingsByProfile }
    }
    for (const [profileId, entry] of Object.entries(parsed)) {
      if (!profileId || typeof entry !== 'object' || entry === null) {
        continue
      }
      if (Reflect.get(entry, 'local') === true) {
        localProfiles.add(profileId)
      }
      const rawBindings = Reflect.get(entry, 'bindings')
      if (!Array.isArray(rawBindings)) {
        continue
      }
      const map = new Map<string, UsageDashboardReplicaHostBinding>()
      for (const item of rawBindings) {
        if (isReplicaBinding(item) && item.profileId === profileId) {
          map.set(`${item.profileId}::${item.hostIdentity}`, item)
        }
      }
      if (map.size > 0) {
        bindingsByProfile.set(profileId, map)
      }
    }
  } catch {
    // Ignore corrupt or restricted storage entries.
  }
  return { localProfiles, bindingsByProfile }
}

export function writePersistedPendingRevokes(
  localProfiles: ReadonlySet<string>,
  bindingsByProfile: ReadonlyMap<string, ReadonlyMap<string, UsageDashboardReplicaHostBinding>>
): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return
    }
    const profiles = new Set<string>([...localProfiles, ...bindingsByProfile.keys()])
    const payload: Record<string, PersistedPendingRevokeProfile> = {}
    for (const profileId of [...profiles].sort()) {
      const local = localProfiles.has(profileId)
      const bindings = [...(bindingsByProfile.get(profileId)?.values() ?? [])]
      if (local || bindings.length > 0) {
        payload[profileId] = { local, bindings }
      }
    }
    if (Object.keys(payload).length === 0) {
      window.localStorage.removeItem(USAGE_DASHBOARD_PENDING_ALL_REVOKES_KEY)
      return
    }
    window.localStorage.setItem(USAGE_DASHBOARD_PENDING_ALL_REVOKES_KEY, JSON.stringify(payload))
  } catch {
    // Ignore storage quota or sandbox restrictions.
  }
}
