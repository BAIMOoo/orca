import {
  getProviderDisplayName,
  hasUsageData
} from '../../../../shared/agent-usage/display/usage-provider-windows'
import { formatCurrencyAmount } from '../../../../shared/agent-usage/display/currency-format'
import type {
  ProviderRateLimits,
  RateLimitState
} from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { getWindowSections } from '@/components/status-bar/usage/provider-usage-panel'
import { formatResetsInCaption } from '@/components/status-bar/usage/usage-reset-caption'
import type { Translate } from '@/i18n/use-translate'
import type { UsageDashboardEnvFilter, UsageDashboardProviderFilter } from './usage-dashboard-store'

export type LimitsEnvironmentSource = {
  readonly id: string
  readonly label: string
  readonly kind: 'local' | 'remote'
  readonly online: boolean
  readonly rateLimits: RateLimitState | null
  readonly error?: string | null
  readonly loading?: boolean
}

export type LimitsWindowView = {
  readonly key: string
  readonly label: string
  readonly remainingPercent: number
  readonly resetCaption: string | null
}

export type LimitsProviderCardView = {
  readonly provider: ProviderRateLimits['provider']
  readonly displayName: string
  readonly accountCaption: string | null
  readonly colorVar: string
  readonly windows: readonly LimitsWindowView[]
  readonly prepaidText: string | null
  readonly errorText: string | null
}

export type LimitsEnvironmentGroupView = {
  readonly id: string
  readonly label: string
  readonly kind: 'local' | 'remote'
  readonly cards: readonly LimitsProviderCardView[]
  readonly error?: string | null
  readonly loading?: boolean
}

const RATE_LIMIT_PROVIDER_KEYS: readonly {
  readonly field: keyof Pick<
    RateLimitState,
    | 'antigravity'
    | 'codex'
    | 'claude'
    | 'gemini'
    | 'opencodeGo'
    | 'kimi'
    | 'minimax'
    | 'grok'
    | 'cursor'
    | 'copilot'
    | 'zcode'
    | 'muse'
    | 'deepseek'
  >
  readonly providerId: ProviderRateLimits['provider']
}[] = [
  { field: 'antigravity', providerId: 'antigravity' },
  { field: 'codex', providerId: 'codex' },
  { field: 'claude', providerId: 'claude' },
  { field: 'gemini', providerId: 'gemini' },
  { field: 'opencodeGo', providerId: 'opencode-go' },
  { field: 'kimi', providerId: 'kimi' },
  { field: 'minimax', providerId: 'minimax' },
  { field: 'grok', providerId: 'grok' },
  { field: 'cursor', providerId: 'cursor' },
  { field: 'copilot', providerId: 'copilot' },
  { field: 'zcode', providerId: 'zcode' },
  { field: 'muse', providerId: 'muse' },
  { field: 'deepseek', providerId: 'deepseek' }
]

const LIMIT_BAR_COLOR_BY_PROVIDER: Readonly<Record<ProviderRateLimits['provider'], string>> = {
  antigravity: 'var(--ud-prov-antigravity)',
  codex: 'var(--ud-prov-codex)',
  claude: 'var(--ud-prov-claude)',
  'opencode-go': 'var(--ud-prov-opencode)',
  muse: 'var(--ud-prov-muse)',
  gemini: 'var(--ud-prov-other)',
  kimi: 'var(--ud-prov-other)',
  minimax: 'var(--ud-prov-other)',
  grok: 'var(--ud-prov-other)',
  cursor: 'var(--ud-prov-other)',
  copilot: 'var(--ud-prov-other)',
  zcode: 'var(--ud-prov-other)',
  deepseek: 'var(--ud-prov-other)'
}

function limitBarColorVar(provider: ProviderRateLimits['provider']): string {
  return LIMIT_BAR_COLOR_BY_PROVIDER[provider]
}

export function matchesLimitsProviderFilter(
  provider: ProviderRateLimits['provider'],
  filter: UsageDashboardProviderFilter
): boolean {
  if (filter === 'all') {
    return true
  }
  if (filter === 'opencode') {
    return provider === 'opencode-go'
  }
  return provider === filter
}

