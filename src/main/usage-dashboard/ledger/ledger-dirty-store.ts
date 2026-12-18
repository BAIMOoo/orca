import type SyncDatabase from '../../sqlite/sync-database'
import { incrementMeta, integer, text } from './ledger-sql'

export type LedgerDirtyEntry = {
  dirtySeq: number
  kind: string
  targetKey: string
  payload: unknown
  createdAtMs: number
}

export function enqueueDirty(
  db: SyncDatabase,
  kind: string,
  targetKey: string,
  payload: unknown,
  nowMs = Date.now()
): number {
  const result = db
    .prepare('INSERT INTO dirty(kind, target_key, payload_json, created_at_ms) VALUES (?, ?, ?, ?)')
    .run(kind, targetKey, JSON.stringify(payload ?? null), nowMs)
  const seq = Number(result.lastInsertRowid)
  if (!Number.isSafeInteger(seq)) {
    throw new Error('Ledger dirty sequence exhausted')
  }
  return seq
}

export function readDirty(db: SyncDatabase, limit = 256): LedgerDirtyEntry[] {
  return db
    .prepare('SELECT * FROM dirty ORDER BY dirty_seq LIMIT ?')
    .all(limit)
    .map((row) => ({
      dirtySeq: integer(row, 'dirty_seq'),
      kind: text(row, 'kind'),
      targetKey: text(row, 'target_key'),
      payload: JSON.parse(text(row, 'payload_json')),
      createdAtMs: integer(row, 'created_at_ms')
    }))
}

export function completeDirty(
  db: SyncDatabase,
  kind: string,
  targetKey: string,
  throughSeq: number
): void {
  db.prepare('DELETE FROM dirty WHERE kind = ? AND target_key = ? AND dirty_seq <= ?').run(
    kind,
    targetKey,
    throughSeq
  )
}

export function markProjectionDirty(db: SyncDatabase): void {
  incrementMeta(db, 'fact_revision')
  enqueueDirty(db, 'publication', 'blocks', null)
}

export function publicationDirtyWatermark(db: SyncDatabase): number {
  const row = db
    .prepare(
      "SELECT COALESCE(MAX(dirty_seq), 0) AS seq FROM dirty WHERE kind = 'publication' AND target_key = 'blocks'"
    )
    .get()
  return row ? integer(row, 'seq') : 0
}
