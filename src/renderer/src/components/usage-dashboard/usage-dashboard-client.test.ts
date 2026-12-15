import { describe, expect, it, vi } from 'vitest'
import type { ClaudeUsageSnapshot } from '../../../../shared/agent-usage/analytics/claude-usage-types'
import type { CodexUsageSnapshot } from '../../../../shared/agent-usage/analytics/codex-usage-types'
import type { PublicKnownRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { RuntimeEnvironmentStatus } from '../../../../shared/remote-runtime/host-status/runtime-host-status'
import type { RuntimeStatus } from '../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import {
  buildUsageDashboardEnvironments,
  isUsageDashboardHostReachable,
  queryUsageDashboardAcrossEnvironments,
  type UsageDashboardClientDeps,
  type UsageDashboardEnvironmentDescriptor
} from './usage-dashboard-client'
import type { UsageDashboardQueryResponse } from './usage-dashboard-contract'
import { formatAxisTick, formatDashboardCurrency } from './usage-dashboard-format'
import { fetchLegacyHostSnapshots } from './usage-dashboard-legacy-fetch'
import {
  resolveUsageDashboardOpenOptionsForHostScope,
  useUsageDashboardStore
} from './usage-dashboard-store'

const NOW_MS = new Date(2026, 11, 15, 16, 0, 0, 0).getTime()

const ENVIRONMENTS: readonly UsageDashboardEnvironmentDescriptor[] = [
  { id: 'local', label: 'home-win10', kind: 'local', online: true },
  { id: 'env-mac', label: 'Mac Mini', kind: 'remote', online: true }
]

function makeLocalResponse(range: '24h' | '7d'): UsageDashboardQueryResponse {
  const bucketKey = range === '24h' ? '2026-12-15T15' : '2026-12-15'
  const bucketStartMs =
    range === '24h'
      ? new Date(2026, 11, 15, 15, 0, 0, 0).getTime()
      : new Date(2026, 11, 15, 0, 0, 0, 0).getTime()
  return {
    schemaVersion: 1,
    generatedAtMs: NOW_MS,
    range,
    scope: 'orca',
    granularity: range === '24h' ? 'hour' : 'day',
    totalSessionCount: 10,
    totals: {
      uncachedInputTokens: 5_000_000,
      cacheReadTokens: 90_000_000,
      cacheWriteTokens: 0,
      outputTokens: 1_000_000,
      reasoningTokens: 0,
      totalProcessedTokens: 96_000_000,
      costUsd: 30,
      cacheSavingsUsd: 200,
      hasUnpricedModels: false
    },
    providers: [
      {
        provider: 'antigravity',
        sessionCount: 10,
        uncachedInputTokens: 5_000_000,
        cacheReadTokens: 90_000_000,
        cacheWriteTokens: 0,
        outputTokens: 1_000_000,
        reasoningTokens: 0,
        totalProcessedTokens: 96_000_000,
        costUsd: 30,
        cacheSavingsUsd: 200,
        hasUnpricedModels: false
      }
    ],
    series: [
      {
        bucketKey,
        bucketStartMs,
        byProvider: {
          antigravity: { tokens: 96_000_000, costUsd: 30, cacheSavingsUsd: 200 }
        },
        totalTokens: 96_000_000,
        totalCostUsd: 30
      }
    ],
    models: [
      {
        provider: 'antigravity',
        model: 'gemini-4-neon',
        rawModels: ['gemini-4-neon-xhigh'],
        sessionCount: 10,
        uncachedInputTokens: 5_000_000,
        cacheReadTokens: 90_000_000,
        cacheWriteTokens: 0,
        outputTokens: 1_000_000,
        reasoningTokens: 0,
        totalProcessedTokens: 96_000_000,
        costUsd: 30,
        cacheSavingsUsd: 200,
        unpriced: false
      }
    ],
    diagnostics: {
      zstFilesScanned: 0,
      zstFilesSkipped: 0,
      corruptFilesSkipped: 0,
      scanDurationMs: 8
    }
  }
}

