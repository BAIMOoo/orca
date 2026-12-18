import { expect, it } from 'vitest'
import { ledgerFixture, source, event, writeEvents, targets } from '../project/ledger-fixture'
import { publishUsageDashboard } from '../project/block-publisher'

it('path-shaped raw models publish as unknown while legitimate model IDs remain intact', () => {
  const fixture = ledgerFixture()
  const { ledger, db } = fixture
  try {
    const nowMs = Date.parse('2026-12-18T11:00:00Z')
    const unsafe = ['c:/models/qwen-32b', 'ollama//qwen', 'a/../b']
    const safe = ['claude-opus-4-6', 'openai/gpt-5']
    const records = [...unsafe, ...safe].map((model, i) =>
      event('opencode', `model-${i}`, nowMs, model, { uncachedInputTokens: i + 1 })
    )
    expect(records.map((record) => record.rawModel)).toEqual([...unsafe, ...safe])
    const fileId = writeEvents(ledger, source('opencode', 'models'), records)
    const snapshot = publishUsageDashboard(db, {
      nowMs,
      indexedAtMs: nowMs,
      lastReconciledMs: nowMs,
      targets: targets()
    })
    expect(
      db
        .prepare('SELECT raw_model FROM candidate WHERE file_id=? ORDER BY ordinal')
        .all(fileId)
        .map((row) => row.raw_model)
    ).toEqual([null, null, null, ...safe])
    for (const block of snapshot.blocks.filter((block) => block.provider === 'opencode')) {
      for (const window of Object.values(block.windows)) {
        expect(window.providerSummary).toMatchObject({
          totalProcessedTokens: 15,
          sessionCount: 5,
          hasUnpricedModels: true
        })
        expect(window.models.find((model) => model.model === 'unknown')).toMatchObject({
          totalProcessedTokens: 6,
          sessionCount: 3,
          rawModels: [],
          costUsd: 0,
          unpriced: true
        })
        expect(
          window.models
            .filter((model) => model.model !== 'unknown')
            .flatMap((model) => model.rawModels)
            .sort()
        ).toEqual(safe)
      }
    }
    for (const model of unsafe) {
      expect(JSON.stringify(snapshot.blocks)).not.toContain(model)
    }
  } finally {
    fixture.close()
  }
})
