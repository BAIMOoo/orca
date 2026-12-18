// @vitest-environment happy-dom
/**
 * Performance contract for Item 112 (Usage Dashboard v2):
 * Guarantees deterministic operation-count invariants without flaky wall-clock assertions:
 * 1) Cold restart renders verified replica totals (2.50M) while ALL live RPCs remain unresolved.
 * 2) Hot switches across ranges/scopes/hosts/providers/modes/tabs incur 0 historical business RPCs.
 * 3) Close/reopen modal cycles incur 0 historical business RPCs.
 * 4) Usage <-> Limits round-trips incur 0 stream reconnects, 0 usage RPCs, and 0 leaked streams on close.
 */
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
import { makeLocalAuthStatus } from './usage-dashboard-controller-fixtures'
import {
  FIXED_TEST_NOW_MS,
  makeHostBlocksForScopes,
  makeV2ReplicasFromBlocks,
  makeV2SyncReply,
  makeVerifiedRemoteEnv,
  makeVerifiedRuntimeStatus
} from './usage-dashboard-test-fixtures'

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 12; index += 1) {
    await Promise.resolve()
  }
}

describe('UsageDashboard deterministic performance contracts', () => {
  const prevEnvs = useAppStore.getState().runtimeEnvironments
  const prevStatuses = useAppStore.getState().runtimeStatusByEnvironmentId
  const prevProfile = useAppStore.getState().activeOrcaProfileId
  const prevAuth = useAppStore.getState().orcaProfileAuthStatus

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
      activeOrcaProfileId: prevProfile,
      orcaProfileAuthStatus: prevAuth
    })
    vi.useRealTimers()
  })

  it('enforces-zero-rpc-replica-first-paint-and-limits-lease', async () => {
    const fastRemote = makeVerifiedRemoteEnv('env-fast', 'Mac Mini', {
      fingerprint: '112233445566'
    })
    const slowRemote = makeVerifiedRemoteEnv('env-slow', 'Slow Box', {
      fingerprint: '665544332211'
    })
    useAppStore.setState({
      runtimeEnvironments: [fastRemote, slowRemote],
      runtimeStatusByEnvironmentId: new Map([
        [fastRemote.id, makeVerifiedRuntimeStatus(fastRemote.id)],
        [slowRemote.id, makeVerifiedRuntimeStatus(slowRemote.id)]
      ]),
      activeOrcaProfileId: 'perf-profile',
      orcaProfileAuthStatus: makeLocalAuthStatus('perf-profile')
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

    const admittedKeys = [
      'perf-profile::local-host',
      'perf-profile::fp-112233445566',
      'perf-profile::fp-665544332211'
    ]

    // 1. Cold restart: ALL live RPCs hang indefinitely; ONLY readReplicas resolves -> renders exact 2.50M.
    const neverReply = new Promise<UsageDashboardSyncReply>(() => undefined)
    let restartReplicaReads = 0
    const hangingLiveDeps: UsageDashboardControllerDeps = {
      queryLocalDashboard: vi.fn(() => new Promise<never>(() => undefined)),
      queryLocalLegacy: vi.fn(() => new Promise<never>(() => undefined)),
      checkRemoteCapabilities: vi.fn(async () => ({
        supportsDashboard: true,
        supportsLegacyAnalytics: true
      })),
      checkRemoteCapabilitiesV2: vi.fn(async () => ({
        supportsSyncV2: true,
        supportsDashboard: true,
        supportsLegacyAnalytics: true
      })),
      queryRemoteDashboard: vi.fn(() => new Promise<never>(() => undefined)),
      queryRemoteLegacy: vi.fn(() => new Promise<never>(() => undefined)),
      syncLocalDashboard: vi.fn(() => neverReply),
      syncRemoteDashboard: vi.fn(() => neverReply),
      readReplicas: vi.fn(async ({ binding }) => {
        restartReplicaReads += 1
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
    }
    const coldController = new UsageDashboardDataController(hangingLiveDeps, {
      initialAdmittedHostKeys: admittedKeys
    })
    useUsageDashboardStore
      .getState()
      .openDashboard({ envFilter: 'all', range: '24h', mode: 'tokens' })
    const coldView = render(
      <TooltipProvider>
        <UsageDashboardModal controller={coldController} isWebClientOverride={false} />
      </TooltipProvider>
    )
    await waitFor(() => {
      expect(screen.getByTestId('usage-hero-total').textContent).toBe('2.50M')
    })
    expect(restartReplicaReads).toBe(3)
    expect(screen.getByTestId('usage-pending-hosts-notice').textContent).toContain('Slow Box')
    expect(screen.getByTestId('usage-dashboard-coverage-status').textContent).toContain('2/3')
    coldView.unmount()
    coldController.dispose()

    // 2. Live warm controller: hot switches (24 steps), close/reopen (10 cycles), and Limits lease round-trip.
    let businessRpcCount = 0
    const subCounts: Record<string, number> = {}
    const unsubCounts: Record<string, number> = {}
    const activeSubs = new Set<string>()
    const warmDeps: UsageDashboardControllerDeps = {
      ...hangingLiveDeps,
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
        const source = envId === fastRemote.id ? fastBlocks : slowBlocks
        const blocks = source.filter((b) => req.scopes.includes(b.scope))
        return makeV2SyncReply({
          epoch: `ep-${envId}`,
          revision: 1,
          blocks,
          state: req.known ? 'unchanged' : 'reset',
          replace: req.known ? [] : blocks
        })
      })
    }
    const controller = new UsageDashboardDataController(warmDeps, {
      initialAdmittedHostKeys: admittedKeys,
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
    useUsageDashboardStore
      .getState()
      .openDashboard({ envFilter: 'all', range: '24h', mode: 'tokens' })
    const warmView = render(
      <TooltipProvider>
        <UsageDashboardModal controller={controller} isWebClientOverride={false} />
      </TooltipProvider>
    )
    await waitFor(() => {
      expect(screen.getByTestId('usage-hero-total').textContent).toBe('3.00M')
    })
    await flushMicrotasks()

    const rpcBeforeHot = businessRpcCount
    const switchCases: readonly { trigger: () => void; expectedHero?: string }[] = [
      {
        trigger: () => fireEvent.click(screen.getByRole('radio', { name: '7d' })),
        expectedHero: '6.00M'
      },
      {
        trigger: () => fireEvent.click(screen.getByRole('radio', { name: '30d' })),
        expectedHero: '9.00M'
      },
      {
        trigger: () => fireEvent.click(screen.getByRole('radio', { name: '90d' })),
        expectedHero: '12.0M'
      },
      {
        trigger: () => fireEvent.click(screen.getByRole('radio', { name: '24h' })),
        expectedHero: '3.00M'
      },
      {
        trigger: () => fireEvent.click(screen.getByRole('radio', { name: 'All sessions' })),
        expectedHero: '6.00M'
      },
      {
        trigger: () => fireEvent.click(screen.getByRole('radio', { name: '7d' })),
        expectedHero: '12.0M'
      },
      {
        trigger: () => fireEvent.click(screen.getByRole('radio', { name: '30d' })),
        expectedHero: '18.0M'
      },
      {
        trigger: () => fireEvent.click(screen.getByRole('radio', { name: '90d' })),
        expectedHero: '24.0M'
      },
      {
        trigger: () => fireEvent.click(screen.getByRole('radio', { name: 'Orca only' })),
        expectedHero: '12.0M'
      },
      {
        trigger: () => fireEvent.click(screen.getByRole('radio', { name: '24h' })),
        expectedHero: '3.00M'
      },
      {
        trigger: () => fireEvent.click(screen.getByRole('radio', { name: 'Cost' })),
        expectedHero: 'US$75.00'
      },
      {
        trigger: () => fireEvent.click(screen.getByRole('radio', { name: 'Tokens' })),
        expectedHero: '3.00M'
      },
      { trigger: () => fireEvent.click(screen.getByRole('radio', { name: 'Hour' })) },
      { trigger: () => fireEvent.click(screen.getByRole('radio', { name: 'Model' })) },
      {
        trigger: () => act(() => useUsageDashboardStore.getState().setEnvFilter('local')),
        expectedHero: '1.00M'
      },
      {
        trigger: () => act(() => useUsageDashboardStore.getState().setEnvFilter(fastRemote.id)),
        expectedHero: '1.50M'
      },
      {
        trigger: () => act(() => useUsageDashboardStore.getState().setEnvFilter('all')),
        expectedHero: '3.00M'
      },
      {
        trigger: () => act(() => useUsageDashboardStore.getState().setProviderFilter('codex')),
        expectedHero: '600K'
      },
      {
        trigger: () => act(() => useUsageDashboardStore.getState().setProviderFilter('claude')),
        expectedHero: '600K'
      },
      {
        trigger: () =>
          act(() => useUsageDashboardStore.getState().setProviderFilter('antigravity')),
        expectedHero: '600K'
      },
      {
        trigger: () => act(() => useUsageDashboardStore.getState().setProviderFilter('all')),
        expectedHero: '3.00M'
      },
      {
        trigger: () => fireEvent.click(screen.getByRole('radio', { name: '7d' })),
        expectedHero: '6.00M'
      },
      { trigger: () => fireEvent.click(screen.getByRole('radio', { name: 'Day' })) },
      {
        trigger: () => fireEvent.click(screen.getByRole('radio', { name: '24h' })),
        expectedHero: '3.00M'
      }
    ]
    for (const step of switchCases) {
      step.trigger()
      await flushMicrotasks()
      if (step.expectedHero) {
        expect(screen.getByTestId('usage-hero-total').textContent).toBe(step.expectedHero)
      }
    }
    expect(businessRpcCount - rpcBeforeHot).toBe(0)

    // 3. Limits lease round-trip: 0 stream reconnects and 0 historical usage RPCs.
    const rpcBeforeLimits = businessRpcCount
    fireEvent.click(screen.getByRole('radio', { name: 'Limits' }))
    await flushMicrotasks()
    fireEvent.click(screen.getByRole('radio', { name: 'Tokens' }))
    await flushMicrotasks()
    fireEvent.click(screen.getByRole('radio', { name: 'Limits' }))
    await flushMicrotasks()
    fireEvent.click(screen.getByRole('radio', { name: 'Tokens' }))
    await flushMicrotasks()
    expect(subCounts).toEqual({ 'env-fast': 1, 'env-slow': 1 })
    expect(unsubCounts).toEqual({})
    expect(businessRpcCount - rpcBeforeLimits).toBe(0)
    warmView.unmount()

    // 4. Close & Reopen Modal (10 cycles): 0 historical business RPCs & 0 leaked Limits streams.
    const rpcBeforeReopen = businessRpcCount
    for (let index = 0; index < 10; index += 1) {
      act(() => useUsageDashboardStore.getState().closeDashboard())
      await flushMicrotasks()
      expect(activeSubs.size).toBe(0)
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
      await flushMicrotasks()
      expect(screen.getByTestId('usage-hero-total').textContent).toBe('3.00M')
      mounted.unmount()
    }
    expect(businessRpcCount - rpcBeforeReopen).toBe(0)
    controller.dispose()
  })
})
