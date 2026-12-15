// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import type { PublicKnownRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { RuntimeEnvironmentStatus } from '../../../../shared/remote-runtime/host-status/runtime-host-status'
import type { RuntimeStatus } from '../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import type { CodexUsageSnapshot } from '../../../../shared/agent-usage/analytics/codex-usage-types'
import type { UsageDashboardClientDeps } from './usage-dashboard-client'
import type {
  UsageDashboardQueryRequest,
  UsageDashboardQueryResponse
} from './usage-dashboard-contract'
import { useUsageDashboardStore } from './usage-dashboard-store'
import UsageDashboardModal from './UsageDashboardModal'

function makeDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function makeResponse(
  request: UsageDashboardQueryRequest,
  tokens: number,
  costUsd = 10,
  unpriced = false
): UsageDashboardQueryResponse {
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
      costUsd: unpriced ? 0 : costUsd,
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
        costUsd: unpriced ? 0 : costUsd,
        cacheSavingsUsd: 0,
        hasUnpricedModels: unpriced
      }
    ],
    series: [
      {
        bucketKey: request.range === '24h' ? '2026-12-15T15' : '2026-12-15',
        bucketStartMs: Date.UTC(2026, 11, 15, 7, 0, 0),
        byProvider: { codex: { tokens, costUsd: unpriced ? 0 : costUsd, cacheSavingsUsd: 0 } },
        totalTokens: tokens,
        totalCostUsd: unpriced ? 0 : costUsd
      }
    ],
    models: [
      {
        provider: 'codex',
        model: unpriced ? 'muse-ember-1.1' : 'gpt-6.3-astra',
        rawModels: [unpriced ? 'muse-ember-1.1' : 'gpt-6.3-astra'],
        sessionCount: 3,
        uncachedInputTokens: tokens,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        totalProcessedTokens: tokens,
        costUsd: unpriced ? 0 : costUsd,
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

function makeRemoteEnv(id: string, name: string): PublicKnownRuntimeEnvironment {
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

function makeRuntimeStatus(runtimeId: string): RuntimeStatus {
  return {
    runtimeId,
    rendererGraphEpoch: 1,
    graphStatus: 'ready',
    authoritativeWindowId: 1,
    liveTabCount: 0,
    liveLeafCount: 0
  }
}

function makeConnectedStatus(envId: string): RuntimeEnvironmentStatus {
  const status = makeRuntimeStatus(`rt-${envId}`)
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

function makeConnectingStatus(envId: string): RuntimeEnvironmentStatus {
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

describe('UsageDashboardModal', () => {
  const prevEnvs = useAppStore.getState().runtimeEnvironments
  const prevStatuses = useAppStore.getState().runtimeStatusByEnvironmentId
  const prevRefreshRateLimits = useAppStore.getState().refreshRateLimits
  const prevWindowApi: unknown = Reflect.get(window, 'api')

  beforeEach(() => {
    window.localStorage.clear()
    useUsageDashboardStore.getState().resetForTests()
    useAppStore.setState({
      runtimeEnvironments: [],
      runtimeStatusByEnvironmentId: new Map()
    })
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
  })

  afterEach(() => {
    cleanup()
    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: prevWindowApi
    })
    useAppStore.setState({
      runtimeEnvironments: prevEnvs,
      runtimeStatusByEnvironmentId: prevStatuses,
      refreshRateLimits: prevRefreshRateLimits
    })
  })

  it('streams fast local host and never displays stale filter data', async () => {
    const slowRemoteDeferred = makeDeferred<UsageDashboardQueryResponse>()
    const nextScopeDeferred = makeDeferred<UsageDashboardQueryResponse>()

    const statuses = new Map<string, RuntimeEnvironmentStatus>([
      ['env-slow', makeConnectedStatus('env-slow')],
      ['env-checking', makeConnectingStatus('env-checking')]
    ])
    useAppStore.setState({
      runtimeEnvironments: [
        makeRemoteEnv('env-slow', 'Slow Mac'),
        makeRemoteEnv('env-checking', 'Checking Box')
      ],
      runtimeStatusByEnvironmentId: statuses
    })

    const queryRemoteDashboard = vi.fn((envId: string, req: UsageDashboardQueryRequest) => {
      if (req.scope === 'all') {
        return nextScopeDeferred.promise
      }
      if (envId === 'env-slow') {
        return slowRemoteDeferred.promise
      }
      throw new Error(`Unexpected remote query for ${envId}`)
    })

    const deps: UsageDashboardClientDeps = {
      queryLocalDashboard: vi.fn((req) =>
        req.scope === 'all'
          ? nextScopeDeferred.promise
          : Promise.resolve(makeResponse(req, 2_000_000))
      ),
      queryLocalLegacy: vi.fn(async () => ({})),
      checkRemoteCapabilities: vi.fn(async () => ({
        supportsDashboard: true,
        supportsLegacyAnalytics: true
      })),
      queryRemoteDashboard,
      queryRemoteLegacy: vi.fn(async () => ({}))
    }

    useUsageDashboardStore.getState().openDashboard({ envFilter: 'all' })
    render(
      <TooltipProvider>
        <UsageDashboardModal clientDeps={deps} isWebClientOverride={false} />
      </TooltipProvider>
    )

    // B6: Fast local result renders immediately while slow remote is still pending; checking remote is skipped with notice.
    await waitFor(() => {
      expect(screen.getByTestId('usage-hero-total').textContent).toBe('2.00M')
    })
    expect(screen.getByTestId('usage-pending-hosts-notice').textContent).toContain('Slow Mac')
    expect(screen.getByText(/Checking Box is still connecting/)).toBeTruthy()
    expect(queryRemoteDashboard).toHaveBeenCalledTimes(1)

    // Resolving slow remote merges into total and clears pending banner.
    await act(async () => {
      slowRemoteDeferred.resolve(makeResponse({ range: '24h', scope: 'orca' }, 3_000_000))
    })
    await waitFor(() => {
      expect(screen.getByTestId('usage-hero-total').textContent).toBe('5.00M')
    })
    expect(screen.queryByTestId('usage-pending-hosts-notice')).toBeNull()

    // B5: Switching scope immediately clears stale 'orca' data into a loading state until 'all' resolves.
    fireEvent.click(screen.getByRole('radio', { name: 'All sessions' }))
    expect(screen.getByTestId('usage-dashboard-loading')).toBeTruthy()
    expect(screen.queryByTestId('usage-hero-total')).toBeNull()

    await act(async () => {
      nextScopeDeferred.resolve(makeResponse({ range: '24h', scope: 'all' }, 9_000_000))
    })
    await waitFor(() => {
      expect(screen.getByTestId('usage-hero-total').textContent).toBe('18.0M')
    })
  })

  it('isolates loading state across modes consumes one-shot refresh and falls back stale envFilter', async () => {
    const localDeferred = makeDeferred<UsageDashboardQueryResponse>()
    const localRequests: UsageDashboardQueryRequest[] = []
    const refreshLocalLimits = vi.fn(async () => undefined)
    useAppStore.setState({
      runtimeEnvironments: [makeRemoteEnv('env-mac', 'Mac Mini')],
      runtimeStatusByEnvironmentId: new Map<string, RuntimeEnvironmentStatus>([
        ['env-mac', makeConnectedStatus('env-mac')]
      ]),
      refreshRateLimits: refreshLocalLimits
    })

    let firstQuery = true
    const deps: UsageDashboardClientDeps = {
      queryLocalDashboard: vi.fn((req) => {
        localRequests.push(req)
        if (firstQuery) {
          firstQuery = false
          return localDeferred.promise
        }
        return Promise.resolve(makeResponse(req, 1_000_000, 0, true))
      }),
      queryLocalLegacy: vi.fn(async () => ({})),
      checkRemoteCapabilities: vi.fn(async () => ({
        supportsDashboard: true,
        supportsLegacyAnalytics: true
      })),
      queryRemoteDashboard: vi.fn(async (_id, req) => makeResponse(req, 500_000)),
      queryRemoteLegacy: vi.fn(async () => ({}))
    }

    // B9: Stale envFilter that no longer exists in environments falls back to 'all'.
    useUsageDashboardStore.getState().openDashboard({ envFilter: 'env-removed' })
    render(
      <TooltipProvider>
        <UsageDashboardModal clientDeps={deps} isWebClientOverride={false} />
      </TooltipProvider>
    )

    await waitFor(() => {
      expect(useUsageDashboardStore.getState().envFilter).toBe('all')
    })

    // B7: Switching to Limits while 24h usage query is still in flight must NOT leave Refresh disabled.
    fireEvent.click(screen.getByRole('radio', { name: 'Limits' }))
    const refreshBtn = screen.getByRole('button', { name: 'Refresh usage data' })
    expect(refreshBtn.hasAttribute('disabled')).toBe(false)

    // Selecting only remote in Limits and refreshing must never call local refreshRateLimits.
    act(() => {
      useUsageDashboardStore.getState().setEnvFilter('env-mac')
    })
    fireEvent.click(refreshBtn)
    expect(refreshLocalLimits).not.toHaveBeenCalled()

    // Switch back to Tokens on local, complete query, click Refresh once, then change range -> no forceRefresh leak.
    act(() => {
      useUsageDashboardStore.getState().setEnvFilter('local')
      useUsageDashboardStore.getState().setMode('tokens')
    })
    await waitFor(() => {
      expect(screen.getByTestId('usage-hero-total').textContent).toBe('1.00M')
    })
    // B11: Unpriced model renders explicit US$0.00 in English locale.
    expect(within(screen.getByTestId('usage-details-table-wrap')).getByText('US$0.00')).toBeTruthy()

    const countBeforeRefresh = localRequests.length
    fireEvent.click(screen.getByRole('button', { name: 'Refresh usage data' }))
    await waitFor(() => {
      expect(localRequests.length).toBeGreaterThan(countBeforeRefresh)
    })
    expect(localRequests.at(-1)?.forceRefresh).toBe(true)

    const countBeforeRange = localRequests.length
    fireEvent.click(screen.getByRole('radio', { name: '7d' }))
    await waitFor(() => {
      expect(localRequests.length).toBeGreaterThan(countBeforeRange)
    })
    expect(localRequests.at(-1)?.forceRefresh).toBe(false)
  })

  it('marks daily cost and cache savings unavailable for legacy-only 7d cost view', async () => {
    const legacyCodex: CodexUsageSnapshot = {
      scanState: {
        enabled: true,
        isScanning: false,
        lastScanStartedAt: 1000,
        lastScanCompletedAt: 2000,
        lastScanError: null,
        hasAnyCodexData: true
      },
      summary: {
        scope: 'orca',
        range: '7d',
        sessions: 2,
        events: 2,
        inputTokens: 1000,
        cachedInputTokens: 200,
        outputTokens: 300,
        reasoningOutputTokens: 50,
        totalTokens: 1300,
        estimatedCostUsd: 4.5,
        hasUnpricedModels: false,
        topModel: 'gpt-6.3-astra',
        topProject: 'orca',
        hasAnyCodexData: true
      },
      daily: [
        {
          day: '2026-12-15',
          inputTokens: 1000,
          cachedInputTokens: 200,
          outputTokens: 300,
          reasoningOutputTokens: 50,
          totalTokens: 1300
        }
      ],
      modelBreakdown: [
        {
          key: 'gpt-6.3-astra',
          label: 'gpt-6.3-astra',
          sessions: 2,
          events: 2,
          inputTokens: 1000,
          cachedInputTokens: 200,
          outputTokens: 300,
          reasoningOutputTokens: 50,
          totalTokens: 1300,
          estimatedCostUsd: 4.5,
          hasInferredPricing: false
        }
      ],
      projectBreakdown: [],
      recentSessions: []
    }

    const deps: UsageDashboardClientDeps = {
      queryLocalDashboard: vi.fn(async () => null),
      queryLocalLegacy: vi.fn(async () => ({ codex: legacyCodex })),
      checkRemoteCapabilities: vi.fn(async () => ({
        supportsDashboard: false,
        supportsLegacyAnalytics: true
      })),
      queryRemoteDashboard: vi.fn(),
      queryRemoteLegacy: vi.fn(async () => ({}))
    }

    useUsageDashboardStore
      .getState()
      .openDashboard({ envFilter: 'local', range: '7d', mode: 'cost' })
    render(
      <TooltipProvider>
        <UsageDashboardModal clientDeps={deps} isWebClientOverride={false} />
      </TooltipProvider>
    )

    await waitFor(() => {
      expect(screen.getByTestId('usage-hero-total').textContent).toBe('US$4.50')
    })
    expect(screen.getByTestId('usage-chart-legacy-cost-unavailable')).toBeTruthy()
    expect(screen.getByTestId('usage-cache-savings-value').textContent).toBe('—')
  })
})