const LEGACY_CLAUDE_SNAPSHOT: ClaudeUsageSnapshot = {
  scanState: {
    enabled: true,
    isScanning: false,
    lastScanStartedAt: NOW_MS - 1000,
    lastScanCompletedAt: NOW_MS,
    lastScanError: null,
    hasAnyClaudeData: true
  },
  summary: {
    scope: 'orca',
    range: '7d',
    sessions: 6,
    turns: 42,
    zeroCacheReadTurns: 1,
    inputTokens: 2_000_000,
    outputTokens: 500_000,
    cacheReadTokens: 40_000_000,
    cacheWriteTokens: 1_500_000,
    cacheReuseRate: 0.95,
    estimatedCostUsd: 45,
    hasUnpricedModels: false,
    topModel: 'claude-opus-4-5',
    topProject: 'orca',
    hasAnyClaudeData: true
  },
  daily: [
    {
      day: '2026-12-15',
      inputTokens: 2_000_000,
      outputTokens: 500_000,
      cacheReadTokens: 40_000_000,
      cacheWriteTokens: 1_500_000
    }
  ],
  modelBreakdown: [
    {
      key: 'claude-opus-4-5',
      label: 'claude-opus-4-5',
      sessions: 6,
      turns: 42,
      inputTokens: 2_000_000,
      outputTokens: 500_000,
      cacheReadTokens: 40_000_000,
      cacheWriteTokens: 1_500_000,
      estimatedCostUsd: 45
    }
  ],
  projectBreakdown: [],
  recentSessions: []
}

const LEGACY_CODEX_SNAPSHOT: CodexUsageSnapshot = {
  scanState: {
    enabled: true,
    isScanning: false,
    lastScanStartedAt: NOW_MS - 1000,
    lastScanCompletedAt: NOW_MS,
    lastScanError: null,
    hasAnyCodexData: true
  },
  summary: {
    scope: 'orca',
    range: '7d',
    sessions: 4,
    events: 30,
    inputTokens: 12_000_000,
    cachedInputTokens: 10_000_000,
    outputTokens: 500_000,
    reasoningOutputTokens: 100_000,
    totalTokens: 12_500_000,
    estimatedCostUsd: 12,
    hasUnpricedModels: false,
    topModel: 'gpt-6.3-astra-xhigh',
    topProject: 'orca',
    hasAnyCodexData: true
  },
  daily: [
    {
      day: '2026-12-15',
      inputTokens: 12_000_000,
      cachedInputTokens: 10_000_000,
      outputTokens: 500_000,
      reasoningOutputTokens: 100_000,
      totalTokens: 12_500_000
    }
  ],
  modelBreakdown: [
    {
      key: 'gpt-6.3-astra-xhigh',
      label: 'gpt-6.3-astra-xhigh',
      sessions: 4,
      events: 30,
      inputTokens: 12_000_000,
      cachedInputTokens: 10_000_000,
      outputTokens: 500_000,
      reasoningOutputTokens: 100_000,
      totalTokens: 12_500_000,
      estimatedCostUsd: 12,
      hasInferredPricing: false
    }
  ],
  projectBreakdown: [],
  recentSessions: []
}

