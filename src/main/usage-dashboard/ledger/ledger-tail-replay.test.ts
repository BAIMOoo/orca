import { expect, it } from 'vitest'
import { ledgerFixture, source, event, targets } from '../project/ledger-fixture'
import { publishUsageDashboard } from '../project/block-publisher'

it('replayed tail candidates replace or revoke every subIndex while a normal append rejects conflicts', () => {
  const fixture = ledgerFixture()
  const { ledger, db } = fixture
  try {
    const nowMs = Date.parse('2026-12-18T11:00:00Z')
    const info = { ...source('codex', 'tail-source'), size: 180, byteOffset: 100 }
    const first = event('codex', 'complete', nowMs, 'gpt-5', { uncachedInputTokens: 11 })
    const tentative = event('codex', 'tentative', nowMs, 'unknown-1', { uncachedInputTokens: 13 })
    const sub = event('codex', 'tentative-sub', nowMs, 'unknown-2', { uncachedInputTokens: 5 })
    const fileId = ledger.replaceSource({
      source: info,
      resolveOrca: () => null,
      candidates: [
        { event: first, ordinal: 0, subIndex: 0 },
        { event: tentative, ordinal: 1, subIndex: 0 },
        { event: sub, ordinal: 1, subIndex: 1 }
      ]
    })
    const changed = event('codex', 'changed', nowMs, 'gpt-5', { uncachedInputTokens: 17 })
    const next = event('codex', 'next-tail', nowMs, 'unknown-3', { uncachedInputTokens: 7 })
    const append = {
      source: { ...info, size: 250, byteOffset: 200 },
      expectedByteOffset: 100,
      candidates: [
        { event: changed, ordinal: 1, subIndex: 0 },
        { event: next, ordinal: 2, subIndex: 0 }
      ],
      resolveOrca: () => null
    }
    expect(() => ledger.appendSource(append)).toThrow(/constraint/i)
    expect(
      db.prepare('SELECT byte_offset FROM source WHERE file_id=?').get(fileId)?.byte_offset
    ).toBe(100)
    const options = {
      nowMs,
      indexedAtMs: nowMs,
      lastReconciledMs: nowMs,
      targets: targets(['orca'])
    }
    const summary = () =>
      publishUsageDashboard(db, options).blocks.find((block) => block.provider === 'codex')!
        .windows['24h']
    expect(summary().providerSummary.totalProcessedTokens).toBe(29)
    expect(ledger.appendSource({ ...append, truncateFromOrdinal: 1 })).toBe(fileId)
    expect(summary().providerSummary).toMatchObject({
      totalProcessedTokens: 35,
      sessionCount: 3,
      hasUnpricedModels: true
    })
    expect(
      db
        .prepare('SELECT event_key FROM candidate WHERE file_id=? ORDER BY ordinal, sub_index')
        .all(fileId)
        .map((row) => row.event_key)
    ).toEqual([first.key, changed.key, next.key])
    for (const invalid of [-1, 0.5, Number.NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() =>
        ledger.appendSource({
          ...append,
          expectedByteOffset: 200,
          candidates: [],
          truncateFromOrdinal: invalid
        })
      ).toThrow(/ordinal/i)
    }
    expect(
      ledger.appendSource({
        source: { ...info, size: 200, byteOffset: 200 },
        expectedByteOffset: 200,
        truncateFromOrdinal: 2,
        candidates: [],
        resolveOrca: () => null
      })
    ).toBe(fileId)
    const final = summary()
    expect(final.providerSummary).toMatchObject({
      totalProcessedTokens: 28,
      sessionCount: 2,
      hasUnpricedModels: false
    })
    expect(final.models.map((row) => row.model)).toEqual(['gpt-5'])
    expect(
      db
        .prepare('SELECT event_key FROM candidate WHERE file_id=? ORDER BY ordinal')
        .all(fileId)
        .map((row) => row.event_key)
    ).toEqual([first.key, changed.key])
  } finally {
    fixture.close()
  }
})
