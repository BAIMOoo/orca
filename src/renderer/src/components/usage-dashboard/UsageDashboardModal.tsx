import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { useRuntimeStatusByEnvironmentId } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { selectExecutionHostDisplayLabel } from '@/runtime/hosts/display/execution-host-display-label'
import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import {
  buildUsageDashboardEnvironments,
  FULL_DEGRADED_FLAGS,
  mergeUsageDashboardResponses,
  queryUsageDashboardAcrossEnvironments,
  resolveEffectiveEnvFilter,
  type UsageDashboardClientDeps,
  type UsageDashboardDegradedFlags,
  type UsageDashboardNotice
} from './usage-dashboard-client'
import type { UsageDashboardQueryResponse } from './usage-dashboard-contract'
import { formatUsageDashboardNotice } from './usage-dashboard-format'
import { restoreUsageDashboardReturnFocus, useUsageDashboardStore } from './usage-dashboard-store'
import { UsageDashboardDetailsTable } from './UsageDashboardDetailsTable'
import { UsageDashboardHeader } from './UsageDashboardHeader'
import { UsageDashboardHeroSection } from './UsageDashboardHeroSection'
import { UsageDashboardLimitsView } from './UsageDashboardLimitsView'
import { UsageDashboardSummarySection } from './UsageDashboardSummarySection'
import './usage-dashboard.css'

export type UsageDashboardModalProps = {
  /** Optional dependency injection for isolated unit tests. */
  readonly clientDeps?: UsageDashboardClientDeps
  /** Optional web-client override for isolated unit tests. */
  readonly isWebClientOverride?: boolean
}

type CommittedUsageSnapshot = {
  readonly filterKey: string
  readonly data: UsageDashboardQueryResponse
  readonly notices: readonly UsageDashboardNotice[]
  readonly degraded: UsageDashboardDegradedFlags
  readonly pendingHostLabels: readonly string[]
}

type ManualUsageRefreshTrigger = {
  readonly id: number
  readonly force: boolean
  readonly filterKey: string
}

