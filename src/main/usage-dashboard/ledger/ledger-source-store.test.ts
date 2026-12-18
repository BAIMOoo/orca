import { expect, it } from 'vitest'
import { ledgerFixture, source, event, writeEvents, targets } from '../project/ledger-fixture'
import { publishUsageDashboard } from '../project/block-publisher'
import {
  setSourceDependency,
  type LedgerSource,
  type LedgerSourcePath
} from './ledger-source-store'
import type { UsageEvent } from '../usage-dashboard-event'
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

it('atomic-path-takeover-and-tail-truncation', () => {
  const fixture = ledgerFixture()
  const { ledger, db } = fixture
  try {
    const nowMs = Date.parse('2026-12-18T11:00:00Z')
    const aliasA = { rootId: 'root', pathKey: 'sessions/a.jsonl' }
    const aliasB = { rootId: 'root', pathKey: 'sessions/b.jsonl' }
    ledger.updateRoot({
      rootId: 'root',
      provider: 'muse',
      discoveryGen: 1,
      lastCompleteGen: 1,
      status: 'complete'
    })
    const write = (info: LedgerSource, paths: LedgerSourcePath[], events: UsageEvent[]) =>
      ledger.replaceSource({
        source: info,
        paths,
        candidates: events.map((event, ordinal) => ({ event, ordinal, subIndex: 0 })),
        resolveOrca: () => null
      })
    const first = event('muse', 'shared', nowMs, 'gpt-5', { uncachedInputTokens: 11 })
    const oldOnly = event('muse', 'old-only', nowMs, 'gpt-5', { uncachedInputTokens: 13 })
    const oldId = write(source('muse', 'old-physical', true, 0), [aliasA, aliasB], [first, oldOnly])
    const childId = writeEvents(ledger, source('muse', 'child'), [
      event('muse', 'child', nowMs, 'gpt-5', { uncachedInputTokens: 3 })
    ])
    transaction(db, () => setSourceDependency(db, oldId, childId, 'muse-cwd'))
    const value = (key: string) =>
      db
        .prepare("SELECT uncached_input_tokens FROM fact WHERE scope='orca' AND event_key=?")
        .get(key)?.uncached_input_tokens
    const owner = (alias: LedgerSourcePath) =>
      db
        .prepare('SELECT file_id FROM source_path WHERE root_id=? AND path_key=?')
        .get(alias.rootId, alias.pathKey)?.file_id
    const second = event('muse', 'shared', nowMs, 'gpt-5', { uncachedInputTokens: 22 })
    const newOnly = event('muse', 'new-only', nowMs, 'gpt-5', { uncachedInputTokens: 5 })
    const newId = write(
      source('muse', 'new-physical', true, 1),
      [aliasA, aliasA],
      [second, newOnly]
    )
    expect(owner(aliasA)).toBe(newId)
    expect(owner(aliasB)).toBe(oldId)
    expect(value(first.key)).toBe(11)
    expect(value(oldOnly.key)).toBe(13)
    const options = {
      nowMs,
      indexedAtMs: nowMs,
      lastReconciledMs: nowMs,
      targets: targets(['orca'])
    }
    const before = publishUsageDashboard(db, options)
    expect(
      before.blocks.find((block) => block.provider === 'muse')?.windows['24h'].providerSummary
        .totalProcessedTokens
    ).toBe(32)

    // A failed candidate insert must restore the original path and source after takeover.
    expect(() =>
      ledger.replaceSource({
        source: source('muse', 'failed-physical'),
        paths: [aliasB],
        candidates: [
          { event: second, ordinal: 0, subIndex: 0 },
          { event: second, ordinal: 0, subIndex: 0 }
        ],
        resolveOrca: () => null
      })
    ).toThrow()
    expect(owner(aliasB)).toBe(oldId)
    expect(value(oldOnly.key)).toBe(13)
    expect(
      db.prepare('SELECT file_id FROM source WHERE physical_key=?').get('failed-physical')
    ).toBeUndefined()

    const tail = event('muse', 'tentative-tail', nowMs, 'gpt-5', { uncachedInputTokens: 7 })
    const info = source('muse', 'last-replacement', true, 2)
    const tailId = write(info, [aliasB], [tail])
    expect(owner(aliasB)).toBe(tailId)
    expect(db.prepare('SELECT file_id FROM source WHERE file_id=?').get(oldId)).toBeUndefined()
    expect(db.prepare('SELECT file_id FROM candidate WHERE file_id=?').get(oldId)).toBeUndefined()
    expect(value(first.key)).toBe(22)
    expect(value(oldOnly.key)).toBeUndefined()
    expect(
      readDirty(db).some(
        (entry) => entry.kind === 'dependency' && entry.targetKey === String(childId)
      )
    ).toBe(true)
    const after = publishUsageDashboard(db, options)
    expect(
      after.blocks.find((block) => block.provider === 'muse')?.windows['24h'].providerSummary
        .totalProcessedTokens
    ).toBe(37)

    const replayed = event('muse', 'replayed-tail', nowMs, 'gpt-5', { uncachedInputTokens: 17 })
    expect(
      ledger.appendSource({
        source: { ...info, byteOffset: 2048, size: 2048 },
        expectedByteOffset: 1024,
        truncateFromOrdinal: 0,
        candidates: [{ event: replayed, ordinal: 0, subIndex: 0 }],
        resolveOrca: () => null
      })
    ).toBe(tailId)
    expect(value(tail.key)).toBeUndefined()
    expect(value(replayed.key)).toBe(17)
    const replayedSnapshot = publishUsageDashboard(db, options)
    expect(
      replayedSnapshot.blocks.find((block) => block.provider === 'muse')?.windows['24h']
        .providerSummary.totalProcessedTokens
    ).toBe(47)
    ledger.updateSourceAliases(tailId, 1, [aliasA, aliasB], 2, true)
    expect(owner(aliasA)).toBe(tailId)
    expect(db.prepare('SELECT file_id FROM source WHERE file_id=?').get(newId)).toBeUndefined()
    expect(value(first.key)).toBeUndefined()
    expect(value(newOnly.key)).toBeUndefined()
    expect(value(replayed.key)).toBe(17)
    const reassigned = publishUsageDashboard(db, options)
    expect(
      reassigned.blocks.find((block) => block.provider === 'muse')?.windows['24h'].providerSummary
        .totalProcessedTokens
    ).toBe(20)
  } finally {
    fixture.close()
  }
})
