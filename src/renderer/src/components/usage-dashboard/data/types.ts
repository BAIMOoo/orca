import type { OrcaProfileAuthStatus } from '../../../../../shared/orca-profiles/orca-profiles'
import type { PublicKnownRuntimeEnvironment } from '../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { RuntimeStatuses } from '@/store/slices/runtime-status/views/runtime-host-status-entry'
import type {
  UsageDashboardBlockBucket,
  UsageDashboardBlockWindow,
  UsageDashboardCoverage as UsageDashboardSyncCoverage,
  UsageDashboardManifestEntry,
  UsageDashboardPublication,
  UsageDashboardReportBlock,
  UsageDashboardSyncReply,
  UsageDashboardSyncRequest
} from '../../../../../shared/usage-dashboard/sync-types'
import type {
  UsageDashboardClearReplicaCacheRequest,
  UsageDashboardClearReplicaCacheResponse,
  UsageDashboardEvictReplicaHostRequest,
  UsageDashboardReadReplicasRequest,
  UsageDashboardReadReplicasResponse,
  UsageDashboardReplicaErrorReason,
  UsageDashboardReplicaHostBinding,
  UsageDashboardSetAllScopeAdmittedRequest,
  UsageDashboardSetAllScopeAdmittedResponse,
  UsageDashboardWriteReplicaRequest,
  UsageDashboardWriteReplicaResponse
} from '../../../../../shared/usage-dashboard/replica-types'
import type {
  UsageDashboardClientDeps,
  UsageDashboardDegradedFlags,
  UsageDashboardEnvironmentDescriptor,
  UsageDashboardNotice
} from '../usage-dashboard-client'
import type {
  UsageDashboardProviderId,
  UsageDashboardQueryResponse,
  UsageDashboardRange,
  UsageDashboardScope
} from '../usage-dashboard-contract'
import type { LegacyUsageProviderId, LegacyUsageSnapshots } from '../usage-dashboard-legacy-adapter'
import type {
  UsageDashboardEnvFilter,
  UsageDashboardProviderFilter
} from '../usage-dashboard-store'

export type UsageDashboardProtocolKind = 'v2' | 'v1' | 'legacy'

export type UsageDashboardHostFreshness =
  | 'idle'
  | 'hydrating'
  | 'loading'
  | 'building'
  | 'validating'
  | 'verifying'
  | 'fresh'
  | 'stale'
  | 'partial'
  | 'error'

export type UsageDashboardSyncTrigger = 'foreground' | 'background' | 'verify'

export type HostTimerSlot = 'verify' | 'building' | 'backfill'

export type RemoteUsageCapabilitiesV2 = {
  readonly supportsSyncV2: boolean
  readonly supportsDashboard: boolean
  readonly supportsLegacyAnalytics: boolean
}

export type RemoteSyncCallOptions = {
  readonly background?: boolean
  readonly wake?: boolean
  readonly expectedPairingRevision?: number
  readonly expectedRuntimeId?: string
}

export type UsageDashboardControllerDeps = UsageDashboardClientDeps & {
  readonly syncLocalDashboard?: (
    req: UsageDashboardSyncRequest
  ) => Promise<UsageDashboardSyncReply | null>
  readonly syncRemoteDashboard?: (
    environmentId: string,
    req: UsageDashboardSyncRequest,
    options?: RemoteSyncCallOptions
  ) => Promise<UsageDashboardSyncReply>
  readonly checkRemoteCapabilitiesV2?: (
    environmentId: string,
    options?: Pick<RemoteSyncCallOptions, 'background' | 'wake'>
  ) => Promise<RemoteUsageCapabilitiesV2>
  readonly setAllScopeAdmitted?: (
    req: UsageDashboardSetAllScopeAdmittedRequest
  ) => Promise<UsageDashboardSetAllScopeAdmittedResponse>
  readonly readReplicas?: (
    req: UsageDashboardReadReplicasRequest
  ) => Promise<UsageDashboardReadReplicasResponse>
  readonly writeReplica?: (
    req: UsageDashboardWriteReplicaRequest
  ) => Promise<UsageDashboardWriteReplicaResponse>
  readonly evictReplicaHost?: (
    req: UsageDashboardEvictReplicaHostRequest
  ) => Promise<UsageDashboardClearReplicaCacheResponse>
  readonly clearReplicaCache?: (
    req: UsageDashboardClearReplicaCacheRequest
  ) => Promise<UsageDashboardClearReplicaCacheResponse>
  readonly now?: () => number
  readonly isSyncV2Disabled?: () => boolean
}

export type UsageDashboardV2HostData = {
  publication: Omit<UsageDashboardPublication, 'manifest'>
  manifest: Map<string, UsageDashboardManifestEntry>
  blocks: Map<string, UsageDashboardReportBlock>
  blockTouchedAtMs: Map<string, number>
  state: UsageDashboardSyncReply['state']
  verifiedAtMs: number
  observedAtMs: number
  fromReplica: boolean
}

export type UsageDashboardSliceEntry = {
  readonly kind: 'v1' | 'legacy'
  readonly scope: UsageDashboardScope
  readonly provider: UsageDashboardProviderId
  readonly range: UsageDashboardRange
  readonly window: UsageDashboardBlockWindow
  readonly buckets: UsageDashboardBlockBucket[]
  readonly coverage: UsageDashboardSyncCoverage
  readonly asOfMs: number
  readonly observedAtMs: number
  readonly verifiedAtMs: number
  readonly fromReplica: boolean
  readonly combinedCacheReadWrite: boolean
  lastAccessedAtMs: number
}

