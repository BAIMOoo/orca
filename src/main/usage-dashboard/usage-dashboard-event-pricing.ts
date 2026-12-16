import {
  MODEL_PRICING as claudePricing,
  normalizeModelForPricing as normalizeClaude
} from '../claude-usage/claude-model-pricing'
import {
  MODEL_PRICING as codexPricing,
  normalizeModelForPricing as normalizeCodex,
  LONG_CONTEXT_THRESHOLD_TOKENS
} from '../codex-usage/codex-model-pricing'
import {
  priceUsageDashboardTokens,
  usageDashboardModelFamily,
  usageDashboardPricing,
  type DashboardModelPricing
} from '../../shared/usage-dashboard/pricing'
import type { NormalizedTokenBreakdown } from '../../shared/usage-dashboard/types'
import type { UsageEvent } from './usage-dashboard-event'

type CodexRates = { input: number; output: number; cachedInput: number }

function mapCodexRates(rates: CodexRates): DashboardModelPricing {
  return { input: rates.input, output: rates.output, cacheRead: rates.cachedInput }
}

function resolvePricing(model: string): DashboardModelPricing | undefined {
  const dashboardRates = usageDashboardPricing(model)
  if (dashboardRates) {
    return dashboardRates
  }
  const claude = normalizeClaude(model)
  if (claude && /^(?:(?:[a-z0-9-]+\.)?anthropic\.)?claude-|^model_placeholder_/.test(model)) {
    return claudePricing[claude]
  }
  const codex = normalizeCodex(model)
  if (!codex || !Object.hasOwn(codexPricing, codex)) {
    return undefined
  }
  const rates = codexPricing[codex]
  return {
    ...mapCodexRates(rates),
    longContext: rates.longContext && {
      ...mapCodexRates(rates.longContext),
      thresholdTokens: LONG_CONTEXT_THRESHOLD_TOKENS
    }
  }
}

export function priceUsageEvent(event: UsageEvent, tokens: NormalizedTokenBreakdown) {
  const model = usageDashboardModelFamily(event.rawModel ?? 'unknown')
  // Namespaced OpenCode models share the upstream rate for their underlying model.
  const pricing =
    resolvePricing(model) ??
    (/^(?:openai|anthropic|google)\//.test(model) ? resolvePricing(model.split('/')[1]) : undefined)
  return {
    model,
    ...priceUsageDashboardTokens(tokens, pricing, event.contextTokens, event.cacheWrite1hTokens)
  }
}
