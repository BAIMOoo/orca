import type SyncDatabase from '../../sqlite/sync-database'
import type {
  UsageDashboardBlockBucket,
  UsageDashboardBlockWindow
} from '../../../shared/usage-dashboard/sync-types'
import type { UsageDashboardRange } from '../../../shared/usage-dashboard/types'
import { usageDashboardBuckets } from '../usage-dashboard-buckets'
import { liveCutMs, type FactKey } from '../ledger/ledger-fact-store'
import { integer, text } from '../ledger/ledger-sql'
import { addRow, emptyTotals, publicTotals, fromNanodollars } from '../ledger/ledger-tokens'
import { intervalRows } from './interval-reader'

const HOUR_MS = 3_600_000

function sessionCounts(db: SyncDatabase, { scope, provider }: FactKey, start: number, cut: number) {
  const live = cut === liveCutMs(db)
  const count = live
    ? db.prepare(`SELECT COUNT(*) AS n FROM session_last
        WHERE scope = ? AND provider = ? AND level = 'provider' AND last_ms >= ? AND last_ms <= ?`)
    : db.prepare(`SELECT COUNT(DISTINCT session_id) AS n FROM fact
        WHERE scope = ? AND provider = ? AND event_ms >= ? AND event_ms <= ?`)
  const byModel = live
    ? db.prepare(`SELECT model_key, COUNT(*) AS n FROM session_last
        WHERE scope = ? AND provider = ? AND level = 'model' AND last_ms >= ? AND last_ms <= ?
        GROUP BY model_key`)
    : db.prepare(`SELECT model_family AS model_key, COUNT(DISTINCT session_id) AS n FROM fact
        WHERE scope = ? AND provider = ? AND event_ms >= ? AND event_ms <= ?
        GROUP BY model_family`)
  const row = count.get(scope, provider, start, cut)
  return {
    provider: row ? integer(row, 'n') : 0,
    models: new Map(
      byModel
        .all(scope, provider, start, cut)
        .map((row) => [text(row, 'model_key'), integer(row, 'n')])
    )
  }
}

function projectSummary(
  db: SyncDatabase,
  key: FactKey,
  startMs: number,
  endMs: number,
  cut: number
): UsageDashboardBlockWindow {
  const totals = emptyTotals()
  const models = new Map<
    string,
    { totals: ReturnType<typeof emptyTotals>; rawModels: Set<string> }
  >()
  for (const row of intervalRows(db, key, startMs, cut + 1)) {
    addRow(totals, row)
    const model = text(row, 'model_family')
    let stats = models.get(model)
    if (!stats) {
      stats = { totals: emptyTotals(), rawModels: new Set() }
      models.set(model, stats)
    }
    addRow(stats.totals, row)
    const rawModel = text(row, 'raw_model_key')
    if (rawModel) {
      stats.rawModels.add(rawModel)
    }
  }
  const sessions = sessionCounts(db, key, startMs, cut)
  return {
    startMs,
    endMs,
    providerSummary: {
      provider: key.provider,
      ...publicTotals(totals),
      sessionCount: sessions.provider
    },
    models: Array.from(models, ([model, stats]) => {
      const { hasUnpricedModels, ...summary } = publicTotals(stats.totals)
      return {
        ...summary,
        provider: key.provider,
        model,
        rawModels: [...stats.rawModels].sort(),
        sessionCount: sessions.models.get(model) ?? 0,
        unpriced: hasUnpricedModels
      }
    }).sort(
      (a, b) => b.totalProcessedTokens - a.totalProcessedTokens || a.model.localeCompare(b.model)
    )
  }
}

export function projectWindow(
  db: SyncDatabase,
  key: FactKey,
  range: UsageDashboardRange,
  cut: number,
  reuse?: UsageDashboardBlockBucket[]
): { window: UsageDashboardBlockWindow; buckets: UsageDashboardBlockBucket[] } {
  const boundaries = usageDashboardBuckets(range, cut)
  const finalStart = boundaries.at(-1)!.bucketStartMs
  const tomorrow = new Date(cut)
  tomorrow.setDate(tomorrow.getDate() + 1)
  tomorrow.setHours(0, 0, 0, 0)
  const endMs = range === '24h' ? finalStart + HOUR_MS : tomorrow.getTime()
  const window = projectSummary(db, key, boundaries[0].bucketStartMs, endMs, cut)
  if (reuse && sameBucketBoundaries(reuse, boundaries)) {
    return { window, buckets: reuse }
  }
  const buckets = boundaries.map(({ bucketStartMs, bucketKey }, index) => {
    const end = boundaries[index + 1]?.bucketStartMs ?? cut + 1
    const totals = emptyTotals()
    for (const row of intervalRows(db, key, bucketStartMs, end)) {
      addRow(totals, row)
    }
    return {
      bucketStartMs,
      bucketKey,
      tokens: totals.totalProcessedTokens,
      costUsd: fromNanodollars(totals.cost),
      cacheSavingsUsd: fromNanodollars(totals.savings)
    }
  })
  return { window, buckets }
}

export function sameBucketBoundaries(
  a: Pick<UsageDashboardBlockBucket, 'bucketStartMs' | 'bucketKey'>[],
  b: Pick<UsageDashboardBlockBucket, 'bucketStartMs' | 'bucketKey'>[]
): boolean {
  return (
    a.length === b.length &&
    a.every(
      (row, index) =>
        row.bucketStartMs === b[index].bucketStartMs && row.bucketKey === b[index].bucketKey
    )
  )
}
