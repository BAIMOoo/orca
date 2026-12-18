import type SyncDatabase from '../../sqlite/sync-database'
import type { SqliteRow } from '../../sqlite/sqlite-statement'
import type { UsageDashboardScope } from '../../../shared/usage-dashboard/types'
import type { UsageEvent } from '../usage-dashboard-event'
import { integer, text } from '../ledger/ledger-sql'
import { readTokens } from '../ledger/ledger-tokens'
import { FactChanges, replaceFact } from '../ledger/ledger-fact-store'
import type { LedgerEventKey } from '../ledger/ledger-source-store'

function candidateEvent(row: SqliteRow): UsageEvent {
  return {
    key: text(row, 'event_key'),
    sessionId: text(row, 'session_id'),
    timestampMs: integer(row, 'event_ms'),
    cwd: null,
    rawModel: row.raw_model === null ? null : text(row, 'raw_model'),
    ...readTokens(row)
  }
}

function foldClaude(existing: UsageEvent, candidate: UsageEvent): void {
  existing.uncachedInputTokens = Math.max(
    existing.uncachedInputTokens,
    candidate.uncachedInputTokens
  )
  existing.cacheReadTokens = Math.max(existing.cacheReadTokens, candidate.cacheReadTokens)
  existing.cacheWriteTokens = Math.max(existing.cacheWriteTokens, candidate.cacheWriteTokens)
  existing.cacheWrite1hTokens = Math.max(existing.cacheWrite1hTokens, candidate.cacheWrite1hTokens)
  existing.outputTokens = Math.max(existing.outputTokens, candidate.outputTokens)
  existing.reasoningTokens = Math.max(existing.reasoningTokens, candidate.reasoningTokens)
  existing.contextTokens =
    existing.uncachedInputTokens + existing.cacheReadTokens + existing.cacheWriteTokens
  existing.rawModel ??= candidate.rawModel
}

function claim(
  db: SyncDatabase,
  scope: UsageDashboardScope,
  { provider, eventKey }: LedgerEventKey
) {
  const candidates = db.prepare(`SELECT c.* FROM candidate c
    JOIN source s ON s.file_id = c.file_id AND s.file_gen = c.file_gen
    LEFT JOIN cwd w ON w.cwd_id = c.cwd_id
    WHERE c.provider = ? AND c.event_key = ?
    AND (? = 'all' OR c.managed_source = 1 OR (c.provider <> 'antigravity' AND w.resolved_orca = 1))
    ORDER BY s.source_rank, c.file_id, c.ordinal, c.sub_index`)
  let winner: { fileId: number; event: UsageEvent } | null = null
  for (const row of candidates.iterate(provider, eventKey, scope)) {
    const event = candidateEvent(row)
    if (!winner) {
      winner = { fileId: integer(row, 'file_id'), event }
      if (provider !== 'claude') {
        break
      }
    } else {
      foldClaude(winner.event, event)
    }
  }
  return winner
}

export function reclaimEventKeys(
  db: SyncDatabase,
  keys: Iterable<LedgerEventKey>,
  scopes: readonly UsageDashboardScope[] = ['orca', 'all']
): void {
  const changes = new FactChanges()
  const unique = new Map<string, LedgerEventKey>()
  for (const key of keys) {
    unique.set(JSON.stringify([key.provider, key.eventKey]), key)
  }
  for (const key of unique.values()) {
    for (const scope of scopes) {
      replaceFact(
        db,
        changes,
        { scope, provider: key.provider },
        key.eventKey,
        claim(db, scope, key)
      )
    }
  }
  changes.flush(db)
}
