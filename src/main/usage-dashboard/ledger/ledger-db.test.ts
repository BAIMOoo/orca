import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import SyncDatabase from '../../sqlite/sync-database'
import { ledgerDatabasePath, openUsageDashboardLedger } from './ledger-db'
import { completeDirty, enqueueDirty, readDirty } from './ledger-dirty-store'
import { readPublication } from './ledger-publication-store'
import { setMeta, transaction } from './ledger-sql'
import { publishUsageDashboard } from '../project/block-publisher'
import { event, ledgerFixture, source, targets, writeEvents } from '../project/ledger-fixture'

it('atomic-publication-rollback-and-newer-schema-protection', () => {
  const fixture = ledgerFixture()
  const { db, ledger, directory } = fixture
  const path = ledgerDatabasePath(directory)
  const reader = new SyncDatabase(path, { readonly: true })
  try {
    const nowMs = Date.parse('2026-12-18T10:43:00Z')
    const value = event('codex', 'one', nowMs, 'gpt-5')
    const id = writeEvents(ledger, source('codex', 'one'), [value])
    const options = {
      nowMs,
      indexedAtMs: nowMs,
      lastReconciledMs: nowMs,
      targets: targets(['orca'])
    }
    const snapshot = publishUsageDashboard(db, options)
    expect(readPublication(reader)).toEqual(snapshot)
    expect(() =>
      ledger.replaceSource({
        source: { ...source('codex', 'one'), fileGen: 2 },
        candidates: [
          { ordinal: 0, subIndex: 0, event: value },
          { ordinal: 0, subIndex: 0, event: value }
        ],
        resolveOrca: () => null
      })
    ).toThrow()
    expect(db.prepare('SELECT file_gen FROM candidate WHERE file_id = ?').get(id)?.file_gen).toBe(1)
    expect(readPublication(reader)).toEqual(snapshot)
    expect(() =>
      transaction(db, () => {
        db.prepare('DELETE FROM candidate WHERE file_id = ?').run(id)
        db.prepare('UPDATE publication SET is_current = 0').run()
        expect(readPublication(reader)).toEqual(snapshot)
        throw new Error('fixture interruption')
      })
    ).toThrow('fixture interruption')
    expect(readPublication(reader)).toEqual(snapshot)
    expect(db.prepare('SELECT COUNT(*) AS n FROM candidate').get()?.n).toBe(1)
    expect(db.prepare('SELECT COUNT(*) AS n FROM publication WHERE is_current = 1').get()?.n).toBe(
      1
    )
    const next = publishUsageDashboard(db, { ...options, nowMs: nowMs + 1 })
    expect(next.blocks.map((block) => block.version)).toEqual(
      snapshot.blocks.map((block) => block.version)
    )
    expect(readPublication(reader, snapshot.publication.revision)).toEqual(snapshot)
    expect(db.prepare('SELECT COUNT(*) AS n FROM published_block').get()?.n).toBe(5)
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal')
    expect(db.pragma('auto_vacuum', { simple: true })).toBe(2)
    if (process.platform !== 'win32') {
      expect(lstatSync(path).mode & 0o777).toBe(0o600)
      for (const suffix of ['-wal', '-shm']) {
        if (existsSync(path + suffix)) {
          expect(lstatSync(path + suffix).mode & 0o777).toBe(0o600)
        }
      }
    }
    setMeta(db, 'schema_version', 999)
    expect(() => openUsageDashboardLedger(directory)).toThrow(/newer-schema/)
    expect(db.prepare("SELECT value FROM meta WHERE key='schema_version'").get()?.value).toBe('999')
    expect(readPublication(reader)).toEqual(next)
    expect(existsSync(path)).toBe(true)
  } finally {
    reader.close()
    fixture.close()
  }
})

it('invalid and unwritable databases retain their original bytes', () => {
  const directory = mkdtempSync(join(tmpdir(), 'orca-ledger-protection-'))
  const path = ledgerDatabasePath(directory)
  try {
    const db = openUsageDashboardLedger(directory)
    db.close()
    const original = readFileSync(path)
    if (process.platform === 'win32' || process.getuid?.() !== 0) {
      chmodSync(path, 0o400)
      try {
        expect(() => openUsageDashboardLedger(directory)).toThrow(/permission|open-failed/)
      } finally {
        chmodSync(path, 0o600)
      }
      expect(readFileSync(path)).toEqual(original)
    }
    const corrupt = Buffer.from('invalid SQLite ledger fixture')
    writeFileSync(path, corrupt)
    expect(() => openUsageDashboardLedger(directory)).toThrow(/corrupt/)
    expect(readFileSync(path)).toEqual(corrupt)
    expect(dirname(path)).toBe(join(directory, 'usage-dashboard'))
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

it('known older private schema rebuilds under a transaction with a new epoch', () => {
  const fixture = ledgerFixture()
  const { db, directory } = fixture
  try {
    const oldEpoch = db.prepare("SELECT value FROM meta WHERE key='index_epoch'").get()?.value
    setMeta(db, 'schema_version', 1)
    const rebuilt = openUsageDashboardLedger(directory)
    try {
      expect(
        rebuilt.prepare("SELECT value FROM meta WHERE key='schema_version'").get()?.value
      ).toBe('2')
      expect(
        rebuilt.prepare("SELECT value FROM meta WHERE key='index_epoch'").get()?.value
      ).not.toBe(oldEpoch)
      expect(readPublication(rebuilt)).toBeNull()
    } finally {
      rebuilt.close()
    }
  } finally {
    fixture.close()
  }
})

it('busy writer preserves the database and dirty acknowledgements preserve newer work', () => {
  const fixture = ledgerFixture()
  const { db, directory } = fixture
  try {
    const old = enqueueDirty(db, 'source', 'fixture', null, 1)
    const newer = enqueueDirty(db, 'source', 'fixture', null, 2)
    completeDirty(db, 'source', 'fixture', old)
    expect(readDirty(db).map((entry) => entry.dirtySeq)).toEqual([newer])
    db.exec('BEGIN IMMEDIATE')
    try {
      expect(() => openUsageDashboardLedger(directory)).toThrow(/busy/)
    } finally {
      db.exec('ROLLBACK')
    }
    const reopened = openUsageDashboardLedger(directory)
    try {
      expect(readDirty(reopened).map((entry) => entry.dirtySeq)).toEqual([newer])
    } finally {
      reopened.close()
    }
  } finally {
    fixture.close()
  }
})
