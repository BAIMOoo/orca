import type { NormalizedTokenBreakdown } from './types'

type TokenRates = {
  input: number
  cacheRead: number
  output: number
  cacheWrite?: number
  cacheWrite1h?: number
}

export type DashboardModelPricing = TokenRates & {
  longContext?: TokenRates & { thresholdTokens: number }
}

export function usageDashboardModelFamily(model: string): string {
  return model
    .trim()
    .toLowerCase()
    .replace(
      /(?:-(?:tiered-)?(?:minimal|low|medium|high|xhigh|auto|none)|\s*\((?:minimal|low|medium|high|xhigh|auto|none|max|ultra)\))$/,
      ''
    )
}

const GEMINI_PRO_EQUIVALENT: DashboardModelPricing = {
  input: 2,
  cacheRead: 0.2,
  output: 12,
  longContext: { thresholdTokens: 200_000, input: 4, cacheRead: 0.4, output: 18 }
}
const GEMINI_FLASH_EQUIVALENT: DashboardModelPricing = { input: 0.5, cacheRead: 0.05, output: 3 }

// Equivalent API rates for internal Gemini aliases; Astra uses the prior Astra schedule.
const DASHBOARD_PRICING = new Map<string, DashboardModelPricing>([
  ['gemini-4-neon', GEMINI_PRO_EQUIVALENT],
  ['gemini-pro-orchestrator-neon', GEMINI_PRO_EQUIVALENT],
  ['gemini-4-hydrogen', GEMINI_FLASH_EQUIVALENT],
  ['gemini-flash-worker-agy', GEMINI_FLASH_EQUIVALENT],
  [
    'gpt-6.3-astra',
    {
      input: 8,
      cacheRead: 0.4,
      output: 40,
      longContext: { thresholdTokens: 272_000, input: 16, cacheRead: 0.8, output: 60 }
    }
  ]
])

export function usageDashboardPricing(model: string): DashboardModelPricing | undefined {
  return DASHBOARD_PRICING.get(model)
}

export function priceUsageDashboardTokens(
  tokens: NormalizedTokenBreakdown,
  pricing: DashboardModelPricing | undefined,
  contextTokens: number,
  cacheWrite1hTokens: number
): { costUsd: number; cacheSavingsUsd: number; unpriced: boolean } {
  if (!pricing) {
    return { costUsd: 0, cacheSavingsUsd: 0, unpriced: true }
  }
  const rates =
    pricing.longContext && contextTokens > pricing.longContext.thresholdTokens
      ? pricing.longContext
      : pricing
  const cost =
    tokens.uncachedInputTokens * rates.input +
    tokens.cacheReadTokens * rates.cacheRead +
    (tokens.cacheWriteTokens - cacheWrite1hTokens) * (rates.cacheWrite ?? rates.input) +
    cacheWrite1hTokens * (rates.cacheWrite1h ?? rates.input) +
    tokens.outputTokens * rates.output
  return {
    costUsd: cost / 1_000_000,
    cacheSavingsUsd: Math.max(
      0,
      (tokens.cacheReadTokens * (rates.input - rates.cacheRead)) / 1_000_000
    ),
    unpriced: false
  }
}
