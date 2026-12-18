import { vi } from 'vitest'
import type { PublicKnownRuntimeEnvironment } from '../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { RuntimeEnvironmentStatus } from '../../../../../shared/remote-runtime/host-status/runtime-host-status'
import type { RuntimeStatus } from '../../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import type { UsageDashboardSyncRequest } from '../../../../../shared/usage-dashboard/sync-types'
import type { UsageDashboardClientDeps } from '../usage-dashboard-client'
import type {
  UsageDashboardQueryRequest,
  UsageDashboardQueryResponse
} from '../usage-dashboard-contract'
import { UsageDashboardDataController } from './controller'
import type { UsageDashboardControllerDeps } from './types'
import {
  FIXED_TEST_NOW_MS,
  makeHostBlocksForScopes,
  makeV2SyncReply
} from './usage-dashboard-test-fixtures'

export function makeDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

export function installModalWindowApiMock(): void {
  Object.defineProperty(window, 'api', {
    configurable: true,
    writable: true,
    value: {
      runtimeEnvironments: {
        subscribe: vi.fn(async () => ({ unsubscribe: () => undefined })),
        call: vi.fn(async () => ({
          ok: true,
          result: {
            claude: {
              accounts: [],
              activeAccountId: null,
              activeAccountIdsByRuntime: { host: null, wsl: {} }
            },
            codex: {
              accounts: [],
              activeAccountId: null,
              activeAccountIdsByRuntime: { host: null, wsl: {} }
            },
            rateLimits: null
          }
        }))
      }
    }
  })
}

export function makeModalResponse(
  request: UsageDashboardQueryRequest,
  tokens: number,
  costUsd = 10,
  unpriced = false
): UsageDashboardQueryResponse {
  const cost = unpriced ? 0 : costUsd
  const model = unpriced ? 'muse-ember-1.1' : 'gpt-6.3-astra'
  return {
    schemaVersion: 1,
    generatedAtMs: request.nowMs ?? Date.UTC(2026, 11, 15, 7, 0, 0),
    range: request.range,
    scope: request.scope,
    granularity: request.range === '24h' ? 'hour' : 'day',
    totalSessionCount: 3,
    totals: {
      uncachedInputTokens: tokens,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      totalProcessedTokens: tokens,
      costUsd: cost,
      cacheSavingsUsd: 0,
      hasUnpricedModels: unpriced
    },
    providers: [
      {
        provider: 'codex',
        sessionCount: 3,
        uncachedInputTokens: tokens,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        totalProcessedTokens: tokens,
        costUsd: cost,
        cacheSavingsUsd: 0,
        hasUnpricedModels: unpriced
      }
    ],
    series: [
      {
        bucketKey: request.range === '24h' ? '2026-12-15T15' : '2026-12-15',
        bucketStartMs: Date.UTC(2026, 11, 15, 7, 0, 0),
        byProvider: { codex: { tokens, costUsd: cost, cacheSavingsUsd: 0 } },
        totalTokens: tokens,
        totalCostUsd: cost
      }
    ],
    models: [
      {
        provider: 'codex',
        model,
        rawModels: [model],
        sessionCount: 3,
        uncachedInputTokens: tokens,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        totalProcessedTokens: tokens,
        costUsd: cost,
        cacheSavingsUsd: 0,
        unpriced
      }
    ],
    diagnostics: {
      zstFilesScanned: 0,
      zstFilesSkipped: 0,
      corruptFilesSkipped: 0,
      scanDurationMs: 2
    }
  }
}

export function makeModalRemoteEnv(id: string, name: string): PublicKnownRuntimeEnvironment {
  return {
    id,
    name,
    createdAt: 1,
    updatedAt: 1,
    pairingRevision: 1,
    lastUsedAt: null,
    runtimeId: `rt-${id}`,
    endpoints: [
      { id: `ws-${id}`, kind: 'websocket', label: 'WebSocket', endpoint: 'wss://example.test' }
    ],
    preferredEndpointId: `ws-${id}`
  }
}

function makeModalRuntimeStatus(runtimeId: string): RuntimeStatus {
  return {
    runtimeId,
    rendererGraphEpoch: 1,
    graphStatus: 'ready',
    authoritativeWindowId: 1,
    liveTabCount: 0,
    liveLeafCount: 0
  }
}

export function makeModalConnectedStatus(envId: string): RuntimeEnvironmentStatus {
  const status = makeModalRuntimeStatus(`rt-${envId}`)
  return {
    checkedAt: 1,
    status,
    snapshot: {
      environmentId: envId,
      pairingRevision: 1,
      sequence: 1,
      checkedAt: 1,
      status,
      verification: 'verified',
      transport: 'ready'
    }
  }
}

export function makeModalConnectingStatus(envId: string): RuntimeEnvironmentStatus {
  return {
    checkedAt: 1,
    status: null,
    snapshot: {
      environmentId: envId,
      pairingRevision: 1,
      sequence: 1,
      checkedAt: 1,
      status: null,
      verification: 'checking',
      transport: 'connecting'
    }
  }
}

export function makeModalClientDeps(
  overrides: Partial<UsageDashboardClientDeps>
): UsageDashboardClientDeps {
  return {
    queryLocalDashboard: vi.fn(async () => null),
    queryLocalLegacy: vi.fn(async () => ({})),
    checkRemoteCapabilities: vi.fn(async () => ({
      supportsDashboard: true,
      supportsLegacyAnalytics: true
    })),
    queryRemoteDashboard: vi.fn(async (_id, req) => makeModalResponse(req, 500_000)),
    queryRemoteLegacy: vi.fn(async () => ({})),
    ...overrides
  }
}

export function createLimitsLeaseModalHarness() {
  const subCounts: Record<string, number> = {}
  const unsubCounts: Record<string, number> = {}
  const activeSubs = new Set<string>()
  const blocks = makeHostBlocksForScopes({
    scopes: ['orca'],
    baseTokensPerProvider: 100_000,
    versionPrefix: 'v'
  })
  let usageRpcCalls = 0
  const clearCacheSpy = vi.fn(async () => ({
    ok: true as const,
    value: { clearedBlocks: 1, clearedHosts: 1 }
  }))
  const deps: UsageDashboardControllerDeps = {
    ...makeModalClientDeps({}),
    checkRemoteCapabilitiesV2: vi.fn(async () => ({
      supportsSyncV2: true,
      supportsDashboard: true,
      supportsLegacyAnalytics: true
    })),
    syncLocalDashboard: vi.fn(async (_req: UsageDashboardSyncRequest) => {
      usageRpcCalls += 1
      return makeV2SyncReply({ epoch: 'ep-loc', revision: 1, blocks, state: 'reset' })
    }),
    syncRemoteDashboard: vi.fn(async (envId: string) => {
      usageRpcCalls += 1
      return makeV2SyncReply({ epoch: `ep-${envId}`, revision: 1, blocks, state: 'reset' })
    }),
    clearReplicaCache: clearCacheSpy,
    now: () => FIXED_TEST_NOW_MS
  }
  const controller = new UsageDashboardDataController(deps, {
    initialAllScopeAdmitted: false,
    limitsAdapter: {
      read: () => null,
      subscribe: (envId: string) => {
        subCounts[envId] = (subCounts[envId] ?? 0) + 1
        activeSubs.add(envId)
        return () => {
          unsubCounts[envId] = (unsubCounts[envId] ?? 0) + 1
          activeSubs.delete(envId)
        }
      }
    }
  })
  return {
    controller,
    subCounts,
    unsubCounts,
    activeSubs,
    clearCacheSpy,
    getUsageRpcCalls: () => usageRpcCalls
  }
}
