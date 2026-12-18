// @vitest-environment happy-dom
import type { ComponentProps } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import type { RuntimeEnvironmentStatus } from '../../../../shared/remote-runtime/host-status/runtime-host-status'
import type {
  UsageDashboardQueryRequest,
  UsageDashboardQueryResponse
} from './usage-dashboard-contract'
import { useUsageDashboardStore } from './usage-dashboard-store'
import UsageDashboardModal from './UsageDashboardModal'
import {
  makeLegacyCodexSnapshot,
  MODERN_ANTIGRAVITY_7D_RESPONSE
} from './data/usage-dashboard-legacy-fixtures'
import {
  createLimitsLeaseModalHarness,
  installModalWindowApiMock,
  makeDeferred,
  makeModalClientDeps,
  makeModalConnectedStatus,
  makeModalConnectingStatus,
  makeModalRemoteEnv,
  makeModalResponse
} from './data/usage-dashboard-modal-fixtures'
import {
  makeVerifiedRemoteEnv,
  makeVerifiedRuntimeStatus
} from './data/usage-dashboard-test-fixtures'

describe('UsageDashboardModal', () => {
  const prevEnvs = useAppStore.getState().runtimeEnvironments
  const prevStatuses = useAppStore.getState().runtimeStatusByEnvironmentId
  const prevRefreshRateLimits = useAppStore.getState().refreshRateLimits
  const prevWindowApi: unknown = Reflect.get(window, 'api')

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(new Date(2026, 11, 15, 15, 0, 0, 0))
    window.localStorage.clear()
    useUsageDashboardStore.getState().resetForTests()
    useAppStore.setState({ runtimeEnvironments: [], runtimeStatusByEnvironmentId: new Map() })
    installModalWindowApiMock()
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
    vi.useRealTimers()
  })

  const renderModal = (props: ComponentProps<typeof UsageDashboardModal>) =>
    render(
      <TooltipProvider>
        <UsageDashboardModal isWebClientOverride={false} {...props} />
      </TooltipProvider>
    )

  it('streams fast local host and never displays stale filter data', async () => {
    const slowRemoteDeferred = makeDeferred<UsageDashboardQueryResponse>()
    const nextScopeDeferred = makeDeferred<UsageDashboardQueryResponse>()
    useAppStore.setState({
      runtimeEnvironments: [
        makeModalRemoteEnv('env-slow', 'Slow Mac'),
        makeModalRemoteEnv('env-checking', 'Checking Box')
      ],
      runtimeStatusByEnvironmentId: new Map<string, RuntimeEnvironmentStatus>([
        ['env-slow', makeModalConnectedStatus('env-slow')],
        ['env-checking', makeModalConnectingStatus('env-checking')]
      ])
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
    const deps = makeModalClientDeps({
      queryLocalDashboard: vi.fn((req) =>
        req.scope === 'all'
          ? nextScopeDeferred.promise
          : Promise.resolve(makeModalResponse(req, 2_000_000))
      ),
      queryRemoteDashboard
    })

    useUsageDashboardStore.getState().openDashboard({ envFilter: 'all' })
    renderModal({ clientDeps: deps })

    await waitFor(() => expect(screen.getByTestId('usage-hero-total').textContent).toBe('2.00M'))
    expect(screen.getByTestId('usage-pending-hosts-notice').textContent).toContain('Slow Mac')
    expect(screen.getByText(/Checking Box is still connecting/)).toBeTruthy()
    expect(queryRemoteDashboard).toHaveBeenCalledTimes(1)

    await act(async () => {
      slowRemoteDeferred.resolve(makeModalResponse({ range: '24h', scope: 'orca' }, 3_000_000))
    })
    await waitFor(() => expect(screen.getByTestId('usage-hero-total').textContent).toBe('5.00M'))
    expect(screen.queryByTestId('usage-pending-hosts-notice')).toBeNull()

    fireEvent.click(screen.getByRole('radio', { name: 'All sessions' }))
    expect(screen.getByTestId('usage-dashboard-loading')).toBeTruthy()
    expect(screen.queryByTestId('usage-hero-total')).toBeNull()

    await act(async () => {
      nextScopeDeferred.resolve(makeModalResponse({ range: '24h', scope: 'all' }, 9_000_000))
    })
    await waitFor(() => expect(screen.getByTestId('usage-hero-total').textContent).toBe('18.0M'))
  })

  it('isolates loading state across modes consumes one-shot refresh and falls back stale envFilter', async () => {
    const localDeferred = makeDeferred<UsageDashboardQueryResponse>()
    const localRequests: UsageDashboardQueryRequest[] = []
    const refreshLocalLimits = vi.fn(async () => undefined)
    useAppStore.setState({
      runtimeEnvironments: [makeModalRemoteEnv('env-mac', 'Mac Mini')],
      runtimeStatusByEnvironmentId: new Map<string, RuntimeEnvironmentStatus>([
        ['env-mac', makeModalConnectedStatus('env-mac')]
      ]),
      refreshRateLimits: refreshLocalLimits
    })

    let firstQuery = true
    const deps = makeModalClientDeps({
      queryLocalDashboard: vi.fn((req) => {
        localRequests.push(req)
        if (firstQuery) {
          firstQuery = false
          return localDeferred.promise
        }
        return Promise.resolve(makeModalResponse(req, 1_000_000, 0, true))
      })
    })

    useUsageDashboardStore.getState().openDashboard({ envFilter: 'env-removed' })
    renderModal({ clientDeps: deps })

    await waitFor(() => expect(useUsageDashboardStore.getState().envFilter).toBe('all'))
    fireEvent.click(screen.getByRole('radio', { name: 'Limits' }))
    const refreshBtn = screen.getByRole('button', { name: 'Refresh usage data' })
    expect(refreshBtn.hasAttribute('disabled')).toBe(false)

    act(() => useUsageDashboardStore.getState().setEnvFilter('env-mac'))
    fireEvent.click(refreshBtn)
    expect(refreshLocalLimits).not.toHaveBeenCalled()

    act(() => {
      useUsageDashboardStore.getState().setEnvFilter('local')
      useUsageDashboardStore.getState().setMode('tokens')
    })
    await act(async () => {
      localDeferred.resolve(makeModalResponse({ range: '24h', scope: 'orca' }, 1_000_000, 0, true))
    })
    await waitFor(() => expect(screen.getByTestId('usage-hero-total').textContent).toBe('1.00M'))
    expect(within(screen.getByTestId('usage-details-table-wrap')).getByText('US$0.00')).toBeTruthy()

    const countBeforeRefresh = localRequests.length
    fireEvent.click(screen.getByRole('button', { name: 'Refresh usage data' }))
    await waitFor(() => expect(localRequests.length).toBeGreaterThan(countBeforeRefresh))
    expect(localRequests.at(-1)?.forceRefresh).toBe(true)

    const countBeforeRange = localRequests.length
    fireEvent.click(screen.getByRole('radio', { name: '7d' }))
    await waitFor(() => expect(localRequests.length).toBeGreaterThan(countBeforeRange))
    expect(localRequests.at(-1)?.forceRefresh).toBe(false)
  })

  it('marks daily cost and cache savings unavailable for legacy-only 7d cost view', async () => {
    const legacyCodex = makeLegacyCodexSnapshot({
      day: '2026-12-15',
      sessions: 2,
      inputTokens: 1000,
      cachedInputTokens: 200,
      outputTokens: 300,
      reasoningOutputTokens: 50,
      costUsd: 4.5
    })
    const deps = makeModalClientDeps({
      queryLocalLegacy: vi.fn(async () => ({ codex: legacyCodex })),
      checkRemoteCapabilities: vi.fn(async () => ({
        supportsDashboard: false,
        supportsLegacyAnalytics: true
      }))
    })
    useUsageDashboardStore
      .getState()
      .openDashboard({ envFilter: 'local', range: '7d', mode: 'cost' })
    renderModal({ clientDeps: deps })
    await waitFor(() => expect(screen.getByTestId('usage-hero-total').textContent).toBe('US$4.50'))
    expect(screen.getByTestId('usage-chart-legacy-cost-unavailable')).toBeTruthy()
    expect(screen.getByTestId('usage-cache-savings-value').textContent).toBe('—')
  })

  it('consumes refresh intent at start and invalidates snapshot on environment set change', async () => {
    const forceFlags: boolean[] = []
    const manualRefreshDeferred = makeDeferred<UsageDashboardQueryResponse>()
    const depsB7 = makeModalClientDeps({
      queryLocalDashboard: vi.fn((req) => {
        forceFlags.push(Boolean(req.forceRefresh))
        return req.forceRefresh
          ? manualRefreshDeferred.promise
          : Promise.resolve(makeModalResponse(req, 1_500_000))
      }),
      queryRemoteDashboard: vi.fn(async (_id, req) => makeModalResponse(req, 1_000_000))
    })

    useUsageDashboardStore.getState().openDashboard({ envFilter: 'local', mode: 'tokens' })
    const { unmount } = renderModal({ clientDeps: depsB7 })
    await waitFor(() => expect(screen.getByTestId('usage-hero-total').textContent).toBe('1.50M'))
    expect(forceFlags).toEqual([false])

    fireEvent.click(screen.getByRole('button', { name: 'Refresh usage data' }))
    await waitFor(() => expect(forceFlags).toEqual([false, true]))

    // Wave 3A + B7: returning from Limits hits cache with 0 historical RPCs and never replays forceRefresh.
    fireEvent.click(screen.getByRole('radio', { name: 'Limits' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Tokens' }))
    expect(screen.getByTestId('usage-hero-total').textContent).toBe('1.50M')
    expect(forceFlags).toEqual([false, true])
    expect(forceFlags.filter(Boolean)).toHaveLength(1)
    unmount()

    // Part 2 (B5 + Wave 3A): removing remote immediately drops stale 5.00M without invalidating cached local 2.00M.
    let localCallCount = 0
    useAppStore.setState({
      runtimeEnvironments: [makeModalRemoteEnv('env-mac', 'Mac Mini')],
      runtimeStatusByEnvironmentId: new Map<string, RuntimeEnvironmentStatus>([
        ['env-mac', makeModalConnectedStatus('env-mac')]
      ])
    })
    const depsB5 = makeModalClientDeps({
      queryLocalDashboard: vi.fn((req) => {
        localCallCount += 1
        return Promise.resolve(makeModalResponse(req, 2_000_000))
      }),
      queryRemoteDashboard: vi.fn(async (_id, req) => makeModalResponse(req, 3_000_000))
    })

    useUsageDashboardStore.getState().resetForTests()
    useUsageDashboardStore.getState().openDashboard({ envFilter: 'all', mode: 'tokens' })
    const b5Render = renderModal({ clientDeps: depsB5 })
    await waitFor(() => expect(screen.getByTestId('usage-hero-total').textContent).toBe('5.00M'))

    act(() => {
      useAppStore.setState({ runtimeEnvironments: [], runtimeStatusByEnvironmentId: new Map() })
    })
    expect(screen.getByTestId('usage-hero-total').textContent).toBe('2.00M')
    expect(localCallCount).toBe(1)
    b5Render.unmount()

    // Part 3 (B4): Mixed modern + legacy 7d Cost view hides legacy-only provider curve and shows '—' on legacy-only days.
    const legacyRemoteCodex = makeLegacyCodexSnapshot({
      day: '2026-12-14',
      sessions: 1,
      inputTokens: 10_000_000,
      costUsd: 12
    })
    useAppStore.setState({
      runtimeEnvironments: [makeModalRemoteEnv('env-legacy', 'Legacy Mac')],
      runtimeStatusByEnvironmentId: new Map<string, RuntimeEnvironmentStatus>([
        ['env-legacy', makeModalConnectedStatus('env-legacy')]
      ])
    })
    useUsageDashboardStore.getState().resetForTests()
    useUsageDashboardStore.getState().openDashboard({ envFilter: 'all', range: '7d', mode: 'cost' })
    renderModal({
      clientDeps: makeModalClientDeps({
        queryLocalDashboard: vi.fn(async () => MODERN_ANTIGRAVITY_7D_RESPONSE),
        checkRemoteCapabilities: vi.fn(async () => ({
          supportsDashboard: false,
          supportsLegacyAnalytics: true
        })),
        queryRemoteLegacy: vi.fn(async () => ({ codex: legacyRemoteCodex }))
      })
    })

    await waitFor(() => expect(screen.getByTestId('usage-hero-total').textContent).toBe('US$42.00'))
    expect(document.querySelector('[data-provider-series="antigravity"]')).not.toBeNull()
    expect(document.querySelector('[data-provider-series="codex"]')).toBeNull()
    const costChartSvg = screen.getByRole('img', { name: /Estimated cost per day/i })
    fireEvent.keyDown(costChartSvg, { key: 'ArrowLeft' })
    expect(screen.getByTestId('usage-spline-tooltip').textContent).toContain('US$30.00')
    fireEvent.keyDown(costChartSvg, { key: 'ArrowLeft' })
    const gapTip = screen.getByTestId('usage-spline-tooltip')
    expect(gapTip.textContent).toContain('12/14')
    expect(gapTip.textContent).toContain('—')
    expect(gapTip.textContent).toContain('Unavailable on legacy')
    expect(gapTip.textContent).not.toContain('US$0.00')
    expect(screen.getByTestId('usage-spline-crosshair').querySelectorAll('circle')).toHaveLength(0)

    fireEvent.click(screen.getByRole('radio', { name: 'Day' }))
    expect(screen.getByTestId('usage-details-coverage-note')).toBeTruthy()
    const legacyRow = document.querySelector<HTMLElement>('tr[data-bucket-key="2026-12-14"]')
    const modernRow = document.querySelector<HTMLElement>('tr[data-bucket-key="2026-12-15"]')
    expect(legacyRow?.textContent).not.toContain('US$0.00')
    expect(legacyRow?.querySelector('.orca-ud-cost-cell')?.textContent).toBe('—')
    expect(legacyRow?.querySelector('.orca-ud-share-cell')?.textContent).toBe('—')
    expect(legacyRow?.querySelector('.orca-ud-tok-cell')?.textContent).toBe('10.0M')
    expect(modernRow?.querySelector('.orca-ud-cost-cell')?.textContent).toBe('US$30.00')
    expect(modernRow?.querySelector('.orca-ud-share-cell')?.textContent).toBe('100.0%')
  })

  it('preserves-limits-lease-zero-rpc-return-and-item101-header', async () => {
    const envA = makeVerifiedRemoteEnv('env-a', 'Mac Mini', { fingerprint: 'aaaa11112222' })
    const envB = makeVerifiedRemoteEnv('env-b', 'SIH Box', { fingerprint: 'bbbb11112222' })
    const envC = makeVerifiedRemoteEnv('env-c', 'Linux Box', { fingerprint: 'cccc11112222' })
    useAppStore.setState({
      runtimeEnvironments: [envA, envB],
      runtimeStatusByEnvironmentId: new Map([
        [envA.id, makeVerifiedRuntimeStatus(envA.id)],
        [envB.id, makeVerifiedRuntimeStatus(envB.id)]
      ])
    })

    const h = createLimitsLeaseModalHarness()
    useUsageDashboardStore.getState().openDashboard({ envFilter: 'all', mode: 'tokens' })
    renderModal({ controller: h.controller })
    await waitFor(() => expect(screen.getByTestId('usage-hero-total').textContent).toBe('1.50M'))

    // Item 101 header contract: topbar strictly has [main, util] and never absorbs footer cache buttons.
    const topbar = screen.getByTestId('usage-dashboard-topbar')
    expect(Array.from(topbar.children)).toEqual([
      screen.getByTestId('usage-dashboard-topbar-main'),
      screen.getByTestId('usage-dashboard-topbar-util')
    ])
    const clearBtn = screen.getByTestId('usage-dashboard-clear-cache-btn')
    expect(topbar.contains(clearBtn)).toBe(false)
    expect(screen.getByTestId('usage-dashboard-status-footer').contains(clearBtn)).toBe(true)

    // Switch Usage -> Limits -> Usage -> Limits -> Usage: 0 stream reconnects and 0 historical usage RPCs.
    const rpcBeforeTabRoundTrip = h.getUsageRpcCalls()
    fireEvent.click(screen.getByRole('radio', { name: 'Limits' }))
    expect(h.subCounts).toEqual({ 'env-a': 1, 'env-b': 1 })
    fireEvent.click(screen.getByRole('radio', { name: 'Tokens' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Limits' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Tokens' }))
    expect(h.subCounts).toEqual({ 'env-a': 1, 'env-b': 1 })
    expect(h.unsubCounts).toEqual({})
    expect(h.getUsageRpcCalls() - rpcBeforeTabRoundTrip).toBe(0)

    // Add env-c and remove env-b: strictly incremental diff; env-a stays subscribed with 0 reconnects.
    act(() => {
      useAppStore.setState({
        runtimeEnvironments: [envA, envC],
        runtimeStatusByEnvironmentId: new Map([
          [envA.id, makeVerifiedRuntimeStatus(envA.id)],
          [envC.id, makeVerifiedRuntimeStatus(envC.id)]
        ])
      })
    })
    expect(h.subCounts).toEqual({ 'env-a': 1, 'env-b': 1, 'env-c': 1 })
    expect(h.unsubCounts).toEqual({ 'env-b': 1 })
    expect([...h.activeSubs].sort()).toEqual(['env-a', 'env-c'])

    // Clicking clear cache invokes clearReplicaCache and shows confirmation feedback.
    fireEvent.click(screen.getByTestId('usage-dashboard-clear-cache-btn'))
    await waitFor(() => expect(h.clearCacheSpy).toHaveBeenCalledTimes(1))
    expect(screen.getByTestId('usage-dashboard-cache-cleared-feedback')).toBeTruthy()

    // Closing modal releases all remaining Limits subscriptions cleanly (0 leaks).
    act(() => useUsageDashboardStore.getState().closeDashboard())
    expect(h.activeSubs.size).toBe(0)
    expect(h.unsubCounts).toEqual({ 'env-a': 1, 'env-b': 1, 'env-c': 1 })
    h.controller.dispose()
  })

  it('renders hero metrics via OdometerNumber with tabular-nums and preserves symbols and unit spaces', async () => {
    const deps = makeModalClientDeps({
      queryLocalDashboard: vi.fn(async (req) =>
        makeModalResponse(
          req,
          req.range === '7d' ? 12_500_000 : 2_000_000,
          req.range === '7d' ? 62.5 : 10
        )
      )
    })

    useUsageDashboardStore
      .getState()
      .openDashboard({ envFilter: 'local', range: '24h', mode: 'cost' })
    renderModal({ clientDeps: deps })

    await waitFor(() => expect(screen.getByTestId('usage-hero-total').textContent).toBe('US$10.00'))

    const heroOdometer = screen.getByTestId('usage-hero-odometer')
    const odometerEl = heroOdometer.querySelector('.orca-fm-odometer')
    expect(odometerEl?.className).toContain('tabular-nums')
    expect(heroOdometer.querySelectorAll('.orca-fm-odometer-wheel').length).toBeGreaterThan(0)
    const visualValue = heroOdometer.querySelector('.orca-fm-odometer-value')
    expect(visualValue?.firstChild?.textContent).toBe('US$')

    const sessionsEl = screen.getByTestId('usage-hero-sessions')
    const sessionsVisual = sessionsEl.querySelector('.orca-fm-odometer-value')
    expect(sessionsEl.querySelector('.orca-fm-odometer')?.className).toContain('tabular-nums')
    expect(sessionsVisual?.lastChild?.textContent).toBe(' sessions')

    fireEvent.click(screen.getByRole('radio', { name: '7d' }))
    await waitFor(() => expect(screen.getByTestId('usage-hero-total').textContent).toBe('US$62.50'))

    fireEvent.click(screen.getByRole('radio', { name: 'Tokens' }))
    await waitFor(() => expect(screen.getByTestId('usage-hero-total').textContent).toBe('12.5M'))
    const updatedHeroOdometer = screen.getByTestId('usage-hero-odometer')
    expect(
      updatedHeroOdometer.querySelector('.orca-fm-odometer-value')?.lastChild?.textContent
    ).toBe('M')
  })
})
