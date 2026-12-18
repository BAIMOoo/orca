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

export type UsageDashboardRefreshRequest = {
  readonly id: number
  readonly mode: UsageDashboardMode
  readonly force: boolean
}

export type UsageDashboardHostScope =
  | { readonly kind: 'local' }
  | { readonly kind: 'environment'; readonly environmentId: string }

export type UsageDashboardState = {
  open: boolean
  envFilter: UsageDashboardEnvFilter
  providerFilter: UsageDashboardProviderFilter
  range: UsageDashboardRange
  mode: UsageDashboardMode
  scope: UsageDashboardScope
  detailTab: UsageDashboardDetailTab
  refreshRequest: UsageDashboardRefreshRequest | null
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
  consumeRefreshRequest: (id: number) => void
  resetForTests: () => void
}

let nextRefreshRequestId = 0
let returnFocusTarget: HTMLElement | null = null

export function captureUsageDashboardReturnFocus(explicitTarget?: HTMLElement | null): void {
  if (typeof document === 'undefined') {
    return
  }
  const candidate = explicitTarget ?? document.activeElement
  if (
    candidate instanceof HTMLElement &&
    candidate !== document.body &&
    candidate !== document.documentElement &&
    candidate.closest('[data-ud-modal]') === null
  ) {
    returnFocusTarget = candidate
  }
}

export function peekUsageDashboardReturnFocus(): HTMLElement | null {
  return returnFocusTarget
}

export function isUsageDashboardFocusLost(
  active: Element | null = typeof document === 'undefined' ? null : document.activeElement
): boolean {
  return (
    active === null ||
    active === document.body ||
    active === document.documentElement ||
    !active.isConnected ||
    active.closest('[data-ud-modal]') !== null
  )
}

export function canFocusUsageDashboardReturnTarget(target: HTMLElement): boolean {
  return (
    target.isConnected &&
    !target.matches(':disabled') &&
    target.getAttribute('aria-disabled') !== 'true' &&
    target.closest('[inert], [hidden], [aria-hidden="true"]') === null
  )
}

export function restoreUsageDashboardReturnFocus(): boolean {
  const target = returnFocusTarget
  if (!target) {
    return false
  }
  returnFocusTarget = null
  if (typeof document === 'undefined' || !isUsageDashboardFocusLost(document.activeElement)) {
    return false
  }
  if (!canFocusUsageDashboardReturnTarget(target)) {
    return false
  }
  target.focus({ preventScroll: true })
  return document.activeElement === target
}

export function clearUsageDashboardReturnFocus(): void {
  returnFocusTarget = null
}

/** Resolves explicit open options from status bar hostScope so local always resets prior remote selection. */
export function resolveUsageDashboardOpenOptionsForHostScope(
  hostScope: UsageDashboardHostScope
): UsageDashboardOpenOptions {
  return {
    envFilter: hostScope.kind === 'environment' ? hostScope.environmentId : 'local'
  }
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
  | 'refreshRequest'
> {
  return {
    open: false,
    envFilter: 'all',
    providerFilter: 'all',
    range: '24h',
    mode: 'tokens',
    scope: readPersistedUsageDashboardScope(),
    detailTab: 'model',
    refreshRequest: null
  }
}

export const useUsageDashboardStore = create<UsageDashboardState>((set) => ({
  ...buildInitialState(),

  openDashboard: (options) =>
    set((state) => {
      if (!state.open) {
        captureUsageDashboardReturnFocus()
      }
      return {
        open: true,
        envFilter: options?.envFilter ?? state.envFilter,
        providerFilter: options?.providerFilter ?? state.providerFilter,
        mode: options?.mode ?? state.mode,
        range: options?.range ?? state.range,
        refreshRequest: null
      }
    }),

  closeDashboard: () => set({ open: false, refreshRequest: null }),

  toggleDashboard: () =>
    set((state) => {
      if (!state.open) {
        captureUsageDashboardReturnFocus()
      }
      return { open: !state.open, refreshRequest: null }
    }),

  setEnvFilter: (envFilter) => set({ envFilter, refreshRequest: null }),

  setProviderFilter: (providerFilter) => set({ providerFilter, refreshRequest: null }),

  toggleProviderFilter: (provider) =>
    set((state) => ({
      providerFilter: state.providerFilter === provider ? 'all' : provider,
      refreshRequest: null
    })),

  setRange: (range) =>
    set((state) => ({
      range,
      mode: state.mode === 'limits' ? 'tokens' : state.mode,
      refreshRequest: null
    })),

  setMode: (mode) => set({ mode, refreshRequest: null }),

  setScope: (scope) => {
    writePersistedUsageDashboardScope(scope)
    set({ scope, refreshRequest: null })
  },

  setDetailTab: (detailTab) => set({ detailTab }),

  triggerRefresh: () =>
    set((state) => {
      nextRefreshRequestId += 1
      return {
        refreshRequest: {
          id: nextRefreshRequestId,
          mode: state.mode,
          force: true
        }
      }
    }),

  consumeRefreshRequest: (id) =>
    set((state) => (state.refreshRequest?.id === id ? { refreshRequest: null } : state)),

  resetForTests: () => {
    nextRefreshRequestId = 0
    clearUsageDashboardReturnFocus()
    set(buildInitialState())
  }
}))
