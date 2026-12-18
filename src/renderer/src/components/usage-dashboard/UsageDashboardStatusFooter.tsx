import React from 'react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'

export type UsageDashboardStatusFooterProps = {
  readonly coveredHostCount: number
  readonly totalTargetHostCount: number
  readonly oldestVerifiedAtMs: number | null
  readonly latestObservedAtMs: number | null
  readonly isPartialCoverage: boolean
  readonly isValidating: boolean
  readonly isBuilding: boolean
  readonly hasPendingHosts: boolean
  readonly allScopeAdmitted: boolean
  readonly cacheCleared: boolean
  readonly externalScopeRevoked: boolean
  readonly clearingCache: boolean
  readonly onClearCache: () => void
  readonly onRevokeAllScope: () => void
}

function formatFooterClock(ms: number, intlLocale: string): string {
  try {
    return new Intl.DateTimeFormat(intlLocale, {
      hour: '2-digit',
      minute: '2-digit'
    }).format(new Date(ms))
  } catch {
    return new Date(ms).toISOString().slice(11, 16)
  }
}

export const UsageDashboardStatusFooter = React.memo(function UsageDashboardStatusFooter({
  coveredHostCount,
  totalTargetHostCount,
  oldestVerifiedAtMs,
  latestObservedAtMs,
  isPartialCoverage,
  isValidating,
  isBuilding,
  hasPendingHosts,
  allScopeAdmitted,
  cacheCleared,
  externalScopeRevoked,
  clearingCache,
  onClearCache,
  onRevokeAllScope
}: UsageDashboardStatusFooterProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()

  const verifiedText =
    oldestVerifiedAtMs !== null ? formatFooterClock(oldestVerifiedAtMs, intlLocale) : null
  const observedText =
    latestObservedAtMs !== null && latestObservedAtMs !== oldestVerifiedAtMs
      ? formatFooterClock(latestObservedAtMs, intlLocale)
      : null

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
          <span>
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
        ) : isPartialCoverage ? (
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

        {externalScopeRevoked ? (
          <span
            className="orca-ud-status-feedback"
            data-testid="usage-dashboard-external-revoked-feedback"
            role="status"
          >
            {t('usageDashboard.externalScopeRevokedFeedback', 'External session tracking stopped')}
          </span>
        ) : null}
      </div>

      <div className="orca-ud-status-actions">
        {allScopeAdmitted ? (
          <Button
            type="button"
            variant="ghost-muted"
            size="xs"
            data-testid="usage-dashboard-revoke-all-scope-btn"
            onClick={onRevokeAllScope}
          >
            {t('usageDashboard.revokeAllScopeAction', 'Revoke external sessions')}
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
