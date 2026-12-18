import React, { useMemo } from 'react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { SettingsSegmentedControl } from '@/components/settings/form-controls/SettingsSegmentedControl'
import { ProviderIcon } from '@/components/status-bar/usage/provider-usage-panel'
import type { UsageDashboardCoverage } from './usage-dashboard-client'
import type { UsageDashboardMode, UsageDashboardQueryResponse } from './usage-dashboard-contract'
import {
  formatCompactTokens,
  formatDashboardCurrency,
  formatSeriesBucketLabel,
  formatSharePercent,
  getUsageDashboardProviderMeta
} from './usage-dashboard-format'
import type { UsageDashboardDetailTab } from './usage-dashboard-store'

export type UsageDashboardDetailsTableProps = {
  readonly data: UsageDashboardQueryResponse
  readonly mode: Exclude<UsageDashboardMode, 'limits'>
  readonly detailTab: UsageDashboardDetailTab
  readonly dailyCostCoverage?: UsageDashboardCoverage
  readonly legacyOnlyDailyCostBucketKeys?: readonly string[]
  readonly onDetailTabChange: (tab: UsageDashboardDetailTab) => void
}

export const UsageDashboardDetailsTable = React.memo(function UsageDashboardDetailsTable({
  data,
  mode,
  detailTab,
  dailyCostCoverage = 'full',
  legacyOnlyDailyCostBucketKeys,
  onDetailTabChange
}: UsageDashboardDetailsTableProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const isCost = mode === 'cost'
  const dailyCostUnavailable = dailyCostCoverage === 'unavailable'
  const dailyCostPartial = dailyCostCoverage === 'partial'

  const legacyOnlyBucketKeySet = useMemo(
    () => (legacyOnlyDailyCostBucketKeys ? new Set(legacyOnlyDailyCostBucketKeys) : null),
    [legacyOnlyDailyCostBucketKeys]
  )

  const timeColumnLabel =
    data.granularity === 'hour'
      ? t('usageDashboard.detailsTabHour', 'Hour')
      : t('usageDashboard.detailsTabDay', 'Day')

  const detailTabOptions: readonly { value: UsageDashboardDetailTab; label: string }[] = [
    { value: 'model', label: t('usageDashboard.detailsTabModel', 'Model') },
    { value: 'time', label: timeColumnLabel }
  ]

  const sortedModels = useMemo(
    () =>
      [...data.models].sort((left, right) =>
        isCost
          ? right.costUsd - left.costUsd || right.totalProcessedTokens - left.totalProcessedTokens
          : right.totalProcessedTokens - left.totalProcessedTokens || right.costUsd - left.costUsd
      ),
    [data.models, isCost]
  )

  const reversedSeries = useMemo(() => data.series.toReversed(), [data.series])

  const maxModelMetric = useMemo(
    () =>
      Math.max(1, ...sortedModels.map((row) => (isCost ? row.costUsd : row.totalProcessedTokens))),
    [sortedModels, isCost]
  )

  const maxBucketMetric = useMemo(
    () =>
      Math.max(
        1,
        ...reversedSeries.map((bucket) =>
          isCost && !dailyCostUnavailable ? bucket.totalCostUsd : bucket.totalTokens
        )
      ),
    [reversedSeries, isCost, dailyCostUnavailable]
  )

  const modernDailyCostTotal = useMemo(
    () => reversedSeries.reduce((sum, bucket) => sum + bucket.totalCostUsd, 0),
    [reversedSeries]
  )

  const totalMetric = isCost ? data.totals.costUsd : data.totals.totalProcessedTokens
  const timeShareDenominator = isCost
    ? dailyCostPartial
      ? modernDailyCostTotal
      : data.totals.costUsd
    : data.totals.totalProcessedTokens

  return (
    <section>
      <div className="orca-ud-details-header">
        <div className="orca-ud-section-title">{t('usageDashboard.detailsHeading', 'Details')}</div>
        <SettingsSegmentedControl
          value={detailTab}
          onChange={onDetailTabChange}
          options={detailTabOptions}
          size="sm"
          ariaLabel={t('usageDashboard.detailsTabAria', 'Breakdown view')}
        />
      </div>

      {detailTab === 'time' && (dailyCostPartial || dailyCostUnavailable) ? (
        <div
          className="orca-ud-details-note orca-fm-fade-up"
          data-testid="usage-details-coverage-note"
        >
          {dailyCostPartial
            ? t(
                'usageDashboard.detailsDailyCostPartialNote',
                'Daily cost and cost share reflect modern hosts only (excludes legacy hosts); token counts include all hosts.'
              )
            : t(
                'usageDashboard.detailsDailyCostUnavailableNote',
                'Daily cost breakdown is unavailable from legacy daemon snapshots; token counts include all hosts.'
              )}
        </div>
      ) : null}

      <div className="orca-ud-table-wrap scrollbar-sleek" data-testid="usage-details-table-wrap">
        <table className="orca-ud-table">
          <thead>
            <tr>
              <th>#</th>
              <th>
                {detailTab === 'model' ? t('usageDashboard.colModel', 'Model') : timeColumnLabel}
              </th>
              <th className="orca-ud-num">{t('usageDashboard.colCost', 'Cost')}</th>
              <th className="orca-ud-num">{t('usageDashboard.colShare', 'Share')}</th>
              <th className="orca-ud-num">{t('usageDashboard.colTokens', 'Tokens')}</th>
            </tr>
          </thead>
          <tbody key={detailTab} className="orca-fm-fade-up">
            {detailTab === 'model' ? (
              sortedModels.length === 0 ? (
                <tr>
                  <td colSpan={5} className="orca-ud-empty-state">
                    {t('usageDashboard.detailsEmpty', 'No usage records in this view')}
                  </td>
                </tr>
              ) : (
                sortedModels.map((row, index) => {
                  const meta = getUsageDashboardProviderMeta(row.provider)
                  const metricVal = isCost ? row.costUsd : row.totalProcessedTokens
                  const barPct = Math.max(2, (metricVal / maxModelMetric) * 100)
                  const hasMergedTiers =
                    row.rawModels.length > 1 ||
                    (row.rawModels.length === 1 && row.rawModels[0] !== row.model)

                  return (
                    <tr key={`${row.provider}::${row.model}`}>
                      <td className="orca-ud-rank">{index + 1}</td>
                      <td>
                        <div className="orca-ud-model-cell">
                          <div className="orca-ud-model-name-row">
                            <ProviderIcon
                              provider={row.provider === 'opencode' ? 'opencode-go' : row.provider}
                              size={14}
                            />
                            <span>{row.model}</span>
                            {hasMergedTiers ? (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <span className="orca-ud-tag" tabIndex={0}>
                                    {t('usageDashboard.mergedTiersBadge', '{{count}} tiers', {
                                      count: row.rawModels.length
                                    })}
                                  </span>
                                </TooltipTrigger>
                                <TooltipContent side="top" sideOffset={4}>
                                  {t(
                                    'usageDashboard.mergedTiersTooltip',
                                    'Merged from: {{models}}',
                                    {
                                      models: row.rawModels.join(', ')
                                    }
                                  )}
                                </TooltipContent>
                              </Tooltip>
                            ) : null}
                            {row.unpriced ? (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <span className="orca-ud-tag" tabIndex={0}>
                                    {t('usageDashboard.unpricedTag', 'Unpriced')}
                                  </span>
                                </TooltipTrigger>
                                <TooltipContent side="top" sideOffset={4}>
                                  {t(
                                    'usageDashboard.unpricedTooltip',
                                    'No official API rate recorded for this model; cost is counted as US$0.00.'
                                  )}
                                </TooltipContent>
                              </Tooltip>
                            ) : null}
                          </div>
                          <div className="orca-ud-model-bar-track">
                            <div
                              className="orca-ud-model-bar-fill"
                              style={{
                                width: `${barPct.toFixed(1)}%`,
                                backgroundColor: meta.colorVar
                              }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="orca-ud-num orca-ud-cost-cell">
                        {formatDashboardCurrency(row.costUsd, intlLocale)}
                      </td>
                      <td className="orca-ud-num orca-ud-share-cell">
                        {formatSharePercent(metricVal, totalMetric)}
                      </td>
                      <td className="orca-ud-num orca-ud-tok-cell">
                        {formatCompactTokens(row.totalProcessedTokens)}
                      </td>
                    </tr>
                  )
                })
              )
            ) : reversedSeries.length === 0 ? (
              <tr>
                <td colSpan={5} className="orca-ud-empty-state">
                  {t('usageDashboard.detailsEmpty', 'No usage records in this view')}
                </td>
              </tr>
            ) : (
              reversedSeries.map((bucket, index) => {
                const isLegacyOnlyBucket =
                  dailyCostPartial &&
                  (legacyOnlyBucketKeySet !== null
                    ? legacyOnlyBucketKeySet.has(bucket.bucketKey)
                    : bucket.totalTokens > 0 && bucket.totalCostUsd === 0)
                const hideCostCell = dailyCostUnavailable || isLegacyOnlyBucket
                const hideCostMetric = isCost && hideCostCell
                const metricVal = isCost ? bucket.totalCostUsd : bucket.totalTokens
                const barPct =
                  !hideCostMetric && metricVal > 0
                    ? Math.max(2, (metricVal / maxBucketMetric) * 100)
                    : 0
                return (
                  <tr
                    key={`${bucket.bucketKey}::${bucket.bucketStartMs}`}
                    data-bucket-key={bucket.bucketKey}
                  >
                    <td className="orca-ud-rank">{index + 1}</td>
                    <td>
                      <div className="orca-ud-model-cell">
                        <div className="orca-ud-model-name-row">
                          <span>
                            {formatSeriesBucketLabel(
                              bucket,
                              data.granularity,
                              intlLocale,
                              data.series
                            )}
                          </span>
                        </div>
                        <div className="orca-ud-model-bar-track">
                          {barPct > 0 ? (
                            <div
                              className="orca-ud-model-bar-fill"
                              style={{
                                width: `${barPct.toFixed(1)}%`,
                                backgroundColor: 'var(--foreground)'
                              }}
                            />
                          ) : null}
                        </div>
                      </div>
                    </td>
                    <td className="orca-ud-num orca-ud-cost-cell">
                      {hideCostCell
                        ? '—'
                        : formatDashboardCurrency(bucket.totalCostUsd, intlLocale)}
                    </td>
                    <td className="orca-ud-num orca-ud-share-cell">
                      {hideCostMetric ? '—' : formatSharePercent(metricVal, timeShareDenominator)}
                    </td>
                    <td className="orca-ud-num orca-ud-tok-cell">
                      {formatCompactTokens(bucket.totalTokens)}
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  )
})
