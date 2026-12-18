import type SyncDatabase from '../../sqlite/sync-database'
import type { SqliteRow } from '../../sqlite/sqlite-statement'

export function transaction<T>(
  db: SyncDatabase,
  work: () => T,
  mode: 'IMMEDIATE' | 'DEFERRED' | 'EXCLUSIVE' = 'IMMEDIATE'
): T {
  if (db.isTransaction) {
    throw new Error('Nested ledger transaction')
  }
  db.exec(`BEGIN ${mode}`)
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    if (db.isTransaction) {
      db.exec('ROLLBACK')
    }
    throw error
  }
}

export function text(row: SqliteRow, key: string): string {
  const value = row[key]
  if (typeof value !== 'string') {
    throw new Error(`Expected ledger text column ${key}`)
  }
  return value
}

export function integer(row: SqliteRow, key: string): number {
  const value = row[key]
  if (
    (typeof value !== 'number' && typeof value !== 'bigint') ||
    !Number.isSafeInteger(Number(value))
  ) {
    throw new Error(`Expected safe ledger integer column ${key}`)
  }
  return Number(value)
}

export function wideInteger(row: SqliteRow, key: string): bigint {
  const value = row[key]
  if (typeof value === 'bigint') {
    return value
  }
  return BigInt(integer(row, key))
}

export function meta(db: SyncDatabase, key: string): string {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key)
  if (!row) {
    throw new Error(`Missing ledger metadata ${key}`)
  }
  return text(row, 'value')
}

export function setMeta(db: SyncDatabase, key: string, value: string | number): void {
  db.prepare(
    'INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, String(value))
}

export function incrementMeta(db: SyncDatabase, key: string): number {
  const next = Number(meta(db, key)) + 1
  if (!Number.isSafeInteger(next)) {
    throw new Error('Ledger revision exhausted')
  }
  setMeta(db, key, next)
  return next
}