export type LegacyProviderMeta = {
  readonly asOfMs: number
  readonly dayKey: string
  readonly observedAtMs: number
  readonly verifiedAtMs: number
}

export type CachedLegacySnapshotGroup = {
  readonly snapshots: LegacyUsageSnapshots
  readonly requestedProviders: Set<LegacyUsageProviderId>
  readonly providerMeta: Partial<Record<LegacyUsageProviderId, LegacyProviderMeta>>
  readonly asOfMs: number
  readonly observedAtMs: number
  readonly verifiedAtMs: number
  readonly fetchSeq: number
  lastAccessedAtMs: number
}

export type CachedV1ResponseEntry = {
  readonly response: UsageDashboardQueryResponse
  readonly scope: UsageDashboardScope
  readonly range: UsageDashboardRange
  readonly providerCoverage: 'all' | UsageDashboardProviderId
  readonly asOfMs: number
  readonly observedAtMs: number
  readonly verifiedAtMs: number
  readonly fetchSeq: number
  lastAccessedAtMs: number
}

export type CachedStaticNotice = {
  readonly kind: 'host-unsupported' | 'local-backend-unavailable'
  readonly rangeScope: 'all' | UsageDashboardRange
  readonly atMs: number
  readonly capabilityKey: string
}

export type UsageDashboardHostEntry = {
  readonly hostId: string
  readonly kind: 'local' | 'remote'
  binding: UsageDashboardReplicaHostBinding | null
  bindingKey: string | null
  sessionEpoch: string | null
  admissionKey: string | null
  pairingRevision?: number
  runtimeId?: string
  protocol: UsageDashboardProtocolKind | null
  protocolGen: number
  liveDataInstalled: boolean
  fetchSeq: number
  lastLiveFetchSeq: number
  v2InstallSeq: number
  lastAppliedV2FetchSeq: number
  v2: UsageDashboardV2HostData | null
  v1Responses: Map<string, CachedV1ResponseEntry>
  slices: Map<string, UsageDashboardSliceEntry>
  legacySnapshots: Map<string, CachedLegacySnapshotGroup>
  replicaHydrated: boolean
  hydrating: boolean
  inFlightTasks: Map<string, symbol>
  activeVerifyId: string | null
  freshness: UsageDashboardHostFreshness
  lastError: {
    readonly message: string
    readonly atMs: number
    readonly notices?: readonly UsageDashboardNotice[]
  } | null
  staticNotice: CachedStaticNotice | null
  requestGen: number
  dataVersion: number
  lastAccessedAtMs: number
  estimatedBytes: number
}

export type HostCatalogContext = {
  readonly environments: readonly UsageDashboardEnvironmentDescriptor[]
  readonly runtimeEnvironments: readonly PublicKnownRuntimeEnvironment[]
  readonly runtimeStatuses: RuntimeStatuses | undefined
  readonly activeOrcaProfileId: string | null
  readonly orcaProfileAuthStatus: OrcaProfileAuthStatus | null
  readonly isWebClient: boolean
}

export type UsageDashboardSelectionParams = {
  readonly envFilter: UsageDashboardEnvFilter
  readonly providerFilter: UsageDashboardProviderFilter
  readonly range: UsageDashboardRange
  readonly scope: UsageDashboardScope
}

export type ReplicaActionOutcome = {
  readonly ok: boolean
  readonly reason?: UsageDashboardReplicaErrorReason
}

export type UsageDashboardViewSnapshot = {
  readonly data: UsageDashboardQueryResponse | null
  readonly hasData: boolean
  readonly notices: readonly UsageDashboardNotice[]
  readonly degraded: UsageDashboardDegradedFlags
  readonly pendingHostLabels: readonly string[]
  readonly isLoading: boolean
  readonly isRefreshing: boolean
  readonly isValidating: boolean
  readonly isBuilding: boolean
  readonly coveredHostCount: number
  readonly totalTargetHostCount: number
  readonly oldestVerifiedAtMs: number | null
  readonly oldestObservedAtMs: number | null
  readonly latestObservedAtMs: number | null
  readonly isPartialCoverage: boolean
  readonly isStale: boolean
  readonly isStaleWindow: boolean
  readonly allScopeAdmitted: boolean
  readonly cacheClearing: boolean
  readonly cacheCleared: boolean
  readonly cacheClearFailed: boolean
  readonly externalScopeRevoked: boolean
  readonly externalScopeRevoking: boolean
  readonly externalScopeRevokeFailed: boolean
  readonly failedHostIds: readonly string[]
  readonly nowMs: number
}

export function blockKey(scope: UsageDashboardScope, provider: UsageDashboardProviderId): string {
  return `${scope}:${provider}`
}

export function sliceKey(
  scope: UsageDashboardScope,
  range: UsageDashboardRange,
  provider: UsageDashboardProviderId
): string {
  return `${scope}:${range}:${provider}`
}

export function scopeRangeKey(scope: UsageDashboardScope, range: UsageDashboardRange): string {
  return `${scope}:${range}`
}

export function v1ResponseKey(
  scope: UsageDashboardScope,
  range: UsageDashboardRange,
  providerCoverage: 'all' | UsageDashboardProviderId
): string {
  return `${scope}:${range}:${providerCoverage}`
}

export function isV1OnlyClientDeps(
  deps: UsageDashboardClientDeps | UsageDashboardControllerDeps
): boolean {
  return !('syncLocalDashboard' in deps) && !('checkRemoteCapabilitiesV2' in deps)
}
