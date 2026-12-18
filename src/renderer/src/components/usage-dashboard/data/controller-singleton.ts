import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { useAppStore } from '@/store/index'
import { readRuntimeStatuses } from '@/store/slices/runtime-status/views/runtime-status-owner'
import {
  buildUsageDashboardEnvironments,
  type UsageDashboardClientDeps
} from '../usage-dashboard-client'
import { UsageDashboardDataController } from './controller'
import { createDefaultControllerDeps } from './controller-default-deps'
import type { UsageDashboardControllerDeps } from './types'

let singletonController: UsageDashboardDataController | null = null
let idlePrefetchScheduled = false

export function getUsageDashboardController(): UsageDashboardDataController {
  if (!singletonController) {
    singletonController = new UsageDashboardDataController(createDefaultControllerDeps())
  }
  return singletonController
}

export function createUsageDashboardController(
  deps?: UsageDashboardControllerDeps | UsageDashboardClientDeps
): UsageDashboardDataController {
  return new UsageDashboardDataController(deps ?? createDefaultControllerDeps())
}

export function resetUsageDashboardControllerForTests(): void {
  singletonController?.dispose()
  singletonController = null
  idlePrefetchScheduled = false
}

/**
 * Desktop-only idle replica pre-hydration: loads small persisted desktop replicas into the bounded
 * controller memory without mounting UsageDashboardModal, rendering SVG, or waking remote hosts.
 */
export function scheduleIdleUsageDashboardPrefetch(): () => void {
  if (idlePrefetchScheduled || typeof window === 'undefined' || isWebClientLocation()) {
    return () => undefined
  }
  if (!window.api?.usageDashboard?.readReplicas) {
    return () => undefined
  }
  idlePrefetchScheduled = true
  let cancelled = false
  const run = (): void => {
    if (cancelled) {
      return
    }
    const state = useAppStore.getState()
    const runtimeStatuses = readRuntimeStatuses()
    const environments = buildUsageDashboardEnvironments({
      isWebClient: false,
      localLabel: 'This computer',
      runtimeEnvironments: state.runtimeEnvironments,
      remoteLabels: state.runtimeEnvironments.map((env) => env.name),
      runtimeStatuses
    })
    void getUsageDashboardController().prefetchIdleReplicas({
      environments,
      runtimeEnvironments: state.runtimeEnvironments,
      runtimeStatuses,
      activeOrcaProfileId: state.activeOrcaProfileId,
      orcaProfileAuthStatus: state.orcaProfileAuthStatus,
      isWebClient: false
    })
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
