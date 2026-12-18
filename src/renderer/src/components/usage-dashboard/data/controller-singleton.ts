import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { useAppStore } from '@/store/index'
import {
  readRuntimeStatuses,
  subscribeAppStoreWithStatuses,
  type RuntimeStatuses
} from '@/store/slices/runtime-status/views/runtime-status-owner'
import type { AppState } from '@/store/types'
import {
  buildUsageDashboardEnvironments,
  type UsageDashboardClientDeps
} from '../usage-dashboard-client'
import { UsageDashboardDataController } from './controller'
import { createDefaultControllerDeps } from './controller-default-deps'
import type { HostCatalogContext, UsageDashboardControllerDeps } from './types'

let singletonController: UsageDashboardDataController | null = null
let unsubscribeCatalogObserver: (() => void) | null = null
let idlePrefetchEnabled = false
let idlePrefetchScheduled = false

function buildCatalogContextFromStore(
  state: Pick<AppState, 'runtimeEnvironments' | 'activeOrcaProfileId' | 'orcaProfileAuthStatus'>,
  runtimeStatuses: RuntimeStatuses
): HostCatalogContext {
  const isWebClient = typeof window !== 'undefined' && isWebClientLocation()
  const environments = buildUsageDashboardEnvironments({
    isWebClient,
    localLabel: 'This computer',
    runtimeEnvironments: state.runtimeEnvironments,
    remoteLabels: state.runtimeEnvironments.map((env) => env.name),
    runtimeStatuses
  })
  return {
    environments,
    runtimeEnvironments: state.runtimeEnvironments,
    runtimeStatuses,
    activeOrcaProfileId: state.activeOrcaProfileId,
    orcaProfileAuthStatus: state.orcaProfileAuthStatus,
    isWebClient
  }
}

function attachSingletonCatalogObserver(controller: UsageDashboardDataController): void {
  if (unsubscribeCatalogObserver) {
    return
  }
  if (typeof useAppStore?.getState !== 'function') {
    return
  }
  try {
    const initialContext = buildCatalogContextFromStore(
      useAppStore.getState(),
      readRuntimeStatuses()
    )
    controller.syncCatalog(initialContext)
  } catch {
    // Ignore store bootstrap edge cases in isolated unit environments.
  }
  unsubscribeCatalogObserver = subscribeAppStoreWithStatuses(
    (state, previous, statuses, previousStatuses) => {
      if (
        state.runtimeEnvironments === previous.runtimeEnvironments &&
        state.activeOrcaProfileId === previous.activeOrcaProfileId &&
        state.orcaProfileAuthStatus === previous.orcaProfileAuthStatus &&
        statuses === previousStatuses
      ) {
        return
      }
      const nextContext = buildCatalogContextFromStore(state, statuses)
      controller.syncCatalog(nextContext)
      if (
        idlePrefetchEnabled &&
        !nextContext.isWebClient &&
        typeof window !== 'undefined' &&
        Boolean(window.api?.usageDashboard?.readReplicas)
      ) {
        void controller.prefetchIdleReplicas(nextContext)
      }
    }
  )
}

export function getUsageDashboardController(): UsageDashboardDataController {
  if (!singletonController) {
    singletonController = new UsageDashboardDataController(createDefaultControllerDeps())
    attachSingletonCatalogObserver(singletonController)
  }
  return singletonController
}

export function createUsageDashboardController(
  deps?: UsageDashboardControllerDeps | UsageDashboardClientDeps
): UsageDashboardDataController {
  return new UsageDashboardDataController(deps ?? createDefaultControllerDeps())
}

export function resetUsageDashboardControllerForTests(): void {
  unsubscribeCatalogObserver?.()
  unsubscribeCatalogObserver = null
  singletonController?.dispose()
  singletonController = null
  idlePrefetchEnabled = false
  idlePrefetchScheduled = false
}

/**
 * Desktop-only idle replica pre-hydration: loads small persisted desktop replicas into the bounded
 * controller memory without mounting UsageDashboardModal, rendering SVG, or waking remote hosts.
 * Keeps observing catalog/auth readiness so hydration runs once auth continuity is confirmed.
 */
export function scheduleIdleUsageDashboardPrefetch(): () => void {
  if (typeof window === 'undefined' || isWebClientLocation()) {
    return () => undefined
  }
  if (!window.api?.usageDashboard?.readReplicas) {
    return () => undefined
  }
  idlePrefetchEnabled = true
  const controller = getUsageDashboardController()
  if (idlePrefetchScheduled) {
    return () => undefined
  }
  idlePrefetchScheduled = true
  let cancelled = false
  const run = (): void => {
    if (cancelled) {
      return
    }
    const context = buildCatalogContextFromStore(useAppStore.getState(), readRuntimeStatuses())
    void controller.prefetchIdleReplicas(context)
  }
  const ric = Reflect.get(window, 'requestIdleCallback')
  if (typeof ric === 'function') {
    const id: number = ric.call(window, run, { timeout: 3_000 })
    return () => {
      cancelled = true
      const cancelRic = Reflect.get(window, 'cancelIdleCallback')
      if (typeof cancelRic === 'function') {
        cancelRic.call(window, id)
      }
    }
  }
  const timer = setTimeout(run, 1_500)
  return () => {
    cancelled = true
    clearTimeout(timer)
  }
}
