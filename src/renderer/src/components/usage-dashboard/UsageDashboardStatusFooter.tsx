import React from 'react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { formatLocalDayKey } from './usage-dashboard-buckets'

export type UsageDashboardStatusFooterProps = {
  readonly coveredHostCount: number
  readonly totalTargetHostCount: number
  readonly oldestVerifiedAtMs: number | null
  readonly oldestObservedAtMs: number | null
  readonly nowMs: number
  readonly isPartialCoverage: boolean
  readonly isStale: boolean
  readonly isStaleWindow: boolean
  readonly isValidating: boolean
  readonly isBuilding: boolean
  readonly hasPendingHosts: boolean
  readonly allScopeAdmitted: boolean
  readonly cacheCleared: boolean
  readonly cacheClearFailed: boolean
  readonly externalScopeRevoked: boolean
  readonly externalScopeRevoking: boolean
  readonly externalScopeRevokeFailed: boolean
  readonly clearingCache: boolean
  readonly onClearCache: () => void
  readonly onRevokeAllScope: () => void
}

function formatFooterTimestamp(ms: number, nowMs: number, intlLocale: string): string {
  const date = new Date(ms)
  const isCrossDay = formatLocalDayKey(date) !== formatLocalDayKey(new Date(nowMs))
  try {
    return new Intl.DateTimeFormat(
      intlLocale,
      isCrossDay
        ? { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }
        : { hour: '2-digit', minute: '2-digit' }
    ).format(date)
  } catch {
    return isCrossDay
      ? date.toISOString().slice(0, 16).replace('T', ' ')
      : date.toISOString().slice(11, 16)
  }
}

export const UsageDashboardStatusFooter = React.memo(function UsageDashboardStatusFooter({
  coveredHostCount,
  totalTargetHostCount,
  oldestVerifiedAtMs,
  oldestObservedAtMs,
  nowMs,
  isPartialCoverage,
  isStale,
  isStaleWindow,
  isValidating,
  isBuilding,
  hasPendingHosts,
  allScopeAdmitted,
  cacheCleared,
  cacheClearFailed,
  externalScopeRevoked,
  externalScopeRevoking,
  externalScopeRevokeFailed,
  clearingCache,
  onClearCache,
  onRevokeAllScope
}: UsageDashboardStatusFooterProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()

  const verifiedText =
    oldestVerifiedAtMs !== null
      ? formatFooterTimestamp(oldestVerifiedAtMs, nowMs, intlLocale)
      : null
  const observedText =
    oldestObservedAtMs !== null && oldestObservedAtMs !== oldestVerifiedAtMs
      ? formatFooterTimestamp(oldestObservedAtMs, nowMs, intlLocale)
      : null
  const showRevokeButton = allScopeAdmitted || externalScopeRevokeFailed || externalScopeRevoking

  return (
    <footer className="orca-ud-status-footer" data-testid="usage-dashboard-status-footer">
      <div className="orca-ud-status-meta">
        {totalTargetHostCount > 0 ? (
          <span data-testid="usage-dashboard-coverage-status">
            {t('usageDashboard.footerCoverageHosts', 'Covered {{covered}}/{{total}} hosts', {
              covered: coveredHostCount,
              total: totalTargetHostCount
            })}
          </span>
        ) : null}

        {verifiedText ? (
          <span data-testid="usage-dashboard-freshness-time">
            {t('usageDashboard.footerVerifiedAt', 'Verified {{time}}', { time: verifiedText })}
          </span>
        ) : null}

        {observedText ? (
          <span data-testid="usage-dashboard-observed-time">
            {t('usageDashboard.footerObservedAt', 'Observed {{time}}', { time: observedText })}
          </span>
        ) : null}

        {isBuilding ? (
          <span className="orca-ud-status-pill" data-testid="usage-dashboard-building-badge">
            {t('usageDashboard.footerStateBuilding', 'Building index…')}
          </span>
        ) : isValidating ? (
          <span className="orca-ud-status-pill" data-testid="usage-dashboard-updating-badge">
            {t('usageDashboard.footerStateUpdating', 'Updating…')}
          </span>
        ) : hasPendingHosts ? (
          <span className="orca-ud-status-pill">
            {t('usageDashboard.footerStateWaiting', 'Waiting for hosts…')}
          </span>
        ) : null}

        {isStaleWindow ? (
          <span className="orca-ud-status-pill" data-testid="usage-dashboard-stale-badge">
            {t('usageDashboard.footerStateStaleWindow', 'Previous window')}
          </span>
        ) : isStale ? (
          <span className="orca-ud-status-pill" data-testid="usage-dashboard-stale-badge">
            {t('usageDashboard.footerStateStale', 'Stale')}
          </span>
        ) : null}

        {isPartialCoverage ? (
          <span className="orca-ud-status-pill" data-testid="usage-dashboard-partial-badge">
            {t('usageDashboard.footerPartialCoverage', 'Partial coverage')}
          </span>
        ) : null}

        {cacheCleared ? (
          <span
            className="orca-ud-status-feedback"
            data-testid="usage-dashboard-cache-cleared-feedback"
            role="status"
          >
            {t('usageDashboard.cacheClearedFeedback', 'Local cache cleared')}
          </span>
        ) : null}

        {cacheClearFailed ? (
          <span
            className="orca-ud-status-feedback"
            data-testid="usage-dashboard-cache-clear-error"
            role="alert"
          >
            {t('usageDashboard.clearCacheFailed', 'Could not clear local cache. Try again.')}
          </span>
        ) : null}

        {externalScopeRevoked ? (
          <span
            className="orca-ud-status-feedback"
            data-testid="usage-dashboard-external-revoked-feedback"
            role="status"
          >
            {t('usageDashboard.externalScopeRevokedFeedback', 'External session tracking stopped')}
          </span>
        ) : null}

        {externalScopeRevokeFailed ? (
          <span
            className="orca-ud-status-feedback"
            data-testid="usage-dashboard-revoke-all-scope-error"
            role="alert"
          >
            {t(
              'usageDashboard.revokeAllScopeFailed',
              'Could not stop external session persistence. Try again.'
            )}
          </span>
        ) : null}
      </div>

      <div className="orca-ud-status-actions">
        {showRevokeButton ? (
          <Button
            type="button"
            variant="ghost-muted"
            size="xs"
            disabled={externalScopeRevoking}
            data-testid="usage-dashboard-revoke-all-scope-btn"
            onClick={onRevokeAllScope}
          >
            {externalScopeRevoking
              ? t('usageDashboard.revokeAllScopeRevoking', 'Stopping…')
              : t('usageDashboard.revokeAllScopeAction', 'Revoke external sessions')}
          </Button>
        ) : null}

        <Button
          type="button"
          variant="ghost-muted"
          size="xs"
          disabled={clearingCache}
          data-testid="usage-dashboard-clear-cache-btn"
          onClick={onClearCache}
        >
          {clearingCache
            ? t('usageDashboard.clearCacheClearing', 'Clearing…')
            : t('usageDashboard.clearCacheAction', 'Clear cache')}
        </Button>
      </div>
    </footer>
  )
})
