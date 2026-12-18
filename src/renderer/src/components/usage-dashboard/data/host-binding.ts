import {
  DEFAULT_LOCAL_ORCA_PROFILE_ID,
  type OrcaProfileAuthStatus
} from '../../../../../shared/orca-profiles/orca-profiles'
import type { PublicKnownRuntimeEnvironment } from '../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import {
  isRuntimeHostContactRevoked,
  lastVerifiedRuntimeStatus,
  type RuntimeEnvironmentStatus
} from '../../../../../shared/remote-runtime/host-status/runtime-host-status'
import type { UsageDashboardReplicaHostBinding } from '../../../../../shared/usage-dashboard/replica-types'
import {
  isRuntimeEnvironmentContinuationPending,
  resolveContinuedRuntimeEnvironmentRevision
} from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import { runtimeHostStatusEntry } from '@/store/slices/runtime-status/views/runtime-host-status-entry'
import type { UsageDashboardEnvironmentDescriptor } from '../usage-dashboard-environments'
import type { HostCatalogContext } from './types'

const OPAQUE_RE = /^[a-zA-Z0-9._-]+$/
const MAX_OPAQUE_LENGTH = 128

function fnv1aHex(value: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    h1 ^= code
    h1 = Math.imul(h1, 0x01000193)
    h2 ^= code + index
    h2 = Math.imul(h2, 0x85ebca6b)
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`
}

export function toOpaqueReplicaToken(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') {
    return null
  }
  const trimmed = raw.trim()
  if (trimmed.length === 0) {
    return null
  }
  if (trimmed.length <= MAX_OPAQUE_LENGTH && OPAQUE_RE.test(trimmed)) {
    return trimmed
  }
  const sanitized = trimmed.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 96)
  const prefix = sanitized.length > 0 ? sanitized : 'tok'
  return `${prefix}-${fnv1aHex(trimmed)}`.slice(0, MAX_OPAQUE_LENGTH)
}

export function resolveActiveReplicaProfileId(
  activeOrcaProfileId: string | null,
  authStatus: OrcaProfileAuthStatus | null
): string {
  const raw = activeOrcaProfileId ?? authStatus?.activeProfileId ?? DEFAULT_LOCAL_ORCA_PROFILE_ID
  return toOpaqueReplicaToken(raw) ?? DEFAULT_LOCAL_ORCA_PROFILE_ID
}

function resolveTenantAndAuth(authStatus: OrcaProfileAuthStatus | null): {
  readonly tenantKey: string
  readonly authEpoch: string
} | null {
  if (authStatus?.state === 'reconnect-required') {
    return null
  }
  if (authStatus?.state === 'connected' && authStatus.cloud) {
    const cloud = authStatus.cloud
    const tenant = toOpaqueReplicaToken(
      `cloud.${cloud.cloudProfileId}.${cloud.userId}.${cloud.activeOrgId ?? 'personal'}`
    )
    const auth = toOpaqueReplicaToken(`cloud.${cloud.linkedAt}.${cloud.userId}`)
    if (!tenant || !auth) {
      return null
    }
    return { tenantKey: tenant, authEpoch: auth }
  }
  return { tenantKey: 'local-tenant', authEpoch: 'local-auth-1' }
}

export type ResolvedHostBinding = {
  readonly binding: UsageDashboardReplicaHostBinding | null
  readonly bindingKey: string | null
  readonly revoked: boolean
  readonly continuationPending: boolean
  readonly pairingRevision: number | undefined
  readonly runtimeId: string | undefined
}

export function bindingKeyOf(binding: UsageDashboardReplicaHostBinding | null): string | null {
  if (!binding) {
    return null
  }
  return [
    binding.profileId,
    binding.tenantKey,
    binding.hostIdentity,
    binding.pairingEpoch,
    binding.authEpoch
  ].join('|')
}

export function resolveHostReplicaBinding(
  env: UsageDashboardEnvironmentDescriptor,
  context: HostCatalogContext
): ResolvedHostBinding {
  const profileId = resolveActiveReplicaProfileId(
    context.activeOrcaProfileId,
    context.orcaProfileAuthStatus
  )
  const tenantAuth = resolveTenantAndAuth(context.orcaProfileAuthStatus)

  if (env.kind === 'local') {
    if (context.isWebClient || !tenantAuth) {
      return {
        binding: null,
        bindingKey: null,
        revoked: false,
        continuationPending: false,
        pairingRevision: undefined,
        runtimeId: undefined
      }
    }
    const binding: UsageDashboardReplicaHostBinding = {
      profileId,
      tenantKey: tenantAuth.tenantKey,
      hostIdentity: 'local-host',
      pairingEpoch: 'local-1',
      authEpoch: tenantAuth.authEpoch
    }
    return {
      binding,
      bindingKey: bindingKeyOf(binding),
      revoked: false,
      continuationPending: false,
      pairingRevision: undefined,
      runtimeId: undefined
    }
  }

  const runtimeEnv: PublicKnownRuntimeEnvironment | undefined = context.runtimeEnvironments.find(
    (entry) => entry.id === env.id
  )
  const statusEntry: RuntimeEnvironmentStatus | undefined = runtimeHostStatusEntry(
    context.runtimeStatuses,
    env.id
  )
  const revoked = !runtimeEnv || isRuntimeHostContactRevoked(statusEntry)
  const rawRevision =
    statusEntry?.snapshot?.pairingRevision ?? runtimeEnv?.pairingRevision ?? runtimeEnv?.createdAt
  const continuedRevision = resolveContinuedRuntimeEnvironmentRevision(env.id, rawRevision)
  const continuationPending = isRuntimeEnvironmentContinuationPending(env.id, rawRevision)
  const verifiedStatus = lastVerifiedRuntimeStatus(statusEntry)
  const runtimeId = verifiedStatus?.runtimeId ?? runtimeEnv?.runtimeId ?? undefined

  if (context.isWebClient || revoked || continuationPending || !tenantAuth || !runtimeEnv) {
    return {
      binding: null,
      bindingKey: null,
      revoked,
      continuationPending,
      pairingRevision: continuedRevision,
      runtimeId
    }
  }

  // Strictly bind persisted replicas to a verified cryptographic host key fingerprint, never displayName or bare environmentId.
  const fingerprint = toOpaqueReplicaToken(
    runtimeEnv.hostKeyFingerprint ? `fp-${runtimeEnv.hostKeyFingerprint}` : null
  )
  const pairingEpoch = toOpaqueReplicaToken(
    continuedRevision !== undefined ? `rev-${continuedRevision}` : null
  )
  const authEpoch = toOpaqueReplicaToken(
    `${tenantAuth.authEpoch}.${runtimeEnv.pairedDeviceId ?? 'owner'}`
  )
  if (!fingerprint || !pairingEpoch || !authEpoch) {
    return {
      binding: null,
      bindingKey: null,
      revoked: false,
      continuationPending: false,
      pairingRevision: continuedRevision,
      runtimeId
    }
  }

  const binding: UsageDashboardReplicaHostBinding = {
    profileId,
    tenantKey: tenantAuth.tenantKey,
    hostIdentity: fingerprint,
    pairingEpoch,
    authEpoch
  }
  return {
    binding,
    bindingKey: bindingKeyOf(binding),
    revoked: false,
    continuationPending: false,
    pairingRevision: continuedRevision,
    runtimeId
  }
}
