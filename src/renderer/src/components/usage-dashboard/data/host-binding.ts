import {
  DEFAULT_LOCAL_ORCA_PROFILE_ID,
  type OrcaProfileAuthStatus
} from '../../../../../shared/orca-profiles/orca-profiles'
import { isManagedAuthBlocked } from '../../../../../shared/orca-profiles/orca-managed-auth-gate'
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

/**
 * Only returns a persistable (tenantKey, authEpoch) when identity continuity and durable auth
 * storage are proven. Unknown/unloaded, unconfigured, memory-only, credential-errored, or
 * managed-gated sessions remain strictly memory-only and never read/write/rotate SQLite.
 */
function resolveTenantAndAuth(
  activeOrcaProfileId: string | null,
  authStatus: OrcaProfileAuthStatus | null
): {
  readonly tenantKey: string
  readonly authEpoch: string
} | null {
  if (!authStatus) {
    return null
  }
  if (isManagedAuthBlocked(authStatus)) {
    return null
  }
  if (
    typeof authStatus.credentialError === 'string' &&
    authStatus.credentialError.trim().length > 0
  ) {
    return null
  }
  if (
    activeOrcaProfileId &&
    authStatus.activeProfileId &&
    activeOrcaProfileId !== authStatus.activeProfileId
  ) {
    return null
  }
  if (authStatus.state === 'reconnect-required' || authStatus.state === 'unconfigured') {
    return null
  }
  if (authStatus.state === 'connected') {
    const cloud = authStatus.cloud
    const hasDurablePersistence =
      authStatus.persistence === 'encrypted' || authStatus.persistence === 'dev-plaintext'
    if (!cloud || !hasDurablePersistence) {
      return null
    }
    const tenant = toOpaqueReplicaToken(
      `cloud.${cloud.cloudProfileId}.${cloud.userId}.${cloud.activeOrgId ?? 'personal'}`
    )
    const auth = toOpaqueReplicaToken(`cloud.${cloud.linkedAt}.${cloud.userId}`)
    if (!tenant || !auth) {
      return null
    }
    return { tenantKey: tenant, authEpoch: auth }
  }
  if (
    authStatus.state === 'local' &&
    !authStatus.cloud &&
    authStatus.persistence !== 'memory-only'
  ) {
    return { tenantKey: 'local-tenant', authEpoch: 'local-auth-1' }
  }
  return null
}

function buildAuthEpochSignature(
  activeOrcaProfileId: string | null,
  authStatus: OrcaProfileAuthStatus | null
): string {
  const profile = activeOrcaProfileId ?? authStatus?.activeProfileId ?? 'none'
  if (!authStatus) {
    return `p:${profile}|auth:null`
  }
  const gate = authStatus.managedGate?.blocked
    ? `gated:${authStatus.managedGate.reason ?? 'blocked'}`
    : 'ok'
  const credErr = authStatus.credentialError?.trim() ? 'cred-err' : 'cred-ok'
  const cloud = authStatus.cloud
    ? `cloud:${authStatus.cloud.cloudProfileId}:${authStatus.cloud.userId}:${authStatus.cloud.activeOrgId ?? 'personal'}:${authStatus.cloud.linkedAt}`
    : 'nocloud'
  return `p:${profile}|ap:${authStatus.activeProfileId}|st:${authStatus.state}|per:${authStatus.persistence}|${gate}|${credErr}|${cloud}`
}

export type ResolvedHostBinding = {
  readonly binding: UsageDashboardReplicaHostBinding | null
  readonly bindingKey: string | null
  readonly sessionEpoch: string
  readonly admissionKey: string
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
  const tenantAuth = resolveTenantAndAuth(
    context.activeOrcaProfileId,
    context.orcaProfileAuthStatus
  )
  const authSig = buildAuthEpochSignature(
    context.activeOrcaProfileId,
    context.orcaProfileAuthStatus
  )
  const modeTag = context.isWebClient ? 'web' : 'desk'

  if (env.kind === 'local') {
    const admissionKey = `${profileId}::local-host`
    if (context.isWebClient || !tenantAuth) {
      return {
        binding: null,
        bindingKey: null,
        sessionEpoch: `local|${modeTag}|${authSig}|mem`,
        admissionKey,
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
    const key = bindingKeyOf(binding)
    return {
      binding,
      bindingKey: key,
      sessionEpoch: `local|${modeTag}|${authSig}|${key}`,
      admissionKey,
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

  // Strictly bind persisted replicas to a verified cryptographic host key fingerprint, never displayName or bare environmentId.
  const fingerprint = toOpaqueReplicaToken(
    runtimeEnv?.hostKeyFingerprint ? `fp-${runtimeEnv.hostKeyFingerprint}` : null
  )
  const admissionKey = `${profileId}::${fingerprint ?? `env-${toOpaqueReplicaToken(env.id) ?? env.id}`}`
  // Keep persistent identity/auth/pairing epoch independent of volatile daemon runtimeId restarts (B1).
  const remoteEpochBase = `remote|${modeTag}|${authSig}|${env.id}|fp:${fingerprint ?? 'none'}|rev:${continuedRevision ?? 'none'}|dev:${runtimeEnv?.pairedDeviceId ?? 'owner'}|cont:${continuationPending ? '1' : '0'}|revoked:${revoked ? '1' : '0'}`

  if (context.isWebClient || revoked || continuationPending || !tenantAuth || !runtimeEnv) {
    return {
      binding: null,
      bindingKey: null,
      sessionEpoch: `${remoteEpochBase}|mem`,
      admissionKey,
      revoked,
      continuationPending,
      pairingRevision: continuedRevision,
      runtimeId
    }
  }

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
      sessionEpoch: `${remoteEpochBase}|mem`,
      admissionKey,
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
  const key = bindingKeyOf(binding)
  return {
    binding,
    bindingKey: key,
    sessionEpoch: `${remoteEpochBase}|${key}`,
    admissionKey,
    revoked: false,
    continuationPending: false,
    pairingRevision: continuedRevision,
    runtimeId
  }
}
