import React from 'react'
import { Loader2 } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import type { ForkPresenceState } from '@/components/fork-motion'
import '@/components/fork-motion/fork-motion.css'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import type { UsageDashboardClientDeps } from './usage-dashboard-client'
import { restoreUsageDashboardReturnFocus } from './usage-dashboard-store'
import { UsageDashboardDetailsTable } from './UsageDashboardDetailsTable'
import { UsageDashboardHeader } from './UsageDashboardHeader'
import { UsageDashboardHeroSection } from './UsageDashboardHeroSection'
import { UsageDashboardLimitsView } from './UsageDashboardLimitsView'
import { UsageDashboardNoticeList } from './UsageDashboardNoticeList'
import { UsageDashboardStatusFooter } from './UsageDashboardStatusFooter'
import { UsageDashboardSummarySection } from './UsageDashboardSummarySection'
import type { UsageDashboardDataController } from './data/controller'
import type { UsageDashboardControllerDeps } from './data/types'
import { useUsageDashboardModalController } from './data/use-usage-dashboard-modal-controller'
import './usage-dashboard.css'

export type UsageDashboardModalProps = {
  /** Optional dependency injection for isolated unit tests. */
  readonly clientDeps?: UsageDashboardClientDeps | UsageDashboardControllerDeps
  /** Optional controller injection for persistent close/reopen and perf tests. */
  readonly controller?: UsageDashboardDataController
  /** Optional web-client override for isolated unit tests. */
  readonly isWebClientOverride?: boolean
  /** Optional host presence phase for coordinated modal exit animation. */
  readonly presenceState?: ForkPresenceState
  /** Optional callback fired when modal exit animation settles. */
  readonly onExitAnimationEnd?: (event: React.AnimationEvent<HTMLDivElement>) => void
}