describe('usage-dashboard-client', () => {
  it('degrades legacy remotes gracefully on 24h and 7d', async () => {
    const queryRemoteDashboard = vi.fn()
    const queryRemoteLegacy = vi.fn(async () => ({
      claude: LEGACY_CLAUDE_SNAPSHOT,
      codex: LEGACY_CODEX_SNAPSHOT
    }))

    const deps: UsageDashboardClientDeps = {
      queryLocalDashboard: vi.fn(async (req) =>
        makeLocalResponse(req.range === '24h' ? '24h' : '7d')
      ),
      queryLocalLegacy: vi.fn(async () => ({})),
      checkRemoteCapabilities: vi.fn(async () => ({
        supportsDashboard: false,
        supportsLegacyAnalytics: true
      })),
      queryRemoteDashboard,
      queryRemoteLegacy
    }

    // 24h skips legacy remote with a lightweight notice while keeping local data intact.
    const res24h = await queryUsageDashboardAcrossEnvironments({
      envFilter: 'all',
      environments: ENVIRONMENTS,
      request: { range: '24h', scope: 'orca', provider: 'all', nowMs: NOW_MS },
      deps,
      isWebClient: false
    })
    expect(queryRemoteDashboard).not.toHaveBeenCalled()
    expect(queryRemoteLegacy).not.toHaveBeenCalled()
    expect(res24h.data.totals.totalProcessedTokens).toBe(96_000_000)
    expect(res24h.data.totalSessionCount).toBe(10)
    expect(res24h.notices).toEqual([
      { kind: 'legacy-24h-skipped', hostId: 'env-mac', hostLabel: 'Mac Mini' }
    ])

    // 7d falls back to legacy usage.call, normalizes token breakdowns & model names, and merges cleanly.
    const res7d = await queryUsageDashboardAcrossEnvironments({
      envFilter: 'all',
      environments: ENVIRONMENTS,
      request: { range: '7d', scope: 'orca', provider: 'all', nowMs: NOW_MS },
      deps,
      isWebClient: false
    })
    expect(queryRemoteLegacy).toHaveBeenCalledTimes(1)
    expect(res7d.notices).toEqual([
      { kind: 'legacy-degraded', hostId: 'env-mac', hostLabel: 'Mac Mini' }
    ])
    expect(res7d.degraded.dailyCostCoverage).toBe('partial')
    expect(res7d.degraded.cacheSavingsCoverage).toBe('partial')
    // 96M (local antigravity) + 44M (legacy claude) + 12.5M (legacy codex, uncached=2M+cached=10M+output=0.5M)
    expect(res7d.data.totals.totalProcessedTokens).toBe(152_500_000)
    expect(res7d.data.totals.uncachedInputTokens).toBe(5_000_000 + 2_000_000 + 2_000_000)
    expect(res7d.data.totals.cacheReadTokens).toBe(90_000_000 + 40_000_000 + 10_000_000)
    expect(res7d.data.totals.cacheWriteTokens).toBe(1_500_000)
    expect(res7d.data.totals.costUsd).toBe(30 + 45 + 12)
    expect(res7d.data.totalSessionCount).toBe(20)
    expect(res7d.data.models.map((m) => m.model).sort()).toEqual([
      'claude-opus-4-5',
      'gemini-4-neon',
      'gpt-6.3-astra'
    ])
    const dayBucket = res7d.data.series.find((b) => b.bucketKey === '2026-12-15')
    expect(dayBucket?.totalTokens).toBe(152_500_000)
    expect(dayBucket?.totalCostUsd).toBe(30)
    expect(dayBucket?.byProvider.claude?.tokens).toBe(44_000_000)
    expect(dayBucket?.byProvider.codex?.tokens).toBe(12_500_000)
  })

  it('keeps local data visible when a remote host query fails', async () => {
    const deps: UsageDashboardClientDeps = {
      queryLocalDashboard: vi.fn(async () => makeLocalResponse('24h')),
      queryLocalLegacy: vi.fn(async () => ({})),
      checkRemoteCapabilities: vi.fn(async () => {
        throw new Error('Request timed out')
      }),
      queryRemoteDashboard: vi.fn(),
      queryRemoteLegacy: vi.fn()
    }

    const result = await queryUsageDashboardAcrossEnvironments({
      envFilter: 'all',
      environments: ENVIRONMENTS,
      request: { range: '24h', scope: 'orca', provider: 'all', nowMs: NOW_MS },
      deps,
      isWebClient: false
    })

    expect(result.data.totals.totalProcessedTokens).toBe(96_000_000)
    expect(result.notices).toEqual([
      {
        kind: 'host-failed',
        hostId: 'env-mac',
        hostLabel: 'Mac Mini',
        detail: 'Request timed out'
      }
    ])
  })

  it('reports legacy failures disabled state and forwards explicit forceRefresh', async () => {
    const depsAllFailed: UsageDashboardClientDeps = {
      queryLocalDashboard: vi.fn(async () => null),
      queryLocalLegacy: vi.fn(async () => ({})),
      checkRemoteCapabilities: vi.fn(async () => ({
        supportsDashboard: false,
        supportsLegacyAnalytics: true
      })),
      queryRemoteDashboard: vi.fn(),
      queryRemoteLegacy: vi.fn(async () => ({
        errors: { codex: 'RPC failed' }
      }))
    }

    // All requested legacy providers failed -> host-failed, NEVER legacy-degraded.
    const failedRes = await queryUsageDashboardAcrossEnvironments({
      envFilter: 'env-mac',
      environments: ENVIRONMENTS,
      request: { range: '7d', scope: 'orca', provider: 'codex', nowMs: NOW_MS },
      deps: depsAllFailed,
      isWebClient: false
    })
    expect(failedRes.notices).toEqual([
      { kind: 'host-failed', hostId: 'env-mac', hostLabel: 'Mac Mini', detail: 'Codex: RPC failed' }
    ])

    // Legacy stats disabled (enabled=false) -> legacy-disabled, NEVER legacy-degraded.
    const disabledCodex: CodexUsageSnapshot = {
      ...LEGACY_CODEX_SNAPSHOT,
      scanState: { ...LEGACY_CODEX_SNAPSHOT.scanState, enabled: false }
    }
    const disabledRes = await queryUsageDashboardAcrossEnvironments({
      envFilter: 'env-mac',
      environments: ENVIRONMENTS,
      request: { range: '7d', scope: 'orca', provider: 'codex', nowMs: NOW_MS },
      deps: {
        ...depsAllFailed,
        queryRemoteLegacy: vi.fn(async () => ({ codex: disabledCodex }))
      },
      isWebClient: false
    })
    expect(disabledRes.notices).toEqual([
      { kind: 'legacy-disabled', hostId: 'env-mac', hostLabel: 'Mac Mini', detail: 'Codex' }
    ])

    // Partial failure keeps healthy provider and emits legacy-partial-failed alongside legacy-degraded.
    const partialRes = await queryUsageDashboardAcrossEnvironments({
      envFilter: 'env-mac',
      environments: ENVIRONMENTS,
      request: { range: '7d', scope: 'orca', provider: 'all', nowMs: NOW_MS },
      deps: {
        ...depsAllFailed,
        queryRemoteLegacy: vi.fn(async () => ({
          claude: LEGACY_CLAUDE_SNAPSHOT,
          errors: { codex: 'timeout' }
        }))
      },
      isWebClient: false
    })
    expect(partialRes.data.totals.totalProcessedTokens).toBe(44_000_000)
    expect(partialRes.notices.map((n) => n.kind)).toEqual([
      'legacy-degraded',
      'legacy-partial-failed'
    ])

    // Explicit forceRefresh invokes legacy refresh({ force: true }) before getSnapshot.
    const refreshSpy = vi.fn(async () => LEGACY_CODEX_SNAPSHOT.scanState)
    const getSnapshotSpy = vi.fn(async () => LEGACY_CODEX_SNAPSHOT)
    vi.stubGlobal('window', {
      api: {
        codexUsage: { refresh: refreshSpy, getSnapshot: getSnapshotSpy }
      }
    })
    try {
      const snap = await fetchLegacyHostSnapshots(
        { kind: 'local' },
        { range: '7d', scope: 'orca', provider: 'codex', forceRefresh: true },
        5_000
      )
      expect(refreshSpy).toHaveBeenCalledWith({ force: true })
      expect(getSnapshotSpy).toHaveBeenCalledTimes(1)
      expect(snap.codex?.summary.totalTokens).toBe(12_500_000)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('avoids double counting in web client and resets local host from status bar', async () => {
    const pairedEnv: PublicKnownRuntimeEnvironment = {
      id: 'env-paired',
      name: 'Paired Host',
      createdAt: 1,
      updatedAt: 1,
      pairingRevision: 1,
      lastUsedAt: null,
      runtimeId: 'rt-paired',
      endpoints: [
        { id: 'ws-paired', kind: 'websocket', label: 'WebSocket', endpoint: 'wss://paired.test' }
      ],
      preferredEndpointId: 'ws-paired'
    }

    const pairedStatus: RuntimeStatus = {
      runtimeId: 'rt-paired',
      rendererGraphEpoch: 1,
      graphStatus: 'ready',
      authoritativeWindowId: 1,
      liveTabCount: 0,
      liveLeafCount: 0
    }
    const pairedStatusEntry: RuntimeEnvironmentStatus = {
      checkedAt: 1,
      status: pairedStatus,
      snapshot: {
        environmentId: 'env-paired',
        pairingRevision: 1,
        sequence: 1,
        checkedAt: 1,
        status: pairedStatus,
        verification: 'verified',
        transport: 'ready'
      }
    }

    // Web client omits synthetic local host from environment list.
    const webEnvs = buildUsageDashboardEnvironments({
      isWebClient: true,
      localLabel: 'This computer',
      runtimeEnvironments: [pairedEnv],
      remoteLabels: ['Paired Host'],
      runtimeStatuses: new Map<string, RuntimeEnvironmentStatus>([
        ['env-paired', pairedStatusEntry]
      ])
    })
    expect(webEnvs.map((e) => e.id)).toEqual(['env-paired'])

    // Even if a synthetic local descriptor is passed in web mode, only the paired remote is queried once.
    const queryLocalDashboard = vi.fn(async () => makeLocalResponse('7d'))
    const queryLocalLegacy = vi.fn(async () => ({ claude: LEGACY_CLAUDE_SNAPSHOT }))
    const queryRemoteDashboard = vi.fn(async () => makeLocalResponse('7d'))
    const res = await queryUsageDashboardAcrossEnvironments({
      envFilter: 'all',
      environments: [
        { id: 'local', label: 'This computer', kind: 'local', online: true },
        ...webEnvs
      ],
      request: { range: '7d', scope: 'orca', provider: 'all', nowMs: NOW_MS },
      deps: {
        queryLocalDashboard,
        queryLocalLegacy,
        checkRemoteCapabilities: vi.fn(async () => ({
          supportsDashboard: true,
          supportsLegacyAnalytics: true
        })),
        queryRemoteDashboard,
        queryRemoteLegacy: vi.fn(async () => ({}))
      },
      isWebClient: true
    })
    expect(queryLocalDashboard).not.toHaveBeenCalled()
    expect(queryLocalLegacy).not.toHaveBeenCalled()
    expect(queryRemoteDashboard).toHaveBeenCalledTimes(1)
    expect(res.data.totals.totalProcessedTokens).toBe(96_000_000)

    // Status bar entry from remote then back to local explicitly resets envFilter to 'local'.
    useUsageDashboardStore.getState().resetForTests()
    useUsageDashboardStore.getState().openDashboard(
      resolveUsageDashboardOpenOptionsForHostScope({
        kind: 'environment',
        environmentId: 'env-paired'
      })
    )
    expect(useUsageDashboardStore.getState().envFilter).toBe('env-paired')
    useUsageDashboardStore.getState().closeDashboard()

    useUsageDashboardStore
      .getState()
      .openDashboard(resolveUsageDashboardOpenOptionsForHostScope({ kind: 'local' }))
    expect(useUsageDashboardStore.getState().envFilter).toBe('local')

    // B11: Currency formatting includes explicit US$ prefix in both en-US and zh-CN.
    expect(formatDashboardCurrency(0, 'en-US')).toBe('US$0.00')
    expect(formatDashboardCurrency(0, 'zh-CN')).toBe('US$0.00')
    expect(formatDashboardCurrency(138.4, 'en-US')).toBe('US$138.40')
    expect(formatAxisTick(0.01, true)).toBe('$0.01')
    expect(formatAxisTick(0.02, true)).toBe('$0.02')
  })

  it('treats workspace-window-closed as reachable and short-circuits disconnected explicit host', async () => {
    const makeEnv = (id: string, name: string): PublicKnownRuntimeEnvironment => ({
      id,
      name,
      createdAt: 1,
      updatedAt: 1,
      pairingRevision: 1,
      lastUsedAt: null,
      runtimeId: `rt-${id}`,
      endpoints: [
        { id: `ws-${id}`, kind: 'websocket', label: 'WebSocket', endpoint: 'wss://paired.test' }
      ],
      preferredEndpointId: `ws-${id}`
    })

    const windowClosedStatus: RuntimeStatus = {
      runtimeId: 'rt-env-closed-win',
      rendererGraphEpoch: 1,
      graphStatus: 'unavailable',
      desktopWindowStatus: 'openable',
      authoritativeWindowId: null,
      liveTabCount: 0,
      liveLeafCount: 0
    }
    const windowClosedEntry: RuntimeEnvironmentStatus = {
      checkedAt: 1,
      status: windowClosedStatus,
      snapshot: {
        environmentId: 'env-closed-win',
        pairingRevision: 1,
        sequence: 1,
        checkedAt: 1,
        status: windowClosedStatus,
        verification: 'verified',
        transport: 'ready'
      }
    }
    const disconnectedEntry: RuntimeEnvironmentStatus = {
      checkedAt: 1,
      status: null,
      snapshot: {
        environmentId: 'env-offline',
        pairingRevision: 1,
        sequence: 1,
        checkedAt: 1,
        status: null,
        verification: 'blocked',
        transport: 'disconnected'
      }
    }

    const builtEnvs = buildUsageDashboardEnvironments({
      isWebClient: false,
      localLabel: 'Local',
      runtimeEnvironments: [
        makeEnv('env-closed-win', 'Closed Window Mac'),
        makeEnv('env-offline', 'Offline Box')
      ],
      remoteLabels: ['Closed Window Mac', 'Offline Box'],
      runtimeStatuses: new Map<string, RuntimeEnvironmentStatus>([
        ['env-closed-win', windowClosedEntry],
        ['env-offline', disconnectedEntry]
      ])
    })

    const closedWinDesc = builtEnvs.find((e) => e.id === 'env-closed-win')
    const offlineDesc = builtEnvs.find((e) => e.id === 'env-offline')
    expect(closedWinDesc?.connectionState).toBe('workspace-window-closed')
    expect(closedWinDesc?.online).toBe(true)
    expect(closedWinDesc ? isUsageDashboardHostReachable(closedWinDesc) : false).toBe(true)
    expect(offlineDesc?.connectionState).toBe('disconnected')
    expect(offlineDesc?.online).toBe(false)
    expect(offlineDesc ? isUsageDashboardHostReachable(offlineDesc) : true).toBe(false)

    const checkRemoteCapabilities = vi.fn(async () => ({
      supportsDashboard: true,
      supportsLegacyAnalytics: true
    }))
    const queryRemoteDashboard = vi.fn(async () => makeLocalResponse('24h'))
    const queryRemoteLegacy = vi.fn(async () => ({}))
    const deps: UsageDashboardClientDeps = {
      queryLocalDashboard: vi.fn(async () => makeLocalResponse('24h')),
      queryLocalLegacy: vi.fn(async () => ({})),
      checkRemoteCapabilities,
      queryRemoteDashboard,
      queryRemoteLegacy
    }

    // N1: 'all' queries local + workspace-window-closed host A, while skipping disconnected host B.
    const allRes = await queryUsageDashboardAcrossEnvironments({
      envFilter: 'all',
      environments: builtEnvs,
      request: { range: '24h', scope: 'orca', provider: 'all', nowMs: NOW_MS },
      deps,
      isWebClient: false
    })
    expect(allRes.queriedHostCount).toBe(2)
    expect(checkRemoteCapabilities).toHaveBeenCalledTimes(1)
    expect(checkRemoteCapabilities).toHaveBeenCalledWith('env-closed-win')
    expect(queryRemoteDashboard).toHaveBeenCalledTimes(1)
    expect(allRes.data.totals.totalProcessedTokens).toBe(192_000_000)

    // B6: Explicitly selecting disconnected host B short-circuits with host-offline and zero RPC calls.
    checkRemoteCapabilities.mockClear()
    queryRemoteDashboard.mockClear()
    const offlineRes = await queryUsageDashboardAcrossEnvironments({
      envFilter: 'env-offline',
      environments: builtEnvs,
      request: { range: '24h', scope: 'orca', provider: 'all', nowMs: NOW_MS },
      deps,
      isWebClient: false
    })
    expect(offlineRes.queriedHostCount).toBe(0)
    expect(checkRemoteCapabilities).not.toHaveBeenCalled()
    expect(queryRemoteDashboard).not.toHaveBeenCalled()
    expect(queryRemoteLegacy).not.toHaveBeenCalled()
    expect(offlineRes.notices).toEqual([
      { kind: 'host-offline', hostId: 'env-offline', hostLabel: 'Offline Box' }
    ])

    // B3: Legacy refresh({ force: true }) returning lastScanError while preserving historical cache surfaces refresh failure.
    const staleCodex: CodexUsageSnapshot = {
      ...LEGACY_CODEX_SNAPSHOT,
      scanState: {
        ...LEGACY_CODEX_SNAPSHOT.scanState,
        lastScanCompletedAt: NOW_MS - 7_200_000,
        lastScanError: 'EACCES temporary read failure'
      }
    }
    const refreshSpy = vi.fn(async () => staleCodex.scanState)
    const getSnapshotSpy = vi.fn(async () => staleCodex)
    vi.stubGlobal('window', {
      api: { codexUsage: { refresh: refreshSpy, getSnapshot: getSnapshotSpy } }
    })
    try {
      const fetched = await fetchLegacyHostSnapshots(
        { kind: 'local' },
        { range: '7d', scope: 'orca', provider: 'codex', forceRefresh: true },
        5_000
      )
      expect(fetched.refreshErrors?.codex).toBe('EACCES temporary read failure')
      expect(fetched.codex?.summary.totalTokens).toBe(12_500_000)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