export default function UsageDashboardModal({
  clientDeps,
  isWebClientOverride
}: UsageDashboardModalProps = {}): React.JSX.Element {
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

  const isWebClient = isWebClientOverride ?? isWebClientLocation()
  const runtimeEnvironments = useAppStore((s) => s.runtimeEnvironments)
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

  useEffect(() => {
    if (open && envFilter !== effectiveEnvFilter) {
      setEnvFilter(effectiveEnvFilter)
    }
  }, [open, envFilter, effectiveEnvFilter, setEnvFilter])

  const environmentsSignature = useMemo(
    () => environments.map((env) => `${env.id}:${env.kind}:${env.connectionState ?? ''}`).join('|'),
    [environments]
  )
  const environmentsRef = useRef(environments)
  useEffect(() => {
    environmentsRef.current = environments
  }, [environments])

  const filterKey = `${effectiveEnvFilter}::${providerFilter}::${range}::${scope}::${environmentsSignature}`
  const isUsageMode = mode !== 'limits'

  const [committed, setCommitted] = useState<CommittedUsageSnapshot | null>(null)
  const [usageLoading, setUsageLoading] = useState(false)
  const [limitsLoading, setLimitsLoading] = useState(false)
  const [manualUsageRefresh, setManualUsageRefresh] = useState<ManualUsageRefreshTrigger | null>(
    null
  )
  const requestSeqRef = useRef(0)
  const handledUsageRefreshIdRef = useRef(0)

  useEffect(() => {
    if (!open) {
      handledUsageRefreshIdRef.current = 0
      setManualUsageRefresh(null)
      setUsageLoading(false)
      setLimitsLoading(false)
    }
  }, [open])

  useEffect(() => {
    if (!open || !isUsageMode || !refreshRequest || refreshRequest.mode === 'limits') {
      return
    }
    consumeRefreshRequest(refreshRequest.id)
    setManualUsageRefresh({
      id: refreshRequest.id,
      force: refreshRequest.force,
      filterKey
    })
  }, [open, isUsageMode, refreshRequest, consumeRefreshRequest, filterKey])

  useEffect(() => {
    if (!open || !isUsageMode) {
      if (manualUsageRefresh !== null && manualUsageRefresh.id > handledUsageRefreshIdRef.current) {
        handledUsageRefreshIdRef.current = manualUsageRefresh.id
      }
      setUsageLoading(false)
      return
    }
    const seq = requestSeqRef.current + 1
    requestSeqRef.current = seq
    let cancelled = false
    setUsageLoading(true)

    let shouldForceRefresh = false
    if (manualUsageRefresh !== null && manualUsageRefresh.id > handledUsageRefreshIdRef.current) {
      handledUsageRefreshIdRef.current = manualUsageRefresh.id
      shouldForceRefresh = manualUsageRefresh.force && manualUsageRefresh.filterKey === filterKey
    }

    const request = {
      range,
      scope,
      provider: providerFilter,
      forceRefresh: shouldForceRefresh,
      nowMs: Date.now()
    }

    void queryUsageDashboardAcrossEnvironments({
      envFilter: effectiveEnvFilter,
      environments: environmentsRef.current,
      request,
      deps: clientDeps,
      isWebClient,
      onProgress: (partial) => {
        if (cancelled || requestSeqRef.current !== seq) {
          return
        }
        setCommitted({
          filterKey,
          data: partial.data,
          notices: partial.notices,
          degraded: partial.degraded,
          pendingHostLabels: partial.pendingHostLabels
        })
      }
    })
      .then((result) => {
        if (cancelled || requestSeqRef.current !== seq) {
          return
        }
        setCommitted({
          filterKey,
          data: result.data,
          notices: result.notices,
          degraded: result.degraded,
          pendingHostLabels: []
        })
      })
      .catch((error: unknown) => {
        if (cancelled || requestSeqRef.current !== seq) {
          return
        }
        const detail = error instanceof Error ? error.message : String(error)
        setCommitted({
          filterKey,
          data: mergeUsageDashboardResponses([], request),
          notices: [
            {
              kind: 'host-failed',
              hostId: effectiveEnvFilter,
              hostLabel: localLabel,
              detail
            }
          ],
          degraded: FULL_DEGRADED_FLAGS,
          pendingHostLabels: []
        })
      })
      .finally(() => {
        if (!cancelled && requestSeqRef.current === seq) {
          setUsageLoading(false)
        }
      })

    return () => {
      cancelled = true
      setUsageLoading(false)
    }
  }, [
    open,
    isUsageMode,
    effectiveEnvFilter,
    providerFilter,
    range,
    scope,
    filterKey,
    manualUsageRefresh,
    environmentsSignature,
    clientDeps,
    isWebClient,
    localLabel
  ])

  const handleRefresh = useCallback(() => {
    triggerRefresh()
  }, [triggerRefresh])

  const hasMatchingSnapshot = committed !== null && committed.filterKey === filterKey
  const activeNotices = hasMatchingSnapshot ? committed.notices : []
  const activePendingHosts = hasMatchingSnapshot ? committed.pendingHostLabels : []
  const activeDegraded = hasMatchingSnapshot ? committed.degraded : FULL_DEGRADED_FLAGS
  const legacyOnlyCostBucketKeys = useMemo(
    () => new Set(activeDegraded.legacyOnlyDailyCostBucketKeys),
    [activeDegraded.legacyOnlyDailyCostBucketKeys]
  )
  const headerIsLoading = mode === 'limits' ? limitsLoading : usageLoading

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          closeDashboard()
        }
      }}
    >
      <DialogContent
        surface="opaque-panel"
        showCloseButton={false}
        onCloseAutoFocus={(event) => {
          if (restoreUsageDashboardReturnFocus()) {
            event.preventDefault()
          }
        }}
        className="flex max-h-[calc(100dvh-3rem)] flex-col overflow-hidden sm:max-w-[920px] [@media(max-height:440px)]:max-h-[calc(100dvh-1rem)] [@media(max-height:440px)]:max-w-[calc(100vw-1rem)]"
      >
        <DialogTitle className="sr-only">
          {t('usageDashboard.dialogTitle', 'Usage dashboard')}
        </DialogTitle>
        <DialogDescription className="sr-only">
          {t(
            'usageDashboard.dialogDescription',
            'Token usage, estimated costs, cache savings, and live provider rate limits across environments.'
          )}
        </DialogDescription>

        <div className="orca-ud-root scrollbar-sleek">
          <UsageDashboardHeader
            environments={environments}
            envFilter={effectiveEnvFilter}
            providerFilter={providerFilter}
            scope={scope}
            range={range}
            mode={mode}
            isLoading={headerIsLoading}
            onEnvFilterChange={setEnvFilter}
            onProviderFilterChange={setProviderFilter}
            onScopeChange={setScope}
            onRangeChange={setRange}
            onModeChange={setMode}
            onRefresh={handleRefresh}
            onClose={closeDashboard}
          />

          <div className="orca-ud-body scrollbar-sleek">
            {mode !== 'limits' && (activeNotices.length > 0 || activePendingHosts.length > 0) ? (
              <div className="orca-ud-notice-list" role="status">
                {activePendingHosts.length > 0 ? (
                  <div className="orca-ud-notice" data-testid="usage-pending-hosts-notice">
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
                      <span>
                        {t('usageDashboard.noticePendingHosts', 'Still loading {{hosts}}…', {
                          hosts: activePendingHosts.join(', ')
                        })}
                      </span>
                    </span>
                  </div>
                ) : null}
                {activeNotices.map((notice) => {
                  const isError =
                    notice.kind === 'host-failed' ||
                    notice.kind === 'legacy-partial-failed' ||
                    notice.kind === 'legacy-refresh-failed'
                  return (
                    <div
                      key={`${notice.kind}::${notice.hostId}`}
                      className={isError ? 'orca-ud-notice orca-ud-notice-error' : 'orca-ud-notice'}
                    >
                      <span>{formatUsageDashboardNotice(notice, t)}</span>
                      {isError ? (
                        <Button
                          type="button"
                          variant="ghost-muted"
                          size="xs"
                          onClick={handleRefresh}
                        >
                          {t('usageDashboard.retryAction', 'Retry')}
                        </Button>
                      ) : null}
                    </div>
                  )
                })}
              </div>
            ) : null}

            {mode === 'limits' ? (
              <UsageDashboardLimitsView
                environments={environments}
                envFilter={effectiveEnvFilter}
                providerFilter={providerFilter}
                refreshRequest={refreshRequest}
                onConsumeRefreshRequest={consumeRefreshRequest}
                onLoadingChange={setLimitsLoading}
              />
            ) : !hasMatchingSnapshot ? (
              <div
                className="orca-ud-loading-state"
                role="status"
                data-testid="usage-dashboard-loading"
              >
                <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
                <span>{t('usageDashboard.loadingUsage', 'Loading usage data…')}</span>
              </div>
            ) : (
              <>
                <UsageDashboardHeroSection
                  data={committed.data}
                  mode={mode}
                  providerFilter={providerFilter}
                  dailyCostCoverage={activeDegraded.dailyCostCoverage}
                  legacyOnlyDailyCostProviders={activeDegraded.legacyOnlyDailyCostProviders}
                  legacyOnlyCostBucketKeys={legacyOnlyCostBucketKeys}
                  onToggleProvider={toggleProviderFilter}
                />
                <UsageDashboardSummarySection
                  totals={committed.data.totals}
                  degraded={activeDegraded}
                />
                <UsageDashboardDetailsTable
                  data={committed.data}
                  mode={mode}
                  detailTab={detailTab}
                  dailyCostCoverage={activeDegraded.dailyCostCoverage}
                  legacyOnlyDailyCostBucketKeys={activeDegraded.legacyOnlyDailyCostBucketKeys}
                  onDetailTabChange={setDetailTab}
                />
              </>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
