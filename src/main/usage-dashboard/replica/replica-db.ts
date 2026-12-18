import { chmodSync, existsSync, lstatSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import SyncDatabase, { isSqliteAvailable } from '../../sqlite/sync-database'
import { hardenSqliteDatabaseFiles } from '../../sqlite/harden-database-files'
import { isSqliteCorruption, isTransientSqliteContention } from '../../sqlite/sqlite-read-failure'
import { transaction } from '../ledger/ledger-sql'
import type { UsageDashboardReplicaErrorReason } from '../../../shared/usage-dashboard/replica-types'

const VERSION = 2
const SCHEMA = `
  CREATE TABLE replica_host (
    profile_id TEXT NOT NULL,
    host_identity TEXT NOT NULL,
    tenant_key TEXT NOT NULL,
    pairing_epoch TEXT NOT NULL,
    auth_epoch TEXT NOT NULL,
    all_admitted INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (profile_id, host_identity)
  );
  CREATE TABLE replica_block (
    id INTEGER PRIMARY KEY,
    profile_id TEXT NOT NULL,
    host_identity TEXT NOT NULL,
    scope TEXT NOT NULL,
    provider TEXT NOT NULL,
    slice TEXT NOT NULL,
    payload TEXT NOT NULL,
    last_accessed_at_ms INTEGER NOT NULL,
    UNIQUE (profile_id, host_identity, scope, provider, slice),
    FOREIGN KEY (profile_id, host_identity) REFERENCES replica_host ON DELETE CASCADE
  );
  CREATE INDEX replica_lru ON replica_block(last_accessed_at_ms, id);
  PRAGMA user_version = ${VERSION};
`

export class ReplicaError extends Error {
  constructor(readonly reason: UsageDashboardReplicaErrorReason) {
    super(`Usage dashboard replica unavailable: ${reason}`)
  }
}

export function replicaErrorReason(error: unknown): UsageDashboardReplicaErrorReason {
  if (error instanceof ReplicaError) {
    return error.reason
  }
  if (isTransientSqliteContention(error)) {
    return 'busy'
  }
  if (isSqliteCorruption(error)) {
    return 'corrupt'
  }
  const code = error instanceof Error && 'code' in error ? String(error.code) : ''
  const message = error instanceof Error ? error.message : ''
  const errcode = error instanceof Error && 'errcode' in error ? Number(error.errcode) & 255 : 0
  if (errcode === 13 || /ENOSPC|SQLITE_FULL|database or disk is full/i.test(`${code} ${message}`)) {
    return 'disk-full'
  }
  if (
    errcode === 8 ||
    errcode === 3 ||
    errcode === 14 ||
    /EACCES|EPERM|SQLITE_(READONLY|PERM)|read.only database/i.test(`${code} ${message}`)
  ) {
    return 'permission'
  }
  return 'open-failed'
}

export function replicaDatabasePath(baseDir: string): string {
  return join(resolve(baseDir), 'usage-dashboard', 'replicas-v2.sqlite')
}

function checkPath(path: string, directory: boolean): void {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (stat && (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile()))) {
    throw new ReplicaError('invalid-schema')
  }
}

function checkVersion(db: SyncDatabase): boolean {
  const version = Number(db.pragma('user_version', { simple: true }))
  if (version > VERSION) {
    throw new ReplicaError('newer-schema')
  }
  if (version === VERSION) {
    // Validate the required columns before any persistent change.
    db.prepare(
      'SELECT profile_id, host_identity, tenant_key, pairing_epoch, auth_epoch, all_admitted FROM replica_host LIMIT 0'
    ).all()
    db.prepare(
      'SELECT id, profile_id, host_identity, scope, provider, slice, payload, last_accessed_at_ms FROM replica_block LIMIT 0'
    ).all()
    return true
  }
  if (
    version !== 0 ||
    db.prepare("SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").get()
  ) {
    throw new ReplicaError('invalid-schema')
  }
  return false
}

export function openReplicaDatabase(baseDir: string): SyncDatabase {
  if (!isSqliteAvailable()) {
    throw new ReplicaError('sqlite-unavailable')
  }
  const path = replicaDatabasePath(baseDir)
  const directory = join(resolve(baseDir), 'usage-dashboard')
  checkPath(directory, true)
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  if (process.platform !== 'win32') {
    chmodSync(directory, 0o700)
  }
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    checkPath(path + suffix, false)
  }
  if (existsSync(path)) {
    const probe = new SyncDatabase(path, { readonly: true, fileMustExist: true, timeout: 250 })
    try {
      checkVersion(probe)
    } finally {
      probe.close()
    }
  }
  const db = new SyncDatabase(path, { timeout: 250 })
  try {
    const initialized = checkVersion(db)
    if (!initialized) {
      db.exec('PRAGMA auto_vacuum = INCREMENTAL')
      transaction(db, () => {
        if (!checkVersion(db)) {
          db.exec(SCHEMA)
        }
      })
    } else {
      // Acquire the writer lock and check write access before changing persistent pragmas.
      transaction(db, () => db.exec('UPDATE replica_host SET all_admitted = all_admitted WHERE 0'))
    }
    if (
      Number(db.pragma('auto_vacuum', { simple: true })) !== 2 ||
      db.pragma('journal_mode = WAL', { simple: true }) !== 'wal'
    ) {
      throw new ReplicaError('invalid-schema')
    }
    db.exec('PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON; PRAGMA journal_size_limit = 0;')
    hardenSqliteDatabaseFiles(path)
    if (process.platform !== 'win32') {
      for (const suffix of ['', '-wal', '-shm']) {
        if (existsSync(path + suffix) && (lstatSync(path + suffix).mode & 0o077) !== 0) {
          throw new ReplicaError('permission')
        }
      }
    }
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
