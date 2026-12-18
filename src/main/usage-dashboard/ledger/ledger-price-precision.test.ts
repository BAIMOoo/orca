import { expect, it } from 'vitest'
import { MODEL_PRICING as claudeRates } from '../../claude-usage/claude-model-pricing'
import { MODEL_PRICING as codexRates } from '../../codex-usage/codex-model-pricing'
import { usageDashboardPricing } from '../../../shared/usage-dashboard/pricing'
import { priceUsageEvent } from '../usage-dashboard-event-pricing'
import { event } from '../project/ledger-fixture'
import { toNanodollars, tokenBreakdown } from './ledger-tokens'

type Rates = {
  input: number
  output: number
  cacheRead: number
  cacheWrite?: number
  cacheWrite1h?: number
}

function fixedRate(rate: number): bigint {
  expect(Math.round(rate * 1000) / 1000).toBe(rate)
  return BigInt(Math.round(rate * 1000))
}

it('current base and long-context rate tables fit exact integer nanodollars at the event token limit', () => {
  const pricing: { model: string; base: Rates; long?: Rates }[] = [
    ...Object.entries(claudeRates).map(([model, base]) => ({
      model,
      base,
      long: base.longContext
    })),
    ...Object.entries(codexRates).map(([model, rates]) => ({
      model,
      base: { ...rates, cacheRead: rates.cachedInput },
      long: rates.longContext && { ...rates.longContext, cacheRead: rates.longContext.cachedInput }
    })),
    ...[
      'gemini-4-neon',
      'gemini-pro-orchestrator-neon',
      'gemini-4-hydrogen',
      'gemini-flash-worker-agy',
      'gpt-6.3-astra'
    ].map((model) => {
      const base = usageDashboardPricing(model)!
      return { model, base, long: base.longContext }
    })
  ]
  for (const { model, base, long } of pricing) {
    for (const rates of [base, ...(long ? [long] : [])]) {
      // All five billable components use odd token counts close to the admitted maximum.
      const record = event('codex', model, 1, model, {
        uncachedInputTokens: 999_999_999,
        cacheReadTokens: 999_999_997,
        cacheWriteTokens: 999_999_995,
        cacheWrite1hTokens: 499_999_993,
        outputTokens: 999_999_991,
        contextTokens: rates === base ? 1000 : 3_000_000_000
      })
      const price = priceUsageEvent(record, tokenBreakdown(record))
      const cost =
        BigInt(record.uncachedInputTokens) * fixedRate(rates.input) +
        BigInt(record.cacheReadTokens) * fixedRate(rates.cacheRead) +
        BigInt(record.cacheWriteTokens - record.cacheWrite1hTokens) *
          fixedRate(rates.cacheWrite ?? rates.input) +
        BigInt(record.cacheWrite1hTokens) * fixedRate(rates.cacheWrite1h ?? rates.input) +
        BigInt(record.outputTokens) * fixedRate(rates.output)
      const savings =
        BigInt(record.cacheReadTokens) * (fixedRate(rates.input) - fixedRate(rates.cacheRead))
      expect(price.unpriced, model).toBe(false)
      expect(toNanodollars(price.costUsd), model).toBe(cost)
      expect(toNanodollars(price.cacheSavingsUsd), model).toBe(savings)
    }
  }
})
