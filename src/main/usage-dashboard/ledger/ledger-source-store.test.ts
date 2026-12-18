import { expect, it } from 'vitest'
import { ledgerFixture, source, event, writeEvents } from '../project/ledger-fixture'
import { setSourceDependency } from './ledger-source-store'
import { readDirty } from './ledger-dirty-store'
import { transaction } from './ledger-sql'

it('alias precedence, append cursor, dependency invalidation and file ID lifetime remain transactional', () => {
  const fixture = ledgerFixture()
  const { ledger, db } = fixture
  try {
    const nowMs = Date.parse('2026-12-18T11:00:00Z')
    const first = event('codex', 'same', nowMs, 'gpt-5', { uncachedInputTokens: 11 })
    const second = event('codex', 'same', nowMs, 'gpt-5', { uncachedInputTokens: 22 })
    const a = source('codex', 'a', true, 0)
    const b = source('codex', 'b', true, 1)
    const aId = writeEvents(ledger, a, [first])
    const bId = writeEvents(ledger, b, [second])
    const value = () =>
      db
        .prepare("SELECT uncached_input_tokens FROM fact WHERE scope='orca' AND event_key=?")
        .get(first.key)?.uncached_input_tokens
    expect(value()).toBe(11)
    ledger.updateRoot({
      rootId: 'root',
      provider: 'codex',
      discoveryGen: 1,
      lastCompleteGen: 1,
      status: 'complete'
    })
    transaction(db, () => setSourceDependency(db, aId, bId, 'muse-cwd'))
    ledger.updateSourceAliases(aId, 1, [{ rootId: 'root', pathKey: 'alias-a' }], 2, true)
    expect(value()).toBe(22)
    expect(db.prepare('SELECT path_key FROM source_path WHERE file_id=?').get(aId)?.path_key).toBe(
      'alias-a'
    )
    expect(
      readDirty(db).some((entry) => entry.kind === 'dependency' && entry.targetKey === String(bId))
    ).toBe(true)
    const append = {
      source: { ...b, size: 2048, byteOffset: 2048 },
      expectedByteOffset: 1024,
      candidates: [{ ordinal: 1, subIndex: 0, event: event('codex', 'new', nowMs, 'gpt-5') }],
      resolveOrca: () => null
    }
    expect(ledger.appendSource(append)).toBe(bId)
    expect(() => ledger.appendSource(append)).toThrow(/cursor/)
    expect(db.prepare('SELECT COUNT(*) AS n FROM candidate WHERE file_id=?').get(bId)?.n).toBe(2)
    ledger.removeSource(bId, 1)
    expect(value()).toBe(11)
    const replacement = writeEvents(ledger, source('codex', 'replacement'), [second])
    expect(replacement).toBeGreaterThan(bId)
    expect(() => ledger.removeSource(bId, 1)).toThrow(/generation/)
    expect(
      db.prepare('SELECT COUNT(*) AS n FROM candidate WHERE file_id=?').get(replacement)?.n
    ).toBe(1)
  } finally {
    fixture.close()
  }
})
