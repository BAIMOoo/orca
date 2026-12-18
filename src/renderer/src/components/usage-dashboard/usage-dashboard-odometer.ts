export type UsageOdometerSpec = {
  readonly value: number
  readonly locale?: string
  readonly formatOptions?: Intl.NumberFormatOptions
  readonly prefix?: string
  readonly suffix?: string
}

const COMPACT_TOKEN_TIERS = [
  { threshold: 1e9, suffix: 'B' },
  { threshold: 1e6, suffix: 'M' },
  { threshold: 1e3, suffix: 'K' }
] as const

export function buildCompactTokensOdometerSpec(value: number): UsageOdometerSpec {
  if (!Number.isFinite(value) || value <= 0) {
    return {
      value: 0,
      locale: 'en-US',
      formatOptions: { useGrouping: false, maximumFractionDigits: 0 }
    }
  }
  for (const tier of COMPACT_TOKEN_TIERS) {
    if (value >= tier.threshold) {
      const scaled = value / tier.threshold
      const decimals = scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2
      return {
        value: Number(scaled.toFixed(decimals)),
        locale: 'en-US',
        formatOptions: {
          useGrouping: false,
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals
        },
        suffix: tier.suffix
      }
    }
  }
  return {
    value: Math.round(value),
    locale: 'en-US',
    formatOptions: { useGrouping: false, maximumFractionDigits: 0 }
  }
}

export function buildCurrencyOdometerSpec(value: number, intlLocale: string): UsageOdometerSpec {
  const safe = Number.isFinite(value) && value > 0 ? value : 0
  return {
    value: safe,
    locale: intlLocale,
    formatOptions: { minimumFractionDigits: 2, maximumFractionDigits: 2 },
    prefix: 'US$'
  }
}
