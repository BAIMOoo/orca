import type { UsageDashboardReplicaHostBinding } from '../../../../../shared/usage-dashboard/replica-types'
import { bindingKeyOf, resolveHostReplicaBinding } from './host-binding'
import type { HostCatalogContext, UsageDashboardHostEntry } from './types'

export const USAGE_DASHBOARD_ALL_ADMITTED_HOSTS_KEY = 'orca.usageDashboard.allScopeAdmittedHosts.v2'
export const USAGE_DASHBOARD_PENDING_ALL_REVOKES_KEY = 'orca.usageDashboard.pendingAllRevokes.v1'

type PersistedPendingRevokeProfile = {
  readonly local: boolean
  readonly bindings: readonly UsageDashboardReplicaHostBinding[]
  readonly hostKeys?: readonly string[]
}

export function isPersistableAdmissionKey(key: string): boolean {
  const sep = key.indexOf('::')
  if (sep <= 0) {
    return false
  }
  const hostIdentity = key.slice(sep + 2)
  return hostIdentity.length > 0 && !hostIdentity.startsWith('env-')
}

export function collectProfileReplicaBindings(
  profileId: string,
  context: HostCatalogContext,
  hosts: ReadonlyMap<string, UsageDashboardHostEntry>
): Map<string, UsageDashboardReplicaHostBinding> {
  const bindings = new Map<string, UsageDashboardReplicaHostBinding>()
  if (context.isWebClient) {
    return bindings
  }
  for (const env of context.environments) {
    const binding = resolveHostReplicaBinding(env, context).binding
    if (binding && binding.profileId === profileId) {
      bindings.set(`${binding.profileId}::${binding.hostIdentity}`, binding)
    }
  }
  for (const entry of hosts.values()) {
    if (entry.binding && entry.binding.profileId === profileId) {
      bindings.set(`${entry.binding.profileId}::${entry.binding.hostIdentity}`, entry.binding)
    }
  }
  return bindings
}

export function buildPendingRevokeAttemptSignature(
  includeLocal: boolean,
  bindings: ReadonlyMap<string, UsageDashboardReplicaHostBinding>
): string {
  const bindingKeys = [...bindings.values()]
    .map((binding) => bindingKeyOf(binding) ?? `${binding.profileId}::${binding.hostIdentity}`)
    .sort()
  return `${includeLocal ? '1' : '0'}|${bindingKeys.join(',')}`
}

export function resolvePendingRevokeTargets(input: {
  readonly profileId: string
  readonly context: HostCatalogContext
  readonly hosts: ReadonlyMap<string, UsageDashboardHostEntry>
  readonly existingBindings?: ReadonlyMap<string, UsageDashboardReplicaHostBinding>
  readonly existingHostKeys?: ReadonlySet<string>
  readonly admittedHostKeys?: ReadonlySet<string>
  readonly includeAllAvailable: boolean
}): {
  readonly bindings: Map<string, UsageDashboardReplicaHostBinding>
  readonly unresolvedHostKeys: Set<string>
} {
  const bindings = new Map<string, UsageDashboardReplicaHostBinding>(input.existingBindings ?? [])
  const available = collectProfileReplicaBindings(input.profileId, input.context, input.hosts)
  if (input.includeAllAvailable) {
    for (const [key, binding] of available) {
      bindings.set(key, binding)
    }
  }
  const unresolvedHostKeys = new Set<string>()
  if (input.context.isWebClient) {
    return { bindings, unresolvedHostKeys }
  }
  const prefix = `${input.profileId}::`
  const candidateKeys = new Set<string>(input.existingHostKeys)
  if (input.admittedHostKeys) {
    for (const key of input.admittedHostKeys) {
      if (key.startsWith(prefix) && isPersistableAdmissionKey(key)) {
        candidateKeys.add(key)
      }
    }
  }
  for (const key of candidateKeys) {
    if (bindings.has(key)) {
      continue
    }
    const resolved = available.get(key)
    if (resolved) {
      bindings.set(key, resolved)
    } else {
      unresolvedHostKeys.add(key)
    }
  }
  return { bindings, unresolvedHostKeys }
}

