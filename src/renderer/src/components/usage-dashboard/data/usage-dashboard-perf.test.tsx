// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import type {
  UsageDashboardSyncReply,
  UsageDashboardSyncRequest
} from '../../../../../shared/usage-dashboard/sync-types'
import { useUsageDashboardStore } from '../usage-dashboard-store'
import UsageDashboardModal from '../UsageDashboardModal'
import { UsageDashboardDataController } from './controller'
import type { UsageDashboardControllerDeps } from './types'
import {
  FIXED_TEST_NOW_MS,
  makeHostBlocksForScopes,
  makeV2ReplicasFromBlocks,
  makeV2SyncReply,
  makeVerifiedRemoteEnv,
  makeVerifiedRuntimeStatus
} from './usage-dashboard-test-fixtures'

function percentile(samples: readonly number[], p: number): number {
  const sorted = [...samples].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[index] ?? 0
}

describe('UsageDashboard quantitative latency and zero-RPC contracts', () => {
  const prevEnvs = useAppStore.getState().runtimeEnvironments
  const prevStatuses = useAppStore.getState().runtimeStatusByEnvironmentId
  const prevProfile = useAppStore.getState().activeOrcaProfileId

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(FIXED_TEST_NOW_MS)
    window.localStorage.clear()
    useUsageDashboardStore.getState().resetForTests()
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState({
      runtimeEnvironments: prevEnvs,
      runtimeStatusByEnvironmentId: prevStatuses,
      activeOrcaProfileId: prevProfile
    })
    vi.useRealTimers()
  })

  it('meets-quantitative-latency-and-zero-rpc-contracts', async () => {
    // Fixed 3-host fixture: local v2 (large model tables) + fast remote v2 + slow remote (2000ms delayed).
    const fastRemote = makeVerifiedRemoteEnv('env-fast', 'Mac Mini', {
      fingerprint: '112233445566'
    })
    const slowRemote = makeVerifiedRemoteEnv('env-slow', 'Slow Box', {
      fingerprint: '665544332211'
    })
    const statuses = new Map([
      [fastRemote.id, makeVerifiedRuntimeStatus(fastRemote.id)],
      [slowRemote.id, makeVerifiedRuntimeStatus(slowRemote.id)]
    ])
    useAppStore.setState({
      runtimeEnvironments: [fastRemote, slowRemote],
      runtimeStatusByEnvironmentId: statuses,
      activeOrcaProfileId: 'perf-profile'
    })

    const localBlocks = makeHostBlocksForScopes({
      scopes: ['orca', 'all'],
      baseTokensPerProvider: 200_000,
      versionPrefix: 'loc',
      extraModelCount: 14
    })
    const fastBlocks = makeHostBlocksForScopes({
      scopes: ['orca', 'all'],
      baseTokensPerProvider: 300_000,
      versionPrefix: 'fast',
      extraModelCount: 14
    })
    const slowBlocks = makeHostBlocksForScopes({
      scopes: ['orca', 'all'],
      baseTokensPerProvider: 100_000,
      versionPrefix: 'slow',
      extraModelCount: 8
    })

    let businessRpcCount = 0
    const makeLiveDeps = (
      slowDeferred?: Promise<UsageDashboardSyncReply>
    ): UsageDashboardControllerDeps => ({
      queryLocalDashboard: vi.fn(async () => {
        businessRpcCount += 1
        return null
      }),
      queryLocalLegacy: vi.fn(async () => {
        businessRpcCount += 1
        return {}
      }),
      checkRemoteCapabilities: vi.fn(async () => ({
        supportsDashboard: true,
        supportsLegacyAnalytics: true
      })),
      checkRemoteCapabilitiesV2: vi.fn(async () => ({
        supportsSyncV2: true,
        supportsDashboard: true,
        supportsLegacyAnalytics: true
      })),
      queryRemoteDashboard: vi.fn(async () => {
        businessRpcCount += 1
        throw new Error('Unexpected v1 fallback')
      }),
      queryRemoteLegacy: vi.fn(async () => {
        businessRpcCount += 1
        return {}
      }),
      syncLocalDashboard: vi.fn(async (req: UsageDashboardSyncRequest) => {
        businessRpcCount += 1
        const blocks = localBlocks.filter((b) => req.scopes.includes(b.scope))
        return makeV2SyncReply({
          epoch: 'ep-local',
          revision: 1,
          blocks,
          state: req.known ? 'unchanged' : 'reset',
          replace: req.known ? [] : blocks
        })
      }),
      syncRemoteDashboard: vi.fn(async (envId: string, req: UsageDashboardSyncRequest) => {
        businessRpcCount += 1
        if (envId === slowRemote.id && slowDeferred) {
          return slowDeferred
        }
        const source = envId === fastRemote.id ? fastBlocks : slowBlocks
        const blocks = source.filter((b) => req.scopes.includes(b.scope))
        return makeV2SyncReply({
          epoch: `ep-${envId}`,
          revision: 1,
          blocks,
          state: req.known ? 'unchanged' : 'reset',
          replace: req.known ? [] : blocks
        })
      }),
      readReplicas: vi.fn(async ({ binding }) => {
        if (binding.hostIdentity === 'local-host') {
          return { ok: true as const, value: makeV2ReplicasFromBlocks('ep-local', 1, localBlocks) }
        }
        if (binding.hostIdentity === 'fp-112233445566') {
          return {
            ok: true as const,
            value: makeV2ReplicasFromBlocks('ep-env-fast', 1, fastBlocks)
          }
        }
        return { ok: true as const, value: [] }
      }),
      writeReplica: vi.fn(async () => ({ ok: true as const, value: { evictedBlocks: 0 } })),
      evictReplicaHost: vi.fn(async () => ({
        ok: true as const,
        value: { clearedBlocks: 0, clearedHosts: 0 }
      })),
      clearReplicaCache: vi.fn(async () => ({
        ok: true as const,
        value: { clearedBlocks: 0, clearedHosts: 0 }
      })),
      setAllScopeAdmitted: vi.fn(async () => ({ ok: true as const, value: null })),
      now: () => FIXED_TEST_NOW_MS,
      isSyncV2Disabled: () => false
    })

    // Initial cold populate with all 3 hosts covered across both 'orca' and 'all' scopes.
    const controller = new UsageDashboardDataController(makeLiveDeps(), {
      initialAllScopeAdmitted: true
    })
    useUsageDashboardStore
      .getState()
      .openDashboard({ envFilter: 'all', range: '24h', mode: 'tokens' })
    const view = render(
      <TooltipProvider>
        <UsageDashboardModal controller={controller} isWebClientOverride={false} />
      </TooltipProvider>
    )
    // 5 providers * (200K + 300K + 100K) = 3.00M
    await waitFor(() => {
      expect(screen.getByTestId('usage-hero-total').textContent).toBe('3.00M')
    })

    // (a) Hot switches across 4 ranges x 2 scopes x hosts x providers x cost/tokens x model/time (>= 24 samples).
    const rpcBeforeHot = businessRpcCount
    const hotSwitchSamples: number[] = []
    const radioClick = (name: string) => () => {
      const target = screen.getByRole('radio', { name })
      return () => fireEvent.click(target)
    }
    const storeStep = (fn: () => void) => () => () => act(fn)
    const steps: (() => () => void)[] = [
      radioClick('7d'),
      radioClick('30d'),
      radioClick('90d'),
      radioClick('24h'),
      radioClick('All sessions'),
      radioClick('7d'),
      radioClick('30d'),
      radioClick('90d'),
      radioClick('Orca only'),
      radioClick('Cost'),
      radioClick('Tokens'),
      radioClick('Day'),
      radioClick('Model'),
      storeStep(() => useUsageDashboardStore.getState().setEnvFilter('local')),
      storeStep(() => useUsageDashboardStore.getState().setEnvFilter(fastRemote.id)),
      storeStep(() => useUsageDashboardStore.getState().setEnvFilter('all')),
      storeStep(() => useUsageDashboardStore.getState().setProviderFilter('codex')),
      storeStep(() => useUsageDashboardStore.getState().setProviderFilter('claude')),
      storeStep(() => useUsageDashboardStore.getState().setProviderFilter('antigravity')),
      storeStep(() => useUsageDashboardStore.getState().setProviderFilter('all')),
      radioClick('24h'),
      radioClick('Cost'),
      radioClick('Hour'),
      radioClick('Model')
    ]
    for (const prepareStep of steps) {
      const trigger = prepareStep()
      const started = performance.now()
      trigger()
      hotSwitchSamples.push(performance.now() - started)
    }
    const hotRpcDelta = businessRpcCount - rpcBeforeHot
    const hotP50 = percentile(hotSwitchSamples, 50)
    const hotP95 = percentile(hotSwitchSamples, 95)
    expect(hotRpcDelta).toBe(0)
    expect(hotP95).toBeLessThanOrEqual(50)

    view.unmount()

    // (b) Close & Reopen Modal (>= 10 samples): 0 historical RPC, effective first paint P95 <= 100ms.
    const rpcBeforeReopen = businessRpcCount
    const reopenSamples: number[] = []
    for (let index = 0; index < 10; index += 1) {
      act(() => useUsageDashboardStore.getState().closeDashboard())
      const started = performance.now()
      act(() =>
        useUsageDashboardStore
          .getState()
          .openDashboard({ envFilter: 'all', range: '24h', mode: 'tokens' })
      )
      const mounted = render(
        <TooltipProvider>
          <UsageDashboardModal controller={controller} isWebClientOverride={false} />
        </TooltipProvider>
      )
      expect(screen.getByTestId('usage-hero-total').textContent).toBe('3.00M')
      reopenSamples.push(performance.now() - started)
      mounted.unmount()
    }
    const reopenRpcDelta = businessRpcCount - rpcBeforeReopen
    const reopenP50 = percentile(reopenSamples, 50)
    const reopenP95 = percentile(reopenSamples, 95)
    expect(reopenRpcDelta).toBe(0)
    expect(reopenP95).toBeLessThanOrEqual(100)
    controller.dispose()

    // (c) Simulated cold restart: brand-new empty controller + verified replicas-v2.sqlite + slow remote pending 2000ms.
    const restartSamples: number[] = []
    for (let index = 0; index < 10; index += 1) {
      let resolveSlow!: (reply: UsageDashboardSyncReply) => void
      const slowPending = new Promise<UsageDashboardSyncReply>((resolve) => {
        resolveSlow = resolve
      })
      const coldController = new UsageDashboardDataController(makeLiveDeps(slowPending), {
        initialAllScopeAdmitted: true
      })
      act(() =>
        useUsageDashboardStore
          .getState()
          .openDashboard({ envFilter: 'all', range: '24h', mode: 'tokens' })
      )
      const started = performance.now()
      const mounted = render(
        <TooltipProvider>
          <UsageDashboardModal controller={coldController} isWebClientOverride={false} />
        </TooltipProvider>
      )
      // Must render exact non-zero replica sum (200K*5 + 300K*5 = 2.50M) while slow remote is still pending (never waiting 2000ms or faking 0).
      await waitFor(() => {
        expect(screen.getByTestId('usage-hero-total').textContent).toBe('2.50M')
      })
      restartSamples.push(performance.now() - started)
      expect(screen.getByTestId('usage-pending-hosts-notice').textContent).toContain('Slow Box')
      mounted.unmount()
      coldController.dispose()
      resolveSlow(
        makeV2SyncReply({
          epoch: 'ep-env-slow',
          revision: 1,
          blocks: slowBlocks,
          state: 'reset'
        })
      )
    }
    const restartP50 = percentile(restartSamples, 50)
    const restartP95 = percentile(restartSamples, 95)
    expect(restartP95).toBeLessThanOrEqual(200)

    console.info(
      `[wave3a-perf] hotSwitch P50=${hotP50.toFixed(2)}ms P95=${hotP95.toFixed(2)}ms (rpc=${hotRpcDelta}) | ` +
        `reopen P50=${reopenP50.toFixed(2)}ms P95=${reopenP95.toFixed(2)}ms (rpc=${reopenRpcDelta}) | ` +
        `restartReplica P50=${restartP50.toFixed(2)}ms P95=${restartP95.toFixed(2)}ms`
    )
  })
})
