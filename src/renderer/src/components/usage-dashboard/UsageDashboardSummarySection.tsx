import React from 'react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { FULL_DEGRADED_FLAGS, type UsageDashboardDegradedFlags } from './usage-dashboard-client'
import type { UsageDashboardQueryResponse } from './usage-dashboard-contract'
import { formatCompactTokens, formatDashboardCurrency } from './usage-dashboard-format'

export type UsageDashboardSummarySectionProps = {
  readonly totals: UsageDashboardQueryResponse['totals']
  readonly degraded?: UsageDashboardDegradedFlags
}

function segmentWidthPercent(part: number, total: number): number {
  if (total <= 0 || part <= 0) {
    return 0
  }
  return Math.max(1.2, (part / total) * 100)
}

export const UsageDashboardSummarySection = React.memo(function UsageDashboardSummarySection({
  totals,
  degraded = FULL_DEGRADED_FLAGS
}: UsageDashboardSummarySectionProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()

  const cachedInputTotal = totals.cacheReadTokens + totals.cacheWriteTokens
  const showCacheWrite = totals.cacheWriteTokens > 0
  const total = totals.totalProcessedTokens

  const uncachedPct = segmentWidthPercent(totals.uncachedInputTokens, total)
  const cacheReadPct = segmentWidthPercent(totals.cacheReadTokens, total)
  const cacheWritePct = showCacheWrite ? segmentWidthPercent(totals.cacheWriteTokens, total) : 0
  const outputPct = segmentWidthPercent(totals.outputTokens, total)

  const cacheSavingsUnavailable = degraded.cacheSavingsCoverage === 'unavailable'
  const cacheSavingsPartial = degraded.cacheSavingsCoverage === 'partial'

  const cacheReadLabel = degraded.combinedCacheReadWrite
    ? showCacheWrite
      ? t('usageDashboard.typeCacheReadInclLegacyWrite', 'Cache read (incl. legacy write)')
      : t('usageDashboard.typeCachedCombined', 'Cached input (read + write)')
    : t('usageDashboard.typeCacheRead', 'Cache read')

  return (
    <>
      <section>
        <div className="orca-ud-section-title">{t('usageDashboard.totalsHeading', 'Totals')}</div>
        <div className="orca-ud-kpi-grid">
          <div className="orca-ud-kpi-item">
            <span className="orca-ud-kpi-label">
              {t('usageDashboard.kpiTokensProcessed', 'Tokens processed')}
            </span>
            <span className="orca-ud-kpi-value">
              {formatCompactTokens(totals.totalProcessedTokens)}
            </span>
          </div>
          <div className="orca-ud-kpi-item">
            <span className="orca-ud-kpi-label">
              {t('usageDashboard.kpiCachedInput', 'Cached input')}
            </span>
            <span className="orca-ud-kpi-value">{formatCompactTokens(cachedInputTotal)}</span>
          </div>
          <div className="orca-ud-kpi-item">
            <span className="orca-ud-kpi-label">
              {t('usageDashboard.kpiUncachedInput', 'Uncached input')}
            </span>
            <span className="orca-ud-kpi-value">
              {formatCompactTokens(totals.uncachedInputTokens)}
            </span>
          </div>
          <div className="orca-ud-kpi-item">
            <span className="orca-ud-kpi-label">{t('usageDashboard.kpiOutput', 'Output')}</span>
            <span className="orca-ud-kpi-value">{formatCompactTokens(totals.outputTokens)}</span>
          </div>
          <div className="orca-ud-kpi-item">
            <span className="orca-ud-kpi-label">
              {t('usageDashboard.kpiCacheSavings', 'Cache savings')}
            </span>
            {cacheSavingsUnavailable ? (
              <span
                className="orca-ud-kpi-value orca-ud-kpi-unavailable"
                data-testid="usage-cache-savings-value"
                title={t(
                  'usageDashboard.cacheSavingsUnavailableTooltip',
                  'Cache savings are unavailable from legacy daemon snapshots.'
                )}
              >
                —
              </span>
            ) : (
              <span
                className="orca-ud-kpi-value orca-ud-savings"
                data-testid="usage-cache-savings-value"
                title={
                  cacheSavingsPartial
                    ? t(
                        'usageDashboard.cacheSavingsPartialTooltip',
                        'Includes modern hosts only; legacy daemon snapshots do not report cache savings.'
                      )
                    : undefined
                }
              >
                {formatDashboardCurrency(totals.cacheSavingsUsd, intlLocale)}
              </span>
            )}
            {cacheSavingsUnavailable ? (
              <span className="orca-ud-kpi-note">
                {t('usageDashboard.unavailableOnLegacy', 'Unavailable on legacy')}
              </span>
            ) : cacheSavingsPartial ? (
              <span className="orca-ud-kpi-note">
                {t('usageDashboard.excludesLegacyHosts', 'Excludes legacy hosts')}
              </span>
            ) : null}
          </div>
        </div>
      </section>

      <section>
        <div className="orca-ud-section-title">
          {t('usageDashboard.tokensByTypeHeading', 'Tokens by type')}
        </div>
        <div className="orca-ud-type-track" aria-hidden="true">
          {uncachedPct > 0 ? (
            <div
              className="orca-ud-type-seg orca-ud-seg-uncached"
              style={{ width: `${uncachedPct.toFixed(2)}%` }}
            />
          ) : null}
          {cacheReadPct > 0 ? (
            <div
              className="orca-ud-type-seg orca-ud-seg-cached"
              style={{ width: `${cacheReadPct.toFixed(2)}%` }}
            />
          ) : null}
          {cacheWritePct > 0 ? (
            <div
              className="orca-ud-type-seg orca-ud-seg-cache-write"
              style={{ width: `${cacheWritePct.toFixed(2)}%` }}
            />
          ) : null}
          {outputPct > 0 ? (
            <div
              className="orca-ud-type-seg orca-ud-seg-output"
              style={{ width: `${outputPct.toFixed(2)}%` }}
            />
          ) : null}
        </div>

        <div className="orca-ud-type-legend">
          <span className="orca-ud-legend-item">
            <span className="orca-ud-legend-swatch orca-ud-seg-uncached" />
            <span>{t('usageDashboard.typeUncachedInput', 'Uncached input')}</span>
            <span className="orca-ud-legend-val">
              {formatCompactTokens(totals.uncachedInputTokens)}
            </span>
          </span>
          <span className="orca-ud-legend-item">
            <span className="orca-ud-legend-swatch orca-ud-seg-cached" />
            <span>{cacheReadLabel}</span>
            <span className="orca-ud-legend-val">
              {formatCompactTokens(totals.cacheReadTokens)}
            </span>
          </span>
          {showCacheWrite ? (
            <span className="orca-ud-legend-item">
              <span className="orca-ud-legend-swatch orca-ud-seg-cache-write" />
              <span>{t('usageDashboard.typeCacheWrite', 'Cache write')}</span>
              <span className="orca-ud-legend-val">
                {formatCompactTokens(totals.cacheWriteTokens)}
              </span>
            </span>
          ) : null}
          <span className="orca-ud-legend-item">
            <span className="orca-ud-legend-swatch orca-ud-seg-output" />
            <span>{t('usageDashboard.typeOutput', 'Output')}</span>
            <span className="orca-ud-legend-val">{formatCompactTokens(totals.outputTokens)}</span>
          </span>
        </div>
      </section>
    </>
  )
})