export function prunePendingRevokesForEntries(input: {
  readonly profileId: string
  readonly entries: readonly UsageDashboardHostEntry[]
  readonly localProfiles: Set<string>
  readonly bindingsByProfile: Map<string, Map<string, UsageDashboardReplicaHostBinding>>
  readonly hostKeysByProfile: Map<string, Set<string>>
}): boolean {
  const { profileId, entries, localProfiles, bindingsByProfile, hostKeysByProfile } = input
  let changed = false
  for (const entry of entries) {
    if (entry.kind === 'local' && localProfiles.delete(profileId)) {
      changed = true
    }
    if (entry.binding) {
      const bKey = `${entry.binding.profileId}::${entry.binding.hostIdentity}`
      const map = bindingsByProfile.get(profileId)
      if (map?.delete(bKey)) {
        changed = true
        if (map.size === 0) {
          bindingsByProfile.delete(profileId)
        }
      }
    }
    if (entry.admissionKey) {
      const hostKeys = hostKeysByProfile.get(profileId)
      if (hostKeys?.delete(entry.admissionKey)) {
        changed = true
        if (hostKeys.size === 0) {
          hostKeysByProfile.delete(profileId)
        }
      }
    }
  }
  return changed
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
  readonly hostKeysByProfile: Map<string, Set<string>>
} {
  const localProfiles = new Set<string>()
  const bindingsByProfile = new Map<string, Map<string, UsageDashboardReplicaHostBinding>>()
  const hostKeysByProfile = new Map<string, Set<string>>()
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { localProfiles, bindingsByProfile, hostKeysByProfile }
    }
    const raw = window.localStorage.getItem(USAGE_DASHBOARD_PENDING_ALL_REVOKES_KEY)
    if (!raw) {
      return { localProfiles, bindingsByProfile, hostKeysByProfile }
    }
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { localProfiles, bindingsByProfile, hostKeysByProfile }
    }
    for (const [profileId, entry] of Object.entries(parsed)) {
      if (!profileId || typeof entry !== 'object' || entry === null) {
        continue
      }
      if (Reflect.get(entry, 'local') === true) {
        localProfiles.add(profileId)
      }
      const rawBindings = Reflect.get(entry, 'bindings')
      if (Array.isArray(rawBindings)) {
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
      const rawHostKeys = Reflect.get(entry, 'hostKeys')
      if (Array.isArray(rawHostKeys)) {
        const prefix = `${profileId}::`
        const keys = new Set<string>()
        for (const item of rawHostKeys) {
          if (
            typeof item === 'string' &&
            item.startsWith(prefix) &&
            isPersistableAdmissionKey(item)
          ) {
            keys.add(item)
          }
        }
        if (keys.size > 0) {
          hostKeysByProfile.set(profileId, keys)
        }
      }
    }
  } catch {
    // Ignore corrupt or restricted storage entries.
  }
  return { localProfiles, bindingsByProfile, hostKeysByProfile }
}

export function writePersistedPendingRevokes(
  localProfiles: ReadonlySet<string>,
  bindingsByProfile: ReadonlyMap<string, ReadonlyMap<string, UsageDashboardReplicaHostBinding>>,
  hostKeysByProfile: ReadonlyMap<string, ReadonlySet<string>>
): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return
    }
    const profiles = new Set<string>([
      ...localProfiles,
      ...bindingsByProfile.keys(),
      ...hostKeysByProfile.keys()
    ])
    const payload: Record<string, PersistedPendingRevokeProfile> = {}
    for (const profileId of [...profiles].sort()) {
      const local = localProfiles.has(profileId)
      const bindings = [...(bindingsByProfile.get(profileId)?.values() ?? [])]
      const hostKeys = [...(hostKeysByProfile.get(profileId) ?? [])].sort()
      if (local || bindings.length > 0 || hostKeys.length > 0) {
        payload[profileId] = {
          local,
          bindings,
          ...(hostKeys.length > 0 ? { hostKeys } : {})
        }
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