export default function UsageDashboardModal({
  clientDeps,
  controller: controllerOverride,
  isWebClientOverride,
  presenceState,
  onExitAnimationEnd
}: UsageDashboardModalProps = {}): React.JSX.Element {
  const t = useTranslate()
  const state = useUsageDashboardModalController({
    clientDeps,
    controllerOverride,
    isWebClientOverride
  })
  const headerIsLoading = state.mode === 'limits' ? state.limitsLoading : state.view.isRefreshing

  return (
    <Dialog
      open={state.open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          state.closeDashboard()
        }
      }}
    >
      <DialogContent
        surface="opaque-panel"
        showCloseButton={false}
        inert={!state.open || undefined}
        data-ud-modal="true"
        data-fm-state={presenceState}
        onAnimationEnd={(event) => {
          if (!state.open && event.target === event.currentTarget) {
            onExitAnimationEnd?.(event)
          }
        }}
        onCloseAutoFocus={(event) => {
          if (restoreUsageDashboardReturnFocus()) {
            event.preventDefault()
          } else if (
            document.activeElement &&
            document.activeElement !== document.body &&
            document.activeElement !== document.documentElement
          ) {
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
            environments={state.environments}
            envFilter={state.effectiveEnvFilter}
            providerFilter={state.providerFilter}
            scope={state.scope}
            range={state.range}
            mode={state.mode}
            isLoading={headerIsLoading}
            onEnvFilterChange={state.setEnvFilter}
            onProviderFilterChange={state.setProviderFilter}
            onScopeChange={state.setScope}
            onRangeChange={state.setRange}
            onModeChange={state.setMode}
            onRefresh={state.handleRefresh}
            onClose={state.closeDashboard}
          />

          <div className="orca-ud-body scrollbar-sleek">
            {state.isUsageMode ? (
              <UsageDashboardNoticeList
                notices={state.view.notices}
                pendingHostLabels={state.view.pendingHostLabels}
                onRetryHost={state.handleRetryHost}
              />
            ) : null}

            {state.mode === 'limits' ? (
              <div key="limits" className="orca-fm-fade-up orca-ud-view-stack">
                <UsageDashboardLimitsView
                  environments={state.environments}
                  envFilter={state.effectiveEnvFilter}
                  providerFilter={state.providerFilter}
                  refreshRequest={state.refreshRequest}
                  onConsumeRefreshRequest={state.consumeRefreshRequest}
                  onLoadingChange={state.setLimitsLoading}
                  limitsLease={state.activeController.limitsLease}
                />
              </div>
            ) : state.view.isLoading ? (
              <div
                key="loading"
                className="orca-fm-fade-up orca-ud-loading-state"
                role="status"
                data-testid="usage-dashboard-loading"
              >
                <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
                <span>{t('usageDashboard.loadingUsage', 'Loading usage data…')}</span>
              </div>
            ) : state.view.data === null ? (
              state.view.cacheClearing || state.clearingCache ? (
                <div
                  key="cache-clearing"
                  className="orca-fm-fade-up orca-ud-loading-state"
                  role="status"
                  data-testid="usage-dashboard-cache-clearing-empty"
                >
                  <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
                  <span>
                    {t('usageDashboard.noticeCacheClearingEmpty', 'Clearing local usage cache…')}
                  </span>
                </div>
              ) : state.view.cacheClearFailed ? (
                <div
                  key="cache-clear-failed"
                  className="orca-fm-fade-up orca-ud-empty-state"
                  role="alert"
                  data-testid="usage-dashboard-cache-clear-failed-empty"
                >
                  {t(
                    'usageDashboard.noticeCacheClearFailedEmpty',
                    'Could not clear local usage cache. Try again or refresh to reload data.'
                  )}
                </div>
              ) : state.view.cacheCleared ? (
                <div
                  key="cache-cleared"
                  className="orca-fm-fade-up orca-ud-empty-state"
                  role="status"
                  data-testid="usage-dashboard-cache-cleared-empty"
                >
                  {t(
                    'usageDashboard.noticeCacheClearedEmpty',
                    'Local usage cache cleared. Refresh to load fresh data.'
                  )}
                </div>
              ) : (
                <div key="empty" className="orca-fm-fade-up orca-ud-empty-state" role="status">
                  {t('usageDashboard.detailsEmpty', 'No usage records in this view')}
                </div>
              )
            ) : (
              <div key="usage" className="orca-fm-fade-up orca-ud-view-stack">
                <UsageDashboardHeroSection
                  data={state.view.data}
                  mode={state.mode}
                  providerFilter={state.providerFilter}
                  dailyCostCoverage={state.view.degraded.dailyCostCoverage}
                  legacyOnlyDailyCostProviders={state.view.degraded.legacyOnlyDailyCostProviders}
                  legacyOnlyCostBucketKeys={state.legacyOnlyCostBucketKeys}
                  onToggleProvider={state.toggleProviderFilter}
                />
                <UsageDashboardSummarySection
                  totals={state.view.data.totals}
                  degraded={state.view.degraded}
                />
                <UsageDashboardDetailsTable
                  data={state.view.data}
                  mode={state.mode}
                  detailTab={state.detailTab}
                  dailyCostCoverage={state.view.degraded.dailyCostCoverage}
                  legacyOnlyDailyCostBucketKeys={state.view.degraded.legacyOnlyDailyCostBucketKeys}
                  onDetailTabChange={state.setDetailTab}
                />
              </div>
            )}

            {state.isUsageMode ? (
              <UsageDashboardStatusFooter
                coveredHostCount={state.view.coveredHostCount}
                totalTargetHostCount={state.view.totalTargetHostCount}
                oldestVerifiedAtMs={state.view.oldestVerifiedAtMs}
                oldestObservedAtMs={state.view.oldestObservedAtMs}
                nowMs={state.view.nowMs}
                isPartialCoverage={state.view.isPartialCoverage}
                isStale={state.view.isStale}
                isStaleWindow={state.view.isStaleWindow}
                isValidating={state.view.isValidating}
                isBuilding={state.view.isBuilding}
                hasPendingHosts={state.view.pendingHostLabels.length > 0}
                allScopeAdmitted={state.view.allScopeAdmitted}
                cacheCleared={state.view.cacheCleared}
                cacheClearFailed={state.view.cacheClearFailed}
                externalScopeRevoked={state.view.externalScopeRevoked}
                externalScopeRevoking={state.view.externalScopeRevoking}
                externalScopeRevokeFailed={state.view.externalScopeRevokeFailed}
                clearingCache={state.clearingCache || state.view.cacheClearing}
                onClearCache={state.handleClearCache}
                onRevokeAllScope={state.handleRevokeAllScope}
              />
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
