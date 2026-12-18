import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { recomputeOn } from '@/lib/recompute-on'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import { useRuntimeStatusByEnvironmentId } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { selectExecutionHostDisplayLabel } from '@/runtime/hosts/display/execution-host-display-label'
import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import {
  buildUsageDashboardEnvironments,
  isUsageDashboardHostReachable,
  resolveEffectiveEnvFilter,
  type UsageDashboardClientDeps
} from '../usage-dashboard-client'
import { useUsageDashboardStore } from '../usage-dashboard-store'
import type { UsageDashboardDataController } from './controller'
import { createUsageDashboardController, getUsageDashboardController } from './controller-singleton'
import { isDocumentHidden } from './controller-timers'
import type { HostCatalogContext, UsageDashboardControllerDeps } from './types'

export function useUsageDashboardModalController(options: {
  readonly clientDeps?: UsageDashboardClientDeps | UsageDashboardControllerDeps
  readonly controllerOverride?: UsageDashboardDataController
  readonly isWebClientOverride?: boolean
}) {
  const t = useTranslate()
  const open = useUsageDashboardStore((s) => s.open)
  const envFilter = useUsageDashboardStore((s) => s.envFilter)
  const providerFilter = useUsageDashboardStore((s) => s.providerFilter)
  const range = useUsageDashboardStore((s) => s.range)
  const mode = useUsageDashboardStore((s) => s.mode)
  const scope = useUsageDashboardStore((s) => s.scope)
  const detailTab = useUsageDashboardStore((s) => s.detailTab)
  const refreshRequest = useUsageDashboardStore((s) => s.refreshRequest)
  const closeDashboard = useUsageDashboardStore((s) => s.closeDashboard)
  const setEnvFilter = useUsageDashboardStore((s) => s.setEnvFilter)
  const setProviderFilter = useUsageDashboardStore((s) => s.setProviderFilter)
  const toggleProviderFilter = useUsageDashboardStore((s) => s.toggleProviderFilter)
  const setRange = useUsageDashboardStore((s) => s.setRange)
  const setMode = useUsageDashboardStore((s) => s.setMode)
  const setScope = useUsageDashboardStore((s) => s.setScope)
  const setDetailTab = useUsageDashboardStore((s) => s.setDetailTab)
  const triggerRefresh = useUsageDashboardStore((s) => s.triggerRefresh)
  const consumeRefreshRequest = useUsageDashboardStore((s) => s.consumeRefreshRequest)

  const isWebClient = options.isWebClientOverride ?? isWebClientLocation()
  const runtimeEnvironments = useAppStore((s) => s.runtimeEnvironments)
  const activeOrcaProfileId = useAppStore((s) => s.activeOrcaProfileId)
  const orcaProfileAuthStatus = useAppStore((s) => s.orcaProfileAuthStatus)
  const runtimeStatuses = useRuntimeStatusByEnvironmentId()
  const localLabel = useAppStore((s) =>
    selectExecutionHostDisplayLabel(s, LOCAL_EXECUTION_HOST_ID, { t })
  )
  const remoteLabels = useAppStore(
    useShallow((s) =>
      s.runtimeEnvironments.map(
        (env) =>
          selectExecutionHostDisplayLabel(s, toRuntimeExecutionHostId(env.id), { t }) || env.name
      )
    )
  )

  const ownedController = useMemo(
    () =>
      options.controllerOverride || !options.clientDeps
        ? null
        : createUsageDashboardController(options.clientDeps),
    [options.controllerOverride, options.clientDeps]
  )
  const activeController =
    options.controllerOverride ?? ownedController ?? getUsageDashboardController()

  useEffect(() => {
    if (!ownedController) {
      return
    }
    return () => ownedController.dispose()
  }, [ownedController])

  const controllerVersion = useSyncExternalStore(
    activeController.subscribe,
    activeController.getVersion,
    activeController.getVersion
  )

  const environments = useMemo(
    () =>
      buildUsageDashboardEnvironments({
        isWebClient,
        localLabel,
        runtimeEnvironments,
        remoteLabels,
        runtimeStatuses
      }),
    [isWebClient, localLabel, runtimeEnvironments, remoteLabels, runtimeStatuses]
  )
  const effectiveEnvFilter = useMemo(
    () => resolveEffectiveEnvFilter(envFilter, environments),
    [envFilter, environments]
  )
  const catalogContext = useMemo<HostCatalogContext>(
    () => ({
      environments,
      runtimeEnvironments,
      runtimeStatuses,
      activeOrcaProfileId,
      orcaProfileAuthStatus,
      isWebClient
    }),
    [
      environments,
      runtimeEnvironments,
      runtimeStatuses,
      activeOrcaProfileId,
      orcaProfileAuthStatus,
      isWebClient
    ]
  )
  const selection = useMemo(
    () => ({ envFilter: effectiveEnvFilter, providerFilter, range, scope }),
    [effectiveEnvFilter, providerFilter, range, scope]
  )

  const [limitsLoading, setLimitsLoading] = useState(false)
  const [clearingCache, setClearingCache] = useState(false)
  const handledUsageRefreshIdRef = useRef(0)
  const lastForegroundSelectionRef = useRef<string | null>(null)
  const lastNonEnvSelectionRef = useRef<string | null>(null)
  const lastControllerRef = useRef<UsageDashboardDataController | null>(null)
  const foregroundSelectionKey = `${selection.envFilter}|${selection.providerFilter}|${selection.range}|${selection.scope}`
  const nonEnvSelectionKey = `${selection.providerFilter}|${selection.range}|${selection.scope}`
  const passiveEnvFallback = envFilter !== effectiveEnvFilter

  useEffect(() => {
    if (open && envFilter !== effectiveEnvFilter) {
      setEnvFilter(effectiveEnvFilter)
    }
  }, [open, envFilter, effectiveEnvFilter, setEnvFilter])

  useEffect(() => {
    if (!open) {
      handledUsageRefreshIdRef.current = 0
      lastForegroundSelectionRef.current = null
      lastNonEnvSelectionRef.current = null
      setLimitsLoading(false)
      return
    }
    activeController.attachModal()
    return () => activeController.detachModal()
  }, [open, activeController])

  const isUsageMode = mode !== 'limits'

  useEffect(() => {
    if (open) {
      activeController.syncCatalog(catalogContext)
    }
  }, [open, activeController, catalogContext])

  useEffect(() => {
    if (!open) {
      return
    }
    activeController.setUsagePollingActive(isUsageMode)
  }, [open, isUsageMode, activeController])

  useEffect(() => {
    if (!open || !isUsageMode) {
      return
    }
    const sameController = lastControllerRef.current === activeController
    const isPassiveFallbackChange =
      sameController &&
      lastForegroundSelectionRef.current !== null &&
      passiveEnvFallback &&
      lastNonEnvSelectionRef.current === nonEnvSelectionKey
    const selectionChanged =
      !sameController ||
      (!isPassiveFallbackChange && lastForegroundSelectionRef.current !== foregroundSelectionKey)
    lastControllerRef.current = activeController
    if (isDocumentHidden()) {
      if (isPassiveFallbackChange) {
        lastForegroundSelectionRef.current = foregroundSelectionKey
      }
      activeController.ensureSelection(catalogContext, selection, { trigger: 'background' })
      return
    }
    lastForegroundSelectionRef.current = foregroundSelectionKey
    lastNonEnvSelectionRef.current = nonEnvSelectionKey
    activeController.ensureSelection(catalogContext, selection, {
      trigger: selectionChanged ? 'foreground' : 'background'
    })
  }, [
    open,
    isUsageMode,
    activeController,
    catalogContext,
    selection,
    foregroundSelectionKey,
    nonEnvSelectionKey,
    passiveEnvFallback
  ])

  const reachableRemoteIds = useMemo(
    () =>
      environments
        .filter(
          (env) =>
            env.kind === 'remote' &&
            isUsageDashboardHostReachable(env) &&
            (effectiveEnvFilter === 'all' || env.id === effectiveEnvFilter)
        )
        .map((env) => env.id),
    [environments, effectiveEnvFilter]
  )

  useEffect(() => {
    if (!open) {
      return
    }
    if (mode === 'limits') {
      activeController.limitsLease.activate(reachableRemoteIds)
    } else {
      activeController.limitsLease.syncIfActive(reachableRemoteIds)
    }
  }, [open, mode, activeController, reachableRemoteIds])

  useEffect(() => {
    if (
      !open ||
      !isUsageMode ||
      !refreshRequest ||
      refreshRequest.mode === 'limits' ||
      refreshRequest.id === handledUsageRefreshIdRef.current
    ) {
      return
    }
    handledUsageRefreshIdRef.current = refreshRequest.id
    consumeRefreshRequest(refreshRequest.id)
    activeController.verifySelection(catalogContext, selection)
  }, [
    open,
    isUsageMode,
    refreshRequest,
    consumeRefreshRequest,
    activeController,
    catalogContext,
    selection
  ])

  const view = useMemo(
    () =>
      recomputeOn([controllerVersion], () =>
        activeController.getViewSnapshot(catalogContext, selection)
      ),
    [activeController, catalogContext, selection, controllerVersion]
  )

  const legacyOnlyCostBucketKeys = useMemo(
    () => new Set(view.degraded.legacyOnlyDailyCostBucketKeys),
    [view.degraded.legacyOnlyDailyCostBucketKeys]
  )

  const handleRefresh = useCallback(() => triggerRefresh(), [triggerRefresh])
  const handleRetryHost = useCallback(
    (hostId: string) => activeController.retryHost(hostId, catalogContext, selection),
    [activeController, catalogContext, selection]
  )
  const handleClearCache = useCallback(() => {
    setClearingCache(true)
    void activeController.clearLocalCache(catalogContext).finally(() => setClearingCache(false))
  }, [activeController, catalogContext])
  const handleRevokeAllScope = useCallback(() => {
    void activeController.revokeAllScope(catalogContext)
    setScope('orca')
  }, [activeController, catalogContext, setScope])

  return {
    open,
    environments,
    effectiveEnvFilter,
    providerFilter,
    range,
    mode,
    scope,
    detailTab,
    refreshRequest,
    isUsageMode,
    limitsLoading,
    clearingCache,
    activeController,
    view,
    legacyOnlyCostBucketKeys,
    setLimitsLoading,
    closeDashboard,
    setEnvFilter,
    setProviderFilter,
    toggleProviderFilter,
    setRange,
    setMode,
    setScope,
    setDetailTab,
    consumeRefreshRequest,
    handleRefresh,
    handleRetryHost,
    handleClearCache,
    handleRevokeAllScope
  }
}
