import type SyncDatabase from '../../sqlite/sync-database'
import type { SqliteRow } from '../../sqlite/sqlite-statement'
import { BIN_MS, type FactKey } from '../ledger/ledger-fact-store'
import { TOKEN_COLUMNS } from '../ledger/ledger-tokens'

export function* intervalRows(
  db: SyncDatabase,
  { scope, provider }: FactKey,
  start: number,
  endExclusive: number
): Iterable<SqliteRow> {
  if (start >= endExclusive) {
    return
  }
  const fullStart = Math.ceil(start / BIN_MS) * BIN_MS
  const fullEnd = Math.floor(endExclusive / BIN_MS) * BIN_MS
  const fact = db.prepare(`SELECT model_family, COALESCE(raw_model, '') AS raw_model_key,
    ${TOKEN_COLUMNS.join(', ')}, cost_nanodollars, cache_savings_nanodollars,
    unpriced AS unpriced_count FROM fact
    WHERE scope = ? AND provider = ? AND event_ms >= ? AND event_ms < ?`)
  fact.setReadBigInts(true)
  if (fullStart >= fullEnd) {
    yield* fact.iterate(scope, provider, start, endExclusive)
    return
  }
  const bins = db.prepare(`SELECT model_family, raw_model_key, ${TOKEN_COLUMNS.join(', ')},
    cost_nanodollars, cache_savings_nanodollars, unpriced_count FROM bin
    WHERE scope = ? AND provider = ? AND bin_start_utc >= ? AND bin_start_utc < ?`)
  bins.setReadBigInts(true)
  if (start < fullStart) {
    yield* fact.iterate(scope, provider, start, fullStart)
  }
  yield* bins.iterate(scope, provider, fullStart, fullEnd)
  if (fullEnd < endExclusive) {
    yield* fact.iterate(scope, provider, fullEnd, endExclusive)
  }
}
