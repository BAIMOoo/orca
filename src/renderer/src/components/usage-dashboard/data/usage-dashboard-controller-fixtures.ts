import { vi } from 'vitest'
import type { OrcaProfileAuthStatus } from '../../../../../shared/orca-profiles/orca-profiles'
import type { PublicKnownRuntimeEnvironment } from '../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { UsageDashboardSyncRequest } from '../../../../../shared/usage-dashboard/sync-types'
import { buildUsageDashboardEnvironments } from '../usage-dashboard-environments'
import type {
  UsageDashboardQueryRequest,
  UsageDashboardQueryResponse
} from '../usage-dashboard-contract'
import type {
  HostCatalogContext,
  RemoteSyncCallOptions,
  UsageDashboardControllerDeps
} from './types'
import { makeModalClientDeps, makeModalResponse } from './usage-dashboard-modal-fixtures'
import {
  FIXED_TEST_NOW_MS,
  makeHostBlocksForScopes,
  makeReportBlock,
  makeV2SyncReply,
  makeVerifiedRuntimeStatus
} from './usage-dashboard-test-fixtures'

export function makeLocalAuthStatus(profileId = 'profile-main'): OrcaProfileAuthStatus {
  return {
    activeProfileId: profileId,
    configured: true,
    state: 'local',
    persistence: 'none'
  }
}

export function makeControllerCatalogContext(
  remotes: readonly PublicKnownRuntimeEnvironment[],
  options?: {
    readonly activeOrcaProfileId?: string | null
    readonly orcaProfileAuthStatus?: OrcaProfileAuthStatus | null
    readonly isWebClient?: boolean
  }
): HostCatalogContext {
  const profileId =
    options?.activeOrcaProfileId !== undefined ? options.activeOrcaProfileId : 'profile-main'
  const authStatus =
    options && 'orcaProfileAuthStatus' in options
      ? (options.orcaProfileAuthStatus ?? null)
      : makeLocalAuthStatus(profileId ?? 'profile-main')
  const isWebClient = options?.isWebClient ?? false
  const runtimeStatuses = new Map(
    remotes.map((r) => [r.id, makeVerifiedRuntimeStatus(r.id, r.pairingRevision)])
  )
  return {
    environments: buildUsageDashboardEnvironments({
      runtimeEnvironments: remotes,
      runtimeStatuses,
      isWebClient,
      localLabel: 'Local',
      remoteLabels: remotes.map((r) => r.name)
    }),
    runtimeEnvironments: remotes,
    runtimeStatuses,
    activeOrcaProfileId: profileId,
    orcaProfileAuthStatus: authStatus,
    isWebClient
  }
}

