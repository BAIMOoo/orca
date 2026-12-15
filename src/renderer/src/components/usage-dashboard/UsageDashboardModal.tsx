import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { useRuntimeStatusByEnvironmentId } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { runtimeHostStatusEntry } from '@/store/slices/runtime-status/views/runtime-host-status-entry'
import {
  isDisconnectedRuntimeHostState,
  runtimeHostConnectionStateForEntry
} from '@/runtime/hosts/connections/runtime-host-connection-state'
import { selectExecutionHostDisplayLabel } from '@/runtime/hosts/display/execution-host-display-label'
import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { isUserManagedRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import {
  mergeUsageDashboardResponses,
  queryUsageDashboardAcrossEnvironments,
  type UsageDashboardClientDeps,
  type UsageDashboardEnvironmentDescriptor,
  type UsageDashboardNotice
} from './usage-dashboard-client'
import type { UsageDashboardQueryResponse } from './usage-dashboard-contract'
import { useUsageDashboardStore } from './usage-dashboard-store'
import { UsageDashboardDetailsTable } from './UsageDashboardDetailsTable'
import { UsageDashboardHeader } from './UsageDashboardHeader'
import { UsageDashboardHeroSection } from './UsageDashboardHeroSection'
import { UsageDashboardLimitsView } from './UsageDashboardLimitsView'
import { UsageDashboardSummarySection } from './UsageDashboardSummarySection'
import './usage-dashboard.css'

export type UsageDashboardModalProps = {
  /** Optional dependency injection for isolated unit tests. */
  readonly clientDeps?: UsageDashboardClientDeps
}

export default function UsageDashboardModal({
  clientDeps
}: UsageDashboardModalProps = {}): React.JSX.Element {
  const t = useTranslate()
  const open = useUsageDashboardStore((s) => s.open)
  const envFilter = useUsageDashboardStore((s) => s.envFilter)
  const providerFilter = useUsageDashboardStore((s) => s.providerFilter)
  const range = useUsageDashboardStore((s) => s.range)
  const mode = useUsageDashboardStore((s) => s.mode)
  const scope = useUsageDashboardStore((s) => s.scope)
  const detailTab = useUsageDashboardStore((s) => s.detailTab)
  const refreshNonce = useUsageDashboardStore((s) => s.refreshNonce)
  const closeDashboard = useUsageDashboardStore((s) => s.closeDashboard)
  const setEnvFilter = useUsageDashboardStore((s) => s.setEnvFilter)
  const setProviderFilter = useUsageDashboardStore((s) => s.setProviderFilter)
  const toggleProviderFilter = useUsageDashboardStore((s) => s.toggleProviderFilter)
  const setRange = useUsageDashboardStore((s) => s.setRange)
  const setMode = useUsageDashboardStore((s) => s.setMode)
  const setScope = useUsageDashboardStore((s) => s.setScope)
  const setDetailTab = useUsageDashboardStore((s) => s.setDetailTab)
  const triggerRefresh = useUsageDashboardStore((s) => s.triggerRefresh)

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

  const environments = useMemo<readonly UsageDashboardEnvironmentDescriptor[]>(() => {
    const list: UsageDashboardEnvironmentDescriptor[] = [
      { id: 'local', label: localLabel, kind: 'local', online: true }
    ]
    runtimeEnvironments.forEach((env, index) => {
      if (!isUserManagedRuntimeEnvironment(env)) {
        return
      }
      const statusEntry = runtimeHostStatusEntry(runtimeStatuses, env.id)
      const online = !isDisconnectedRuntimeHostState(
        runtimeHostConnectionStateForEntry(statusEntry)
      )
      list.push({ id: env.id, label: remoteLabels[index] ?? env.name, kind: 'remote', online })
    })
    return list
  }, [localLabel, remoteLabels, runtimeEnvironments, runtimeStatuses])

  const [data, setData] = useState<UsageDashboardQueryResponse | null>(null)
  const [notices, setNotices] = useState<readonly UsageDashboardNotice[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const requestSeqRef = useRef(0)

  useEffect(() => {
    if (!open || mode === 'limits') {
      return
    }
    const seq = requestSeqRef.current + 1
    requestSeqRef.current = seq
    let cancelled = false
    setIsLoading(true)

    const request = {
      range,
      scope,
      provider: providerFilter,
      forceRefresh: refreshNonce > 0,
      nowMs: Date.now()
    }

    void queryUsageDashboardAcrossEnvironments({
      envFilter,
      environments,
      request,
      deps: clientDeps
    })
      .then((result) => {
        if (cancelled || requestSeqRef.current !== seq) {
          return
        }
        setData(result.data)
        setNotices(result.notices)
      })
      .catch((error: unknown) => {
        if (cancelled || requestSeqRef.current !== seq) {
          return
        }
        const detail = error instanceof Error ? error.message : String(error)
        setData(mergeUsageDashboardResponses([], request))
        setNotices([
          {
            kind: 'host-failed',
            hostId: envFilter,
            hostLabel: localLabel,
            detail
          }
        ])
      })
      .finally(() => {
        if (!cancelled && requestSeqRef.current === seq) {
          setIsLoading(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [
    open,
    mode,
    envFilter,
    providerFilter,
    range,
    scope,
    refreshNonce,
    environments,
    clientDeps,
    localLabel
  ])

  const handleRefresh = useCallback(() => {
    if (mode === 'limits') {
      void useAppStore
        .getState()
        .refreshRateLimits()
        .catch(() => undefined)
    }
    triggerRefresh()
  }, [mode, triggerRefresh])

  const displayData = useMemo(
    () =>
      data ??
      mergeUsageDashboardResponses([], {
        range,
        scope,
        provider: providerFilter
      }),
    [data, range, scope, providerFilter]
  )

  const formatNoticeText = (notice: UsageDashboardNotice): string => {
    switch (notice.kind) {
      case 'legacy-24h-skipped':
        return t(
          'usageDashboard.noticeLegacy24hSkipped',
          '{{host}} runs an older daemon and was skipped in the 24h view (7d+ aggregates automatically).',
          { host: notice.hostLabel }
        )
      case 'legacy-degraded':
        return t(
          'usageDashboard.noticeLegacyDegraded',
          '{{host}} runs an older daemon: aggregated via legacy daily stats (Antigravity and hourly buckets unavailable).',
          { host: notice.hostLabel }
        )
      case 'host-unsupported':
        return t(
          'usageDashboard.noticeHostUnsupported',
          'Update Orca on {{host}} to include its usage data here.',
          { host: notice.hostLabel }
        )
      case 'local-backend-unavailable':
        return t(
          'usageDashboard.noticeLocalBackendUnavailable',
          'Local hourly usage analytics service is not connected yet.'
        )
      case 'host-failed':
        return t(
          'usageDashboard.noticeHostFailed',
          'Could not load usage from {{host}}: {{detail}}',
          {
            host: notice.hostLabel,
            detail: notice.detail ?? t('usageDashboard.unknownError', 'Unknown error')
          }
        )
    }
  }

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
        className="flex max-h-[calc(100dvh-3rem)] flex-col overflow-hidden sm:max-w-[920px]"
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

        <div className="orca-ud-root">
          <UsageDashboardHeader
            environments={environments}
            envFilter={envFilter}
            providerFilter={providerFilter}
            scope={scope}
            range={range}
            mode={mode}
            isLoading={isLoading}
            onEnvFilterChange={setEnvFilter}
            onProviderFilterChange={setProviderFilter}
            onScopeChange={setScope}
            onRangeChange={setRange}
            onModeChange={setMode}
            onRefresh={handleRefresh}
            onClose={closeDashboard}
          />

          <div className="orca-ud-body scrollbar-sleek">
            {mode !== 'limits' && notices.length > 0 ? (
              <div className="orca-ud-notice-list" role="status">
                {notices.map((notice) => (
                  <div
                    key={`${notice.kind}::${notice.hostId}`}
                    className={
                      notice.kind === 'host-failed'
                        ? 'orca-ud-notice orca-ud-notice-error'
                        : 'orca-ud-notice'
                    }
                  >
                    <span>{formatNoticeText(notice)}</span>
                    {notice.kind === 'host-failed' ? (
                      <Button type="button" variant="ghost-muted" size="xs" onClick={handleRefresh}>
                        {t('usageDashboard.retryAction', 'Retry')}
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}

            {mode === 'limits' ? (
              <UsageDashboardLimitsView
                environments={environments}
                envFilter={envFilter}
                providerFilter={providerFilter}
                refreshNonce={refreshNonce}
              />
            ) : (
              <>
                <UsageDashboardHeroSection
                  data={displayData}
                  mode={mode}
                  providerFilter={providerFilter}
                  onToggleProvider={toggleProviderFilter}
                />
                <UsageDashboardSummarySection totals={displayData.totals} />
                <UsageDashboardDetailsTable
                  data={displayData}
                  mode={mode}
                  detailTab={detailTab}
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
