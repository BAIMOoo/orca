// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import {
  readPersistedUsageDashboardScope,
  resolveUsageDashboardOpenOptionsForHostScope,
  USAGE_DASHBOARD_SCOPE_STORAGE_KEY,
  useUsageDashboardStore
} from './usage-dashboard-store'

describe('usage-dashboard-store', () => {
  beforeEach(() => {
    window.localStorage.clear()
    useUsageDashboardStore.getState().resetForTests()
  })

  it('defaults to orca scope and persists scope toggle', () => {
    const initial = useUsageDashboardStore.getState()
    expect(initial.open).toBe(false)
    expect(initial.range).toBe('24h')
    expect(initial.mode).toBe('tokens')
    expect(initial.scope).toBe('orca')
    expect(initial.envFilter).toBe('all')
    expect(initial.providerFilter).toBe('all')
    expect(window.localStorage.getItem(USAGE_DASHBOARD_SCOPE_STORAGE_KEY)).toBeNull()

    initial.openDashboard()
    expect(useUsageDashboardStore.getState().open).toBe(true)

    useUsageDashboardStore.getState().setScope('all')
    expect(useUsageDashboardStore.getState().scope).toBe('all')
    expect(window.localStorage.getItem(USAGE_DASHBOARD_SCOPE_STORAGE_KEY)).toBe('all')
    expect(readPersistedUsageDashboardScope()).toBe('all')

    // Rehydrating store defaults after closing and reopening preserves persisted scope.
    useUsageDashboardStore.getState().closeDashboard()
    useUsageDashboardStore.getState().resetForTests()
    expect(useUsageDashboardStore.getState().scope).toBe('all')

    useUsageDashboardStore.getState().setScope('orca')
    expect(window.localStorage.getItem(USAGE_DASHBOARD_SCOPE_STORAGE_KEY)).toBe('orca')
    expect(readPersistedUsageDashboardScope()).toBe('orca')
  })

  it('switches limits mode back to tokens when a time range is picked and toggles provider filter', () => {
    const store = useUsageDashboardStore.getState()
    store.setMode('limits')
    expect(useUsageDashboardStore.getState().mode).toBe('limits')

    store.setRange('7d')
    expect(useUsageDashboardStore.getState().range).toBe('7d')
    expect(useUsageDashboardStore.getState().mode).toBe('tokens')

    store.toggleProviderFilter('antigravity')
    expect(useUsageDashboardStore.getState().providerFilter).toBe('antigravity')
    store.toggleProviderFilter('antigravity')
    expect(useUsageDashboardStore.getState().providerFilter).toBe('all')
  })

  it('isolates loading state and consumes one-shot refresh intent', () => {
    const store = useUsageDashboardStore.getState()
    expect(store.refreshRequest).toBeNull()

    // Triggering refresh in tokens mode creates a one-shot request bound to tokens mode.
    store.triggerRefresh()
    const first = useUsageDashboardStore.getState().refreshRequest
    expect(first).toEqual({ id: 1, mode: 'tokens', force: true })

    // Consuming clears the request so subsequent filter/reopen queries never inherit forceRefresh.
    useUsageDashboardStore.getState().consumeRefreshRequest(1)
    expect(useUsageDashboardStore.getState().refreshRequest).toBeNull()

    // Switching to limits mode and triggering refresh tags mode='limits' and assigns a new id.
    useUsageDashboardStore.getState().setMode('limits')
    useUsageDashboardStore.getState().triggerRefresh()
    expect(useUsageDashboardStore.getState().refreshRequest).toEqual({
      id: 2,
      mode: 'limits',
      force: true
    })

    // Filter changes and close clear any unconsumed refresh intent.
    useUsageDashboardStore.getState().setEnvFilter('local')
    expect(useUsageDashboardStore.getState().refreshRequest).toBeNull()

    useUsageDashboardStore.getState().triggerRefresh()
    expect(useUsageDashboardStore.getState().refreshRequest?.id).toBe(3)
    useUsageDashboardStore.getState().closeDashboard()
    expect(useUsageDashboardStore.getState().refreshRequest).toBeNull()

    // Status bar open helper explicitly sets 'local' so a previous remote filter is overwritten.
    useUsageDashboardStore.getState().openDashboard(
      resolveUsageDashboardOpenOptionsForHostScope({
        kind: 'environment',
        environmentId: 'env-remote'
      })
    )
    expect(useUsageDashboardStore.getState().envFilter).toBe('env-remote')
    useUsageDashboardStore.getState().closeDashboard()

    useUsageDashboardStore
      .getState()
      .openDashboard(resolveUsageDashboardOpenOptionsForHostScope({ kind: 'local' }))
    expect(useUsageDashboardStore.getState().envFilter).toBe('local')
  })
})
