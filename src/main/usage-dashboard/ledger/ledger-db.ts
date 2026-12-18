import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
import SyncDatabase, { isSqliteAvailable } from '../../sqlite/sync-database'
import { openVersionedCacheDatabase } from '../../sqlite/versioned-cache-database'
import { hardenSqliteDatabaseFiles } from '../../sqlite/harden-database-files'
import {
  LEDGER_SCHEMA,
  LEDGER_SCHEMA_VERSION,
  LEDGER_TABLES,
  LEDGER_PARSER_VERSION,
  LEDGER_ATTRIBUTION_VERSION,
  LEDGER_PRICING_VERSION,
  LEDGER_BUCKET_VERSION
} from './ledger-schema'
import { meta, setMeta, text, transaction } from './ledger-sql'

type UnavailableReason =
  | 'sqlite-unavailable'
  | 'newer-schema'
  | 'invalid-schema'
  | 'busy'
  | 'permission'
  | 'disk-full'
  | 'corrupt'
  | 'open-failed'

export class LedgerUnavailableError extends Error {
  readonly state = 'unavailable'
  constructor(
    readonly reason: UnavailableReason,
    cause?: unknown
  ) {
    super(`Usage dashboard ledger unavailable: ${reason}`, { cause })
    this.name = 'LedgerUnavailableError'
  }
}

export function ledgerDatabasePath(baseDir: string): string {
  return join(resolve(baseDir), 'usage-dashboard', 'index-v2.sqlite')
}

function errorReason(error: unknown): UnavailableReason {
  const message = error instanceof Error ? error.message : ''
  const code = error instanceof Error && 'code' in error ? String(error.code) : ''
  const errcode = error instanceof Error && 'errcode' in error ? Number(error.errcode) & 255 : 0
  const details = `${code} ${message}`
  if (errcode === 5 || errcode === 6 || /SQLITE_(BUSY|LOCKED)|database is locked/i.test(details)) {
    return 'busy'
  }
  if (errcode === 13 || /ENOSPC|SQLITE_FULL|database or disk is full/i.test(details)) {
    return 'disk-full'
  }
  if (errcode === 8 || /EACCES|EPERM|SQLITE_(READONLY|PERM)|read.only database/i.test(details)) {
    return 'permission'
  }
  if (
    errcode === 11 ||
    errcode === 26 ||
    /SQLITE_(CORRUPT|NOTADB)|file is not a database|database disk image is malformed/i.test(details)
  ) {
    return 'corrupt'
  }
  return 'open-failed'
}

const versions = {
  schema_version: LEDGER_SCHEMA_VERSION,
  parser_version: LEDGER_PARSER_VERSION,
  attribution_version: LEDGER_ATTRIBUTION_VERSION,
  pricing_version: LEDGER_PRICING_VERSION,
  bucket_version: LEDGER_BUCKET_VERSION,
  calendar_version: LEDGER_BUCKET_VERSION
}

function seed(db: SyncDatabase): void {
  const insert = db.prepare('INSERT OR IGNORE INTO meta(key, value) VALUES (?, ?)')
  for (const [key, value] of Object.entries({
    ...versions,
    index_epoch: randomUUID(),
    revision: 0,
    fact_revision: 0,
    live_cut_ms: -8_640_000_000_000_000,
    catalog_fingerprint: '',
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone
  })) {
    insert.run(key, String(value))
  }
}

function schemaVersion(db: SyncDatabase): number | null {
  if (Number(db.pragma('user_version', { simple: true })) > LEDGER_SCHEMA_VERSION) {
    throw new LedgerUnavailableError('newer-schema')
  }
  const table = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meta'")
    .get()
  if (!table) {
    const other = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .get()
    if (other) {
      throw new LedgerUnavailableError('invalid-schema')
    }
    return null
  }
  const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()
  const version = row ? Number(text(row, 'value')) : Number.NaN
  if (version > LEDGER_SCHEMA_VERSION) {
    throw new LedgerUnavailableError('newer-schema')
  }
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new LedgerUnavailableError('invalid-schema')
  }
  return version
}

function checkVersions(db: SyncDatabase): void {
  for (const [key, expected] of Object.entries(versions)) {
    const actual = Number(meta(db, key))
    if (actual !== expected) {
      throw new LedgerUnavailableError(actual > expected ? 'newer-schema' : 'invalid-schema')
    }
  }
}

function rebuildOlder(db: SyncDatabase): void {
  transaction(
    db,
    () => {
      const version = schemaVersion(db)
      if (version === null || version === LEDGER_SCHEMA_VERSION) {
        return
      }
      // Rebuild in place under an SQLite lock, avoiding unlink races with other readers.
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all()
      if (tables.some((row) => !LEDGER_TABLES.some((table) => table === text(row, 'name')))) {
        throw new LedgerUnavailableError('invalid-schema')
      }
      for (const table of LEDGER_TABLES) {
        db.exec(`DROP TABLE IF EXISTS ${table}`)
      }
      db.exec(LEDGER_SCHEMA)
      seed(db)
    },
    'EXCLUSIVE'
  )
}

function checkPath(path: string, directory: boolean): void {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (stat && (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile()))) {
    throw new LedgerUnavailableError('invalid-schema')
  }
}

export function openUsageDashboardLedger(baseDir: string): SyncDatabase {
  if (!isSqliteAvailable()) {
    throw new LedgerUnavailableError('sqlite-unavailable')
  }
  const path = ledgerDatabasePath(baseDir)
  const directory = join(resolve(baseDir), 'usage-dashboard')
  let db: SyncDatabase | undefined
  try {
    checkPath(directory, true)
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    if (process.platform !== 'win32') {
      chmodSync(directory, 0o700)
    }
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      checkPath(path + suffix, false)
    }
    if (existsSync(path)) {
      const existing = new SyncDatabase(path, { fileMustExist: true, timeout: 250 })
      try {
        const version = schemaVersion(existing)
        if (version !== null && version < LEDGER_SCHEMA_VERSION) {
          rebuildOlder(existing)
        } else if (version === LEDGER_SCHEMA_VERSION) {
          checkVersions(existing)
        }
      } finally {
        existing.close()
      }
    }
    db = openVersionedCacheDatabase(path, {
      version: LEDGER_SCHEMA_VERSION,
      sql: `BEGIN IMMEDIATE; ${LEDGER_SCHEMA}`,
      directoryMode: 0o700,
      busyTimeoutMs: 250,
      removal: 'fail-fast',
      beforeRemove: () => {
        // The generic cache opener cannot hold an exclusive SQLite lock across unlink.
        throw new LedgerUnavailableError('corrupt')
      },
      afterSchema: (connection) => {
        seed(connection)
        checkVersions(connection)
        connection.exec('COMMIT')
      }
    })
    db.exec('PRAGMA foreign_keys = ON;')
    if (db.pragma('journal_mode', { simple: true }) !== 'wal') {
      throw new LedgerUnavailableError('open-failed')
    }
    const connection = db
    transaction(connection, () => {
      setMeta(connection, 'write_probe', 'ok')
      connection.prepare("DELETE FROM meta WHERE key = 'write_probe'").run()
    })
    hardenSqliteDatabaseFiles(path)
    if (process.platform !== 'win32') {
      for (const suffix of ['', '-wal', '-shm']) {
        if (existsSync(path + suffix) && (lstatSync(path + suffix).mode & 0o077) !== 0) {
          throw new LedgerUnavailableError('permission')
        }
      }
    }
    return db
  } catch (error) {
    db?.close()
    throw error instanceof LedgerUnavailableError
      ? error
      : new LedgerUnavailableError(errorReason(error), error)
  }
}
