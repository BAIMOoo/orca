import type { NormalizedTokenBreakdown } from '../../../shared/usage-dashboard/types'
import type { SqliteRow } from '../../sqlite/sqlite-statement'
import type { UsageEvent } from '../usage-dashboard-event'
import { integer, wideInteger } from './ledger-sql'

export const TOKEN_COLUMNS = [
  'uncached_input_tokens',
  'cache_read_tokens',
  'cache_write_tokens',
  'cache_write_1h_tokens',
  'output_tokens',
  'reasoning_tokens',
  'context_tokens'
] as const

type Tokens = Pick<
  UsageEvent,
  | 'uncachedInputTokens'
  | 'cacheReadTokens'
  | 'cacheWriteTokens'
  | 'cacheWrite1hTokens'
  | 'outputTokens'
  | 'reasoningTokens'
  | 'contextTokens'
>

export function tokenBindings(event: Tokens): number[] {
  return [
    event.uncachedInputTokens,
    event.cacheReadTokens,
    event.cacheWriteTokens,
    event.cacheWrite1hTokens,
    event.outputTokens,
    event.reasoningTokens,
    event.contextTokens
  ]
}

export function readTokens(row: SqliteRow): Tokens {
  return {
    uncachedInputTokens: integer(row, 'uncached_input_tokens'),
    cacheReadTokens: integer(row, 'cache_read_tokens'),
    cacheWriteTokens: integer(row, 'cache_write_tokens'),
    cacheWrite1hTokens: integer(row, 'cache_write_1h_tokens'),
    outputTokens: integer(row, 'output_tokens'),
    reasoningTokens: integer(row, 'reasoning_tokens'),
    contextTokens: integer(row, 'context_tokens')
  }
}

export function tokenBreakdown(tokens: Tokens): NormalizedTokenBreakdown {
  return {
    uncachedInputTokens: tokens.uncachedInputTokens,
    cacheReadTokens: tokens.cacheReadTokens,
    cacheWriteTokens: tokens.cacheWriteTokens,
    outputTokens: tokens.outputTokens,
    reasoningTokens: tokens.reasoningTokens,
    totalProcessedTokens:
      tokens.uncachedInputTokens +
      tokens.cacheReadTokens +
      tokens.cacheWriteTokens +
      tokens.outputTokens
  }
}

// All current per-million rates have at most three decimal places. At the event token
// limit the accumulated IEEE-754 error is below half a nanodollar.
export function toNanodollars(usd: number): bigint {
  const scaled = usd * 1_000_000_000
  const rounded = Math.round(scaled)
  if (
    !Number.isSafeInteger(rounded) ||
    scaled < 0 ||
    Math.abs(scaled - rounded) > Math.max(1e-7, Math.abs(scaled) * Number.EPSILON * 4)
  ) {
    throw new Error('Usage price exceeds ledger fixed-point precision')
  }
  return BigInt(rounded)
}

export function fromNanodollars(value: bigint): number {
  return Number(value) / 1_000_000_000
}

export function emptyTotals() {
  return {
    uncachedInputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    totalProcessedTokens: 0,
    cost: 0n,
    savings: 0n,
    unpriced: false
  }
}

export type LedgerTotals = ReturnType<typeof emptyTotals>

export function addRow(totals: LedgerTotals, row: SqliteRow): void {
  const tokens = tokenBreakdown(readTokens(row))
  totals.uncachedInputTokens += tokens.uncachedInputTokens
  totals.cacheReadTokens += tokens.cacheReadTokens
  totals.cacheWriteTokens += tokens.cacheWriteTokens
  totals.outputTokens += tokens.outputTokens
  totals.reasoningTokens += tokens.reasoningTokens
  totals.totalProcessedTokens += tokens.totalProcessedTokens
  totals.cost += wideInteger(row, 'cost_nanodollars')
  totals.savings += wideInteger(row, 'cache_savings_nanodollars')
  totals.unpriced ||= integer(row, 'unpriced_count') > 0
}

export function publicTotals({ cost, savings, unpriced, ...tokens }: LedgerTotals) {
  return {
    ...tokens,
    costUsd: fromNanodollars(cost),
    cacheSavingsUsd: fromNanodollars(savings),
    hasUnpricedModels: unpriced
  }
}
