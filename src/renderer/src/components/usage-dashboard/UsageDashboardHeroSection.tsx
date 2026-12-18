import React, { useMemo } from 'react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { OdometerNumber } from '@/components/fork-motion'
import { ProviderIcon } from '@/components/status-bar/usage/provider-usage-panel'
import type { UsageDashboardCoverage } from './usage-dashboard-client'
import type {
  UsageDashboardMode,
  UsageDashboardProviderId,
  UsageDashboardQueryResponse
} from './usage-dashboard-contract'
import {
  formatCompactTokens,
  formatDashboardCurrency,
  formatSharePercent,
  getUsageDashboardProviderMeta
} from './usage-dashboard-format'
import {
  buildCompactTokensOdometerSpec,
  buildCurrencyOdometerSpec
} from './usage-dashboard-odometer'
import type { UsageDashboardProviderFilter } from './usage-dashboard-store'
import { UsageSplineChart } from './UsageSplineChart'

export type UsageDashboardHeroSectionProps = {
  readonly data: UsageDashboardQueryResponse
  readonly mode: Exclude<UsageDashboardMode, 'limits'>
  readonly providerFilter: UsageDashboardProviderFilter
  readonly dailyCostCoverage?: UsageDashboardCoverage
  readonly legacyOnlyDailyCostProviders?: readonly UsageDashboardProviderId[]
  readonly legacyOnlyCostBucketKeys?: ReadonlySet<string>
  readonly onToggleProvider: (provider: UsageDashboardProviderId) => void
}

export const UsageDashboardHeroSection = React.memo(function UsageDashboardHeroSection({
  data,
  mode,
  providerFilter,
  dailyCostCoverage = 'full',
  legacyOnlyDailyCostProviders,
  legacyOnlyCostBucketKeys,
  onToggleProvider
}: UsageDashboardHeroSectionProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const isCost = mode === 'cost'

  const sortedProviders = useMemo(
    () =>
      [...data.providers].sort((left, right) =>
        isCost
          ? right.costUsd - left.costUsd || right.totalProcessedTokens - left.totalProcessedTokens
          : right.totalProcessedTokens - left.totalProcessedTokens || right.costUsd - left.costUsd
      ),
    [data.providers, isCost]
  )

  const providerIds = useMemo(() => sortedProviders.map((row) => row.provider), [sortedProviders])

  const heroPrimaryValue = isCost
    ? formatDashboardCurrency(data.totals.costUsd, intlLocale)
    : formatCompactTokens(data.totals.totalProcessedTokens)

  const heroPrimarySpec = isCost
    ? buildCurrencyOdometerSpec(data.totals.costUsd, intlLocale)
    : buildCompactTokensOdometerSpec(data.totals.totalProcessedTokens)

  const formatSessionCount = (count: number): string =>
    count === 1
      ? t('usageDashboard.sessionCountSingular', '{{count}} session', { count })
      : t('usageDashboard.sessionCountPlural', '{{count}} sessions', { count })

  const renderSessionCountOdometer = (count: number): React.JSX.Element => {
    const formatted = formatSessionCount(count)
    const token = String(count)
    const idx = formatted.indexOf(token)
    if (idx === -1) {
      return <>{formatted}</>
    }
    return (
      <OdometerNumber
        value={count}
        locale="en-US"
        formatOptions={{ useGrouping: false, maximumFractionDigits: 0 }}
        prefix={formatted.slice(0, idx)}
        suffix={formatted.slice(idx + token.length)}
      />
    )
  }

  return (
    <section className="orca-ud-hero-grid">
      <div className="orca-ud-hero-col">
        <div className="orca-ud-hero-value">
          <span className="sr-only" data-testid="usage-hero-total">
            {heroPrimaryValue}
          </span>
          <span aria-hidden="true" data-testid="usage-hero-odometer">
            <OdometerNumber {...heroPrimarySpec} />
          </span>
        </div>
        <div className="orca-ud-hero-sub" data-testid="usage-hero-sessions">
          {renderSessionCountOdometer(data.totalSessionCount)}
        </div>

        <div className="orca-ud-provider-list">
          {sortedProviders.length === 0 ? (
            <div className="text-xs text-muted-foreground">
              {t('usageDashboard.noProvidersInRange', 'No provider activity in this time range')}
            </div>
          ) : (
            sortedProviders.map((row) => {
              const meta = getUsageDashboardProviderMeta(row.provider)
              const selected = providerFilter === row.provider
              const share = isCost
                ? formatSharePercent(row.costUsd, data.totals.costUsd)
                : formatSharePercent(row.totalProcessedTokens, data.totals.totalProcessedTokens)
              const providerMetricSpec = isCost
                ? buildCurrencyOdometerSpec(row.costUsd, intlLocale)
                : buildCompactTokensOdometerSpec(row.totalProcessedTokens)
              const subLine = isCost
                ? t('usageDashboard.providerCostShare', '{{share}} of cost · {{tokens}}', {
                    share,
                    tokens: formatCompactTokens(row.totalProcessedTokens)
                  })
                : t('usageDashboard.providerTokenShare', '{{share}} of tokens · {{cost}}', {
                    share,
                    cost: formatDashboardCurrency(row.costUsd, intlLocale)
                  })

              return (
                <button
                  key={row.provider}
                  type="button"
                  aria-pressed={selected}
                  data-provider-row={row.provider}
                  className={selected ? 'orca-ud-provider-row is-active' : 'orca-ud-provider-row'}
                  onClick={() => onToggleProvider(row.provider)}
                >
                  <div className="orca-ud-provider-top">
                    <span className="orca-ud-provider-name">
                      <span
                        className="orca-ud-provider-dot"
                        style={{ backgroundColor: meta.colorVar }}
                      />
                      <ProviderIcon
                        provider={row.provider === 'opencode' ? 'opencode-go' : row.provider}
                        size={14}
                      />
                      <span>{meta.displayName}</span>
                      <span className="orca-ud-provider-sessions">
                        {formatSessionCount(row.sessionCount)}
                      </span>
                    </span>
                    <span className="orca-ud-provider-val">
                      <OdometerNumber {...providerMetricSpec} />
                    </span>
                  </div>
                  <div className="orca-ud-provider-sub">{subLine}</div>
                </button>
              )
            })
          )}
        </div>
      </div>

      <UsageSplineChart
        series={data.series}
        providerIds={providerIds}
        range={data.range}
        granularity={data.granularity}
        mode={mode}
        dailyCostCoverage={dailyCostCoverage}
        excludedDailyCostProviders={legacyOnlyDailyCostProviders}
        legacyOnlyCostBucketKeys={legacyOnlyCostBucketKeys}
      />
    </section>
  )
})