export function createControllerTestHarness() {
  let nowMs = FIXED_TEST_NOW_MS
  let remoteMode: 'v1' | 'v2' = 'v1'
  let syncDisabled = false
  let localRev = 1
  const ipcLog: string[] = []
  const evictCalls: { profileId: string; hostIdentity: string }[] = []
  const clearCalls: { profileId: string }[] = []
  const admitCalls: { target: string; hostIdentity?: string; admitted: boolean }[] = []
  const verifyIds: string[] = []
  const remoteSyncOptions: (RemoteSyncCallOptions | undefined)[] = []
  const baseBlock = makeReportBlock({
    scope: 'orca',
    provider: 'codex',
    version: 'v1',
    baseTokens: 1000
  })

  const makeV1Resp = (req: UsageDashboardQueryRequest): UsageDashboardQueryResponse => ({
    ...makeModalResponse(req, 1000, 5),
    generatedAtMs: nowMs,
    series: baseBlock.hours24.map((b) => ({
      bucketKey: b.bucketKey,
      bucketStartMs: b.bucketStartMs,
      byProvider: {
        codex: { tokens: b.tokens, costUsd: b.costUsd, cacheSavingsUsd: b.cacheSavingsUsd }
      },
      totalTokens: b.tokens,
      totalCostUsd: b.costUsd
    }))
  })

  const syncLocalSpy = vi.fn(async (req: UsageDashboardSyncRequest) => {
    const blocks = makeHostBlocksForScopes({
      scopes: req.scopes,
      baseTokensPerProvider: 1000,
      versionPrefix: 'loc',
      asOfMs: nowMs
    })
    if (req.action === 'verify') {
      if (req.verifyId) {
        verifyIds.push(req.verifyId)
      }
      localRev += 1
      const updatedCodex = makeReportBlock({
        scope: 'orca',
        provider: 'codex',
        version: 'loc-orca-codex-v2',
        baseTokens: 1500,
        asOfMs: nowMs
      })
      const nextBlocks = blocks.map((b) =>
        b.scope === 'orca' && b.provider === 'codex' ? updatedCodex : b
      )
      return makeV2SyncReply({
        epoch: 'loc-ep',
        revision: localRev,
        blocks: nextBlocks,
        replace: [updatedCodex],
        state: 'patch',
        asOfMs: nowMs,
        job: { id: req.verifyId ?? 'v', state: 'complete', retryAfterMs: 0 }
      })
    }
    if (req.known && req.known.epoch === 'loc-ep' && req.known.revision === localRev) {
      const knownKeys = new Set(req.known.blocks.map((kb) => `${kb.scope}:${kb.provider}`))
      const missing = blocks.filter((b) => !knownKeys.has(`${b.scope}:${b.provider}`))
      return makeV2SyncReply({
        epoch: 'loc-ep',
        revision: localRev,
        blocks,
        replace: missing,
        state: missing.length > 0 ? 'patch' : 'unchanged',
        asOfMs: nowMs
      })
    }
    return makeV2SyncReply({ epoch: 'loc-ep', revision: localRev, blocks, asOfMs: nowMs })
  })
  const queryLocalSpy = vi.fn(async (req: UsageDashboardQueryRequest) => makeV1Resp(req))
  const syncRemoteSpy = vi.fn(
    async (envId: string, req: UsageDashboardSyncRequest, options?: RemoteSyncCallOptions) => {
      remoteSyncOptions.push(options)
      return makeV2SyncReply({
        epoch: `${envId}-ep`,
        revision: 1,
        blocks: makeHostBlocksForScopes({
          scopes: req.scopes,
          baseTokensPerProvider: 2000,
          versionPrefix: envId,
          asOfMs: nowMs
        }),
        asOfMs: nowMs
      })
    }
  )

  const deps: UsageDashboardControllerDeps = {
    ...makeModalClientDeps({}),
    now: () => nowMs,
    isSyncV2Disabled: () => syncDisabled,
    syncLocalDashboard: syncLocalSpy,
    queryLocalDashboard: queryLocalSpy,
    syncRemoteDashboard: syncRemoteSpy,
    queryRemoteDashboard: async (_envId, req) => makeV1Resp(req),
    checkRemoteCapabilities: async () => ({
      supportsDashboard: true,
      supportsLegacyAnalytics: false
    }),
    checkRemoteCapabilitiesV2: async () => ({
      supportsSyncV2: remoteMode === 'v2',
      supportsDashboard: true,
      supportsLegacyAnalytics: false
    }),
    readReplicas: async () => {
      throw new Error('transient IPC error')
    },
    writeReplica: async (req) => {
      ipcLog.push(
        `write:${req.binding.hostIdentity}:${req.replica.kind}:${req.replica.kind === 'v2' ? req.replica.block.scope : req.replica.scope}`
      )
      return { ok: true, value: { evictedBlocks: 0 } }
    },
    evictReplicaHost: async (req) => {
      ipcLog.push(`evict:${req.hostIdentity}`)
      evictCalls.push({ profileId: req.profileId, hostIdentity: req.hostIdentity })
      return { ok: true, value: { clearedBlocks: 0, clearedHosts: 1 } }
    },
    clearReplicaCache: async (req) => {
      clearCalls.push({ profileId: req.profileId })
      return { ok: true, value: { clearedBlocks: 0, clearedHosts: 0 } }
    },
    setAllScopeAdmitted: async (req) => {
      const hostIdentity = req.target === 'replica' ? req.binding.hostIdentity : undefined
      ipcLog.push(`admit:${req.target}:${hostIdentity ?? 'local'}:${req.admitted ? '1' : '0'}`)
      admitCalls.push({ target: req.target, hostIdentity, admitted: req.admitted })
      return { ok: true, value: null }
    }
  }
  return {
    deps,
    ipcLog,
    evictCalls,
    clearCalls,
    admitCalls,
    verifyIds,
    remoteSyncOptions,
    syncLocalSpy,
    syncRemoteSpy,
    queryLocalSpy,
    setRemoteMode: (m: 'v1' | 'v2') => {
      remoteMode = m
    },
    setSyncDisabled: (d: boolean) => {
      syncDisabled = d
    },
    advanceMs: (delta: number) => {
      nowMs += delta
    }
  }
}

export function makeUnverifiedAuthStatuses(): readonly (OrcaProfileAuthStatus | null)[] {
  const cloud = { cloudProfileId: 'cp-1', userId: 'u-1', email: 'a@b.test', linkedAt: 100 }
  return [
    null,
    {
      activeProfileId: 'profile-main',
      configured: false,
      state: 'unconfigured',
      persistence: 'none'
    },
    {
      activeProfileId: 'profile-main',
      configured: true,
      state: 'connected',
      persistence: 'memory-only',
      cloud
    },
    {
      activeProfileId: 'profile-main',
      configured: true,
      state: 'local',
      persistence: 'none',
      credentialError: 'Keychain locked'
    },
    {
      activeProfileId: 'profile-main',
      configured: true,
      state: 'connected',
      persistence: 'encrypted',
      cloud,
      managedGate: {
        managed: true,
        blocked: true,
        reason: 'sign-in-required',
        offlineGraceHours: 72,
        source: 'macos-mdm'
      }
    }
  ]
}

export function makeEncryptedCloudAuthStatus(profileId = 'profile-main'): OrcaProfileAuthStatus {
  return {
    activeProfileId: profileId,
    configured: true,
    state: 'connected',
    persistence: 'encrypted',
    cloud: { cloudProfileId: 'cp-1', userId: 'u-1', email: 'a@b.test', linkedAt: 100 }
  }
}

export function makeReconnectRequiredAuthStatus(profileId = 'profile-main'): OrcaProfileAuthStatus {
  return {
    activeProfileId: profileId,
    configured: true,
    state: 'reconnect-required',
    persistence: 'none'
  }
}

export async function flushControllerMicrotasks(): Promise<void> {
  for (let i = 0; i < 64; i += 1) {
    await Promise.resolve()
  }
}
