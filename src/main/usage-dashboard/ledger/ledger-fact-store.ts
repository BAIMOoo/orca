import type SyncDatabase from '../../sqlite/sync-database'
import type {
  UsageDashboardProviderId,
  UsageDashboardScope
} from '../../../shared/usage-dashboard/types'
import type { UsageEvent } from '../usage-dashboard-event'
import { priceUsageEvent } from '../usage-dashboard-event-pricing'
import { TOKEN_COLUMNS, toNanodollars, tokenBindings, tokenBreakdown } from './ledger-tokens'
import { integer, meta, setMeta, text } from './ledger-sql'
import {
  usageProviderSchema,
  usageScopeSchema
} from '../../../shared/usage-dashboard/sync-block-schema'

export const BIN_MS = 15 * 60_000
export const binStartUtc = (time: number) => Math.floor(time / BIN_MS) * BIN_MS
export type FactKey = { scope: UsageDashboardScope; provider: UsageDashboardProviderId }
type BinKey = FactKey & { start: number }
type SessionKey = FactKey & { sessionId: string }
type ModelSessionKey = SessionKey & { modelKey: string }

export class FactChanges {
  private readonly bins = new Map<string, BinKey>()
  private readonly sessions = new Map<string, SessionKey>()
  private readonly modelSessions = new Map<string, ModelSessionKey>()

  mark(key: FactKey, eventMs: number, sessionId: string, modelKey: string): void {
    const start = binStartUtc(eventMs)
    this.bins.set(JSON.stringify([key.scope, key.provider, start]), { ...key, start })
    this.markSession({ ...key, sessionId, modelKey })
  }

  markSession({ scope, provider, sessionId, modelKey }: ModelSessionKey): void {
    const identity = [scope, provider, sessionId]
    this.sessions.set(JSON.stringify(identity), { scope, provider, sessionId })
    this.modelSessions.set(JSON.stringify([...identity, modelKey]), {
      scope,
      provider,
      sessionId,
      modelKey
    })
  }

  flush(db: SyncDatabase): void {
    for (const bin of this.bins.values()) {
      rebuildBin(db, bin)
    }
    const cut = liveCutMs(db)
    for (const session of this.sessions.values()) {
      rebuildProviderSession(db, session, cut)
    }
    for (const session of this.modelSessions.values()) {
      rebuildModelSession(db, session, cut)
    }
  }
}

export function liveCutMs(db: SyncDatabase): number {
  return Number(meta(db, 'live_cut_ms'))
}

export function replaceFact(
  db: SyncDatabase,
  changes: FactChanges,
  key: FactKey,
  eventKey: string,
  winner: { fileId: number; event: UsageEvent } | null
): void {
  const { scope, provider } = key
  const old = db
    .prepare(
      'SELECT event_ms, session_id, model_family FROM fact WHERE scope = ? AND provider = ? AND event_key = ?'
    )
    .get(scope, provider, eventKey)
  if (old) {
    changes.mark(key, integer(old, 'event_ms'), text(old, 'session_id'), text(old, 'model_family'))
    db.prepare('DELETE FROM fact WHERE scope = ? AND provider = ? AND event_key = ?').run(
      scope,
      provider,
      eventKey
    )
  }
  if (!winner) {
    return
  }
  const { event, fileId } = winner
  const price = priceUsageEvent(event, tokenBreakdown(event))
  db.prepare(`INSERT INTO fact(scope, provider, event_key, winner_file_id, session_id,
    model_family, raw_model, event_ms, ${TOKEN_COLUMNS.join(', ')},
    cost_nanodollars, cache_savings_nanodollars, unpriced)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    scope,
    provider,
    eventKey,
    fileId,
    event.sessionId,
    price.model,
    event.rawModel,
    event.timestampMs,
    ...tokenBindings(event),
    toNanodollars(price.costUsd),
    toNanodollars(price.cacheSavingsUsd),
    Number(price.unpriced)
  )
  changes.mark(key, event.timestampMs, event.sessionId, price.model)
}

function rebuildBin(db: SyncDatabase, { scope, provider, start }: BinKey): void {
  db.prepare('DELETE FROM bin WHERE scope = ? AND provider = ? AND bin_start_utc = ?').run(
    scope,
    provider,
    start
  )
  db.prepare(`INSERT INTO bin
    SELECT scope, provider, ?, model_family, COALESCE(raw_model, ''),
      ${TOKEN_COLUMNS.map((column) => `SUM(${column})`).join(', ')},
      SUM(cost_nanodollars), SUM(cache_savings_nanodollars), SUM(unpriced), COUNT(*)
    FROM fact WHERE scope = ? AND provider = ? AND event_ms >= ? AND event_ms < ?
    GROUP BY model_family, COALESCE(raw_model, '')`).run(
    start,
    scope,
    provider,
    start,
    start + BIN_MS
  )
}

function rebuildProviderSession(
  db: SyncDatabase,
  { scope, provider, sessionId }: SessionKey,
  cut: number
): void {
  db.prepare(
    "DELETE FROM session_last WHERE scope = ? AND provider = ? AND level = 'provider' AND model_key = '' AND session_id = ?"
  ).run(scope, provider, sessionId)
  db.prepare(`INSERT INTO session_last
    SELECT scope, provider, 'provider', '', session_id, event_ms FROM fact
    WHERE scope = ? AND provider = ? AND session_id = ? AND event_ms <= ?
    ORDER BY event_ms DESC LIMIT 1`).run(scope, provider, sessionId, cut)
}

function rebuildModelSession(
  db: SyncDatabase,
  { scope, provider, sessionId, modelKey }: ModelSessionKey,
  cut: number
): void {
  db.prepare(
    "DELETE FROM session_last WHERE scope = ? AND provider = ? AND level = 'model' AND model_key = ? AND session_id = ?"
  ).run(scope, provider, modelKey, sessionId)
  db.prepare(`INSERT INTO session_last
    SELECT scope, provider, 'model', model_family, session_id, event_ms FROM fact
    WHERE scope = ? AND provider = ? AND model_family = ? AND session_id = ? AND event_ms <= ?
    ORDER BY event_ms DESC LIMIT 1`).run(scope, provider, modelKey, sessionId, cut)
}

export function advanceLiveCut(db: SyncDatabase, cut: number): void {
  const previous = liveCutMs(db)
  if (cut < previous) {
    throw new Error('Cannot move the live ledger cutoff backward')
  }
  if (cut === previous) {
    return
  }
  const sessions = db
    .prepare(`SELECT DISTINCT scope, provider, session_id, model_family FROM fact
    WHERE event_ms > ? AND event_ms <= ?`)
    .all(previous, cut)
  const changes = new FactChanges()
  for (const row of sessions) {
    changes.markSession({
      scope: usageScopeSchema.parse(row.scope),
      provider: usageProviderSchema.parse(row.provider),
      sessionId: text(row, 'session_id'),
      modelKey: text(row, 'model_family')
    })
  }
  setMeta(db, 'live_cut_ms', cut)
  changes.flush(db)
}