function buildAccountCaption(
  provider: ProviderRateLimits,
  rateLimits: RateLimitState
): string | null {
  if (provider.provider === 'antigravity') {
    const email = provider.usageMetadata?.account?.email?.trim()
    const slotCount = rateLimits.antigravityAccounts?.length ?? 0
    if (email && slotCount > 1) {
      return `${email} (${slotCount})`
    }
    if (email) {
      return email
    }
  }
  if (provider.planType?.trim()) {
    return provider.planType.trim()
  }
  return null
}

function clampRemainingPercent(usedPercent: number): number {
  if (!Number.isFinite(usedPercent)) {
    return 0
  }
  return Math.max(0, Math.min(100, Math.round(100 - usedPercent)))
}

export function collectLimitsResetTimestamps(
  sources: readonly LimitsEnvironmentSource[]
): (number | null | undefined)[] {
  const resets: (number | null | undefined)[] = []
  for (const source of sources) {
    if (!source.rateLimits) {
      continue
    }
    for (const { field } of RATE_LIMIT_PROVIDER_KEYS) {
      const provider = source.rateLimits[field]
      if (!provider) {
        continue
      }
      if (provider.session?.resetsAt) {
        resets.push(provider.session.resetsAt)
      }
      if (provider.weekly?.resetsAt) {
        resets.push(provider.weekly.resetsAt)
      }
      if (provider.fableWeekly?.resetsAt) {
        resets.push(provider.fableWeekly.resetsAt)
      }
      if (provider.monthly?.resetsAt) {
        resets.push(provider.monthly.resetsAt)
      }
      for (const bucket of provider.buckets ?? []) {
        if (bucket.resetsAt) {
          resets.push(bucket.resetsAt)
        }
      }
    }
  }
  return resets
}

export function buildLimitsEnvironmentGroups(input: {
  readonly sources: readonly LimitsEnvironmentSource[]
  readonly envFilter: UsageDashboardEnvFilter
  readonly providerFilter: UsageDashboardProviderFilter
  readonly now: number
  readonly intlLocale: string
  readonly t: Translate
}): LimitsEnvironmentGroupView[] {
  const { sources, envFilter, providerFilter, now, intlLocale, t } = input
  const filteredSources =
    envFilter === 'all'
      ? sources.filter((source) => source.kind === 'local' || source.online)
      : sources.filter((source) => source.id === envFilter)

  const groups: LimitsEnvironmentGroupView[] = []

  for (const source of filteredSources) {
    const cards: LimitsProviderCardView[] = []
    if (source.rateLimits) {
      for (const { field } of RATE_LIMIT_PROVIDER_KEYS) {
        const provider = source.rateLimits[field]
        if (!provider || !matchesLimitsProviderFilter(provider.provider, providerFilter)) {
          continue
        }
        const hasData = hasUsageData(provider)
        if (!hasData && provider.status !== 'error') {
          continue
        }
        const sections = getWindowSections(provider, t)
        const windows: LimitsWindowView[] = []
        sections.forEach((section, index) => {
          if (!section.window) {
            return
          }
          windows.push({
            key: `${provider.provider}-${section.label}-${index}`,
            label: section.label,
            remainingPercent: clampRemainingPercent(section.window.usedPercent),
            resetCaption: formatResetsInCaption(section.window.resetsAt, now, intlLocale, t)
          })
        })

        const prepaidText =
          provider.prepaidBalance && provider.prepaidBalance.entries.length > 0
            ? provider.prepaidBalance.entries
                .map((entry) => formatCurrencyAmount(entry.total, entry.currencyCode))
                .join(' · ')
            : null

        if (windows.length === 0 && !prepaidText && !provider.error) {
          continue
        }

        cards.push({
          provider: provider.provider,
          displayName: getProviderDisplayName(provider.provider),
          accountCaption: buildAccountCaption(provider, source.rateLimits),
          colorVar: limitBarColorVar(provider.provider),
          windows,
          prepaidText,
          errorText: provider.error
        })
      }
    }

    if (cards.length > 0 || source.error || source.loading) {
      groups.push({
        id: source.id,
        label: source.label,
        kind: source.kind,
        cards,
        error: source.error,
        loading: source.loading
      })
    }
  }

  return groups
}
