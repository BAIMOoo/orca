import type { Translate } from '@/i18n/use-translate'
import type { UsageDashboardProviderId } from './usage-dashboard-contract'
import type { UsageDashboardNotice } from './usage-dashboard-client'

export { formatSeriesBucketLabel } from './usage-dashboard-buckets'

export type UsageDashboardProviderMeta = {
  readonly id: UsageDashboardProviderId
  readonly displayName: string
  /** CSS custom property defined in usage-dashboard.css for WCAG AA light/dark contrast. */
  readonly colorVar: string
}

export const USAGE_DASHBOARD_PROVIDER_META: Readonly<
  Record<UsageDashboardProviderId, UsageDashboardProviderMeta>
> = {
  antigravity: {
    id: 'antigravity',
    displayName: 'Antigravity',
    colorVar: 'var(--ud-prov-antigravity)'
  },
  codex: {
    id: 'codex',
    displayName: 'Codex',
    colorVar: 'var(--ud-prov-codex)'
  },
  claude: {
    id: 'claude',
    displayName: 'Claude',
    colorVar: 'var(--ud-prov-claude)'
  },
  opencode: {
    id: 'opencode',
    displayName: 'OpenCode',
    colorVar: 'var(--ud-prov-opencode)'
  },
  muse: {
    id: 'muse',
    displayName: 'Muse',
    colorVar: 'var(--ud-prov-muse)'
  }
}

export function getUsageDashboardProviderMeta(
  provider: UsageDashboardProviderId
): UsageDashboardProviderMeta {
  return USAGE_DASHBOARD_PROVIDER_META[provider]
}

/** Adaptive 3-significant-digit token formatter (e.g. 691M, 17.3M, 3.41M, 6.66M, 1.39B). */
export function formatCompactTokens(value: number): string {
  if (!Number.isFinite(value) || value <= 0) {
    return '0'
  }
  if (value >= 1e9) {
    const billions = value / 1e9
    const formatted =
      billions >= 100
        ? Math.round(billions).toString()
        : billions >= 10
          ? billions.toFixed(1)
          : billions.toFixed(2)
    return `${formatted}B`
  }
  if (value >= 1e6) {
    const millions = value / 1e6
    const formatted =
      millions >= 100
        ? Math.round(millions).toString()
        : millions >= 10
          ? millions.toFixed(1)
          : millions.toFixed(2)
    return `${formatted}M`
  }
  if (value >= 1e3) {
    const thousands = value / 1e3
    const formatted =
      thousands >= 100
        ? Math.round(thousands).toString()
        : thousands >= 10
          ? thousands.toFixed(1)
          : thousands.toFixed(2)
    return `${formatted}K`
  }
  return Math.round(value).toString()
}

const decimalFormatters = new Map<string, Intl.NumberFormat>()

function getUsdDecimalFormatter(intlLocale: string): Intl.NumberFormat {
  const cached = decimalFormatters.get(intlLocale)
  if (cached) {
    return cached
  }
  const formatter = new Intl.NumberFormat(intlLocale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })
  decimalFormatters.set(intlLocale, formatter)
  return formatter
}

/** Formats USD with explicit US$ prefix across locales (e.g. "US$0.00", "US$270.68") per spec §1.4. */
export function formatDashboardCurrency(value: number, intlLocale: string): string {
  const safe = Number.isFinite(value) && value > 0 ? value : 0
  return `US$${getUsdDecimalFormatter(intlLocale).format(safe)}`
}

export function formatAxisTick(value: number, isCost: boolean): string {
  if (!Number.isFinite(value) || value <= 0) {
    return '0'
  }
  if (isCost) {
    if (value >= 1000) {
      return `$${(value / 1000).toFixed(value >= 10_000 ? 0 : 1)}K`
    }
    if (value >= 10) {
      return `$${Math.round(value)}`
    }
    if (value >= 1) {
      return `$${value.toFixed(1)}`
    }
    return value >= 0.01 ? `$${value.toFixed(2)}` : `$${value.toFixed(3)}`
  }
  if (value >= 1e9) {
    const b = value / 1e9
    return `${b >= 10 ? Math.round(b) : b.toFixed(1)}B`
  }
  if (value >= 1e6) {
    const m = value / 1e6
    return `${m >= 10 ? Math.round(m) : m.toFixed(1)}M`
  }
  if (value >= 1e3) {
    const k = value / 1e3
    return `${k >= 10 ? Math.round(k) : k.toFixed(1)}K`
  }
  return Math.round(value).toString()
}

export function formatSharePercent(part: number, total: number): string {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0 || part <= 0) {
    return '0.0%'
  }
  return `${((part / total) * 100).toFixed(1)}%`
}

export function formatUsageDashboardNotice(notice: UsageDashboardNotice, t: Translate): string {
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
        '{{host}} runs an older daemon: aggregated via legacy daily stats (Antigravity, hourly buckets, daily cost split, and cache savings unavailable).',
        { host: notice.hostLabel }
      )
    case 'legacy-disabled':
      return notice.detail
        ? t(
            'usageDashboard.noticeLegacyProvidersDisabled',
            'Legacy usage tracking is turned off on {{host}} for {{providers}} (enable in Settings → Stats & Usage or update Orca).',
            { host: notice.hostLabel, providers: notice.detail }
          )
        : t(
            'usageDashboard.noticeLegacyDisabled',
            'Legacy usage tracking is turned off on {{host}} (enable in Settings → Stats & Usage or update Orca).',
            { host: notice.hostLabel }
          )
    case 'legacy-not-scanned':
      return notice.detail
        ? t(
            'usageDashboard.noticeLegacyProvidersNotScanned',
            '{{host}} has not completed its initial legacy usage scan yet for {{providers}}.',
            { host: notice.hostLabel, providers: notice.detail }
          )
        : t(
            'usageDashboard.noticeLegacyNotScanned',
            '{{host}} has not completed its initial legacy usage scan yet.',
            { host: notice.hostLabel }
          )
    case 'legacy-refresh-failed':
      return t(
        'usageDashboard.noticeLegacyRefreshFailed',
        'Latest legacy usage scan failed on {{host}} ({{detail}}); showing cached data that may be outdated.',
        {
          host: notice.hostLabel,
          detail: notice.detail ?? t('usageDashboard.unknownError', 'Unknown error')
        }
      )
    case 'legacy-unavailable':
      return t(
        'usageDashboard.noticeLegacyUnavailable',
        'No cached legacy usage data is available on {{host}} yet.',
        { host: notice.hostLabel }
      )
    case 'legacy-partial-failed':
      return t(
        'usageDashboard.noticeLegacyPartialFailed',
        'Some legacy providers on {{host}} could not be loaded: {{detail}}',
        {
          host: notice.hostLabel,
          detail: notice.detail ?? t('usageDashboard.unknownError', 'Unknown error')
        }
      )
    case 'legacy-antigravity-unavailable':
      return t(
        'usageDashboard.noticeLegacyAntigravityUnavailable',
        '{{host}} runs an older daemon without Antigravity usage analytics.',
        { host: notice.hostLabel }
      )
    case 'host-connecting':
      return t(
        'usageDashboard.noticeHostConnecting',
        '{{host}} is still connecting and was not waited on.',
        { host: notice.hostLabel }
      )
    case 'host-offline':
      return t(
        'usageDashboard.noticeHostOffline',
        '{{host}} is currently offline. Reconnect this host to view live usage data.',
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
