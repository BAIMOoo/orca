import { create } from 'zustand'
import type {
  UsageDashboardMode,
  UsageDashboardProviderId,
  UsageDashboardRange,
  UsageDashboardScope
} from './usage-dashboard-contract'

export const USAGE_DASHBOARD_SCOPE_STORAGE_KEY = 'orca.usageDashboard.scope.v1'

export type UsageDashboardEnvFilter = 'all' | 'local' | (string & {})
export type UsageDashboardProviderFilter = 'all' | UsageDashboardProviderId
export type UsageDashboardDetailTab = 'model' | 'time'

export type UsageDashboardOpenOptions = {
  envFilter?: UsageDashboardEnvFilter
  providerFilter?: UsageDashboardProviderFilter
  mode?: UsageDashboardMode
  range?: UsageDashboardRange
}

export type UsageDashboardState = {
  open: boolean
  envFilter: UsageDashboardEnvFilter
  providerFilter: UsageDashboardProviderFilter
  range: UsageDashboardRange
  mode: UsageDashboardMode
  scope: UsageDashboardScope
  detailTab: UsageDashboardDetailTab
  refreshNonce: number
  openDashboard: (options?: UsageDashboardOpenOptions) => void
  closeDashboard: () => void
  toggleDashboard: () => void
  setEnvFilter: (envFilter: UsageDashboardEnvFilter) => void
  setProviderFilter: (providerFilter: UsageDashboardProviderFilter) => void
  toggleProviderFilter: (provider: UsageDashboardProviderId) => void
  setRange: (range: UsageDashboardRange) => void
  setMode: (mode: UsageDashboardMode) => void
  setScope: (scope: UsageDashboardScope) => void
  setDetailTab: (detailTab: UsageDashboardDetailTab) => void
  triggerRefresh: () => void
  resetForTests: () => void
}

export function readPersistedUsageDashboardScope(): UsageDashboardScope {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return 'orca'
    }
    const raw = window.localStorage.getItem(USAGE_DASHBOARD_SCOPE_STORAGE_KEY)
    return raw === 'all' ? 'all' : 'orca'
  } catch {
    return 'orca'
  }
}

export function writePersistedUsageDashboardScope(scope: UsageDashboardScope): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return
    }
    window.localStorage.setItem(USAGE_DASHBOARD_SCOPE_STORAGE_KEY, scope)
  } catch {
    // Ignore storage quota or sandbox restrictions.
  }
}

function buildInitialState(): Pick<
  UsageDashboardState,
  | 'open'
  | 'envFilter'
  | 'providerFilter'
  | 'range'
  | 'mode'
  | 'scope'
  | 'detailTab'
  | 'refreshNonce'
> {
  return {
    open: false,
    envFilter: 'all',
    providerFilter: 'all',
    range: '24h',
    mode: 'tokens',
    scope: readPersistedUsageDashboardScope(),
    detailTab: 'model',
    refreshNonce: 0
  }
}

export const useUsageDashboardStore = create<UsageDashboardState>((set) => ({
  ...buildInitialState(),

  openDashboard: (options) =>
    set((state) => ({
      open: true,
      envFilter: options?.envFilter ?? state.envFilter,
      providerFilter: options?.providerFilter ?? state.providerFilter,
      mode: options?.mode ?? state.mode,
      range: options?.range ?? state.range
    })),

  closeDashboard: () => set({ open: false }),

  toggleDashboard: () => set((state) => ({ open: !state.open })),

  setEnvFilter: (envFilter) => set({ envFilter }),

  setProviderFilter: (providerFilter) => set({ providerFilter }),

  toggleProviderFilter: (provider) =>
    set((state) => ({
      providerFilter: state.providerFilter === provider ? 'all' : provider
    })),

  setRange: (range) =>
    set((state) => ({
      range,
      mode: state.mode === 'limits' ? 'tokens' : state.mode
    })),

  setMode: (mode) => set({ mode }),

  setScope: (scope) => {
    writePersistedUsageDashboardScope(scope)
    set({ scope })
  },

  setDetailTab: (detailTab) => set({ detailTab }),

  triggerRefresh: () => set((state) => ({ refreshNonce: state.refreshNonce + 1 })),

  resetForTests: () => set(buildInitialState())
}))
