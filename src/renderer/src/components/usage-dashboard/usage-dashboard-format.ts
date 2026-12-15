import type {
  UsageDashboardProviderId,
  UsageDashboardSeriesBucket
} from './usage-dashboard-contract'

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

const currencyFormatters = new Map<string, Intl.NumberFormat>()

function getUsdFormatter(intlLocale: string): Intl.NumberFormat {
  const cached = currencyFormatters.get(intlLocale)
  if (cached) {
    return cached
  }
  const formatter = new Intl.NumberFormat(intlLocale, {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })
  currencyFormatters.set(intlLocale, formatter)
  return formatter
}

/** Formats USD using locale conventions (e.g. "US$270.68" in zh-CN, "$270.68" in en-US). */
export function formatDashboardCurrency(value: number, intlLocale: string): string {
  const safe = Number.isFinite(value) && value > 0 ? value : 0
  return getUsdFormatter(intlLocale).format(safe)
}

export function formatAxisTick(value: number, isCost: boolean): string {
  if (!Number.isFinite(value) || value <= 0) {
    return '0'
  }
  if (isCost) {
    if (value >= 1000) {
      return `$${(value / 1000).toFixed(value >= 10_000 ? 0 : 1)}K`
    }
    return value >= 10 ? `$${Math.round(value)}` : `$${value.toFixed(1)}`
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

export function formatSeriesBucketLabel(
  bucket: Pick<UsageDashboardSeriesBucket, 'bucketKey' | 'bucketStartMs'>,
  granularity: 'hour' | 'day',
  intlLocale: string
): string {
  const isZh = intlLocale.toLowerCase().startsWith('zh')
  if (granularity === 'hour') {
    const hourFromKey = /T(\d{2})$/.exec(bucket.bucketKey)?.[1]
    const hourText =
      hourFromKey ?? String(new Date(bucket.bucketStartMs).getHours()).padStart(2, '0')
    return isZh ? `${hourText}:00时` : `${hourText}:00`
  }
  const dayMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(bucket.bucketKey)
  if (dayMatch) {
    return `${dayMatch[2]}/${dayMatch[3]}`
  }
  const date = new Date(bucket.bucketStartMs)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${month}/${day}`
}
