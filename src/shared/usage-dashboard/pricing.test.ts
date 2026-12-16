import { expect, it } from 'vitest'
import {
  priceUsageDashboardTokens,
  usageDashboardModelFamily,
  usageDashboardPricing
} from './pricing'

it('merges model families computes cache savings and marks unpriced models', () => {
  const tokens = {
    uncachedInputTokens: 100_000,
    cacheReadTokens: 500_000,
    cacheWriteTokens: 0,
    outputTokens: 50_000,
    reasoningTokens: 5_000,
    totalProcessedTokens: 650_000
  }
  const price = (raw: string) => {
    const family = usageDashboardModelFamily(raw)
    return priceUsageDashboardTokens(tokens, usageDashboardPricing(family), 600_000, 0)
  }
  const priced = { costUsd: 1.5, cacheSavingsUsd: 1.8, unpriced: false }
  expect(['gemini-4-neon-xhigh', 'gemini-4-neon-high'].map(usageDashboardModelFamily)).toEqual([
    'gemini-4-neon',
    'gemini-4-neon'
  ])
  expect(usageDashboardModelFamily('gemini-4-hydrogen-tiered-high')).toBe('gemini-4-hydrogen')
  expect(price('gemini-4-neon-xhigh')).toEqual(priced)
  expect(price('gemini-4-neon-high')).toEqual(priced)
  expect(price('gpt-6.3-astra')).toEqual({ costUsd: 5, cacheSavingsUsd: 7.6, unpriced: false })
  for (const model of ['muse-ember-1.1', 'deepseek-v4-flash']) {
    expect(price(model)).toEqual({ costUsd: 0, cacheSavingsUsd: 0, unpriced: true })
  }
})
