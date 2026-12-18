import { expect, it } from 'vitest'
import { projectReportBlocksToQueryResponse } from '../../../shared/usage-dashboard'
import { aggregateUsageDashboard } from '../usage-dashboard-aggregator'
import { publishUsageDashboard } from './block-publisher'
import { diagnostics, event, ledgerFixture, source, targets, writeEvents } from './ledger-fixture'

it('claude-scope-first-and-max-copy-delete-rollback', () => {
  const fixture = ledgerFixture()
  const { ledger, db } = fixture
  try {
    const nowMs = Date.parse('2026-12-18T11:00:00Z')
    const old = nowMs - 91 * 86_400_000
    const local = event('claude', 'same', nowMs, 'claude-opus-5', {
      uncachedInputTokens: 100,
      cacheReadTokens: 20,
      cacheWriteTokens: 80,
      cacheWrite1hTokens: 50
    })
    const external = event('claude', 'same', old, null, {
      uncachedInputTokens: 250,
      cacheReadTokens: 4,
      cacheWriteTokens: 100,
      cacheWrite1hTokens: 12,
      outputTokens: 50
    })
    const localId = writeEvents(ledger, source('claude', 'local', true, 1), [local])
    const externalId = writeEvents(ledger, source('claude', 'external', false, 2), [external])
    const older = event('codex', 'old-winner', old, 'gpt-5', { uncachedInputTokens: 999 })
    const recent = event('codex', 'old-winner', nowMs, 'gpt-5', { uncachedInputTokens: 800 })
    const oldId = writeEvents(ledger, source('codex', 'older', true, 0), [older])
    writeEvents(ledger, source('codex', 'recent', true, 1), [recent])
    const options = { nowMs, indexedAtMs: nowMs, lastReconciledMs: nowMs, targets: targets() }
    const first = publishUsageDashboard(db, options)
    const firstBlock = (scope: 'orca' | 'all') =>
      first.blocks.find((block) => block.scope === scope && block.provider === 'claude')!
    expect(firstBlock('orca').windows['90d'].providerSummary.totalProcessedTokens).toBe(200)
    expect(firstBlock('all').windows['90d'].providerSummary.totalProcessedTokens).toBe(420)
    expect(firstBlock('all').windows['90d'].providerSummary.cacheWriteTokens).toBe(100)
    expect(firstBlock('all').windows['90d'].models[0].rawModels).toEqual(['claude-opus-5'])
    expect(
      first.blocks.find((block) => block.scope === 'all' && block.provider === 'codex')?.windows[
        '90d'
      ].models
    ).toEqual([])
    ledger.removeSource(externalId, 1)
    ledger.removeSource(oldId, 1)
    const second = publishUsageDashboard(db, options)
    expect(
      second.blocks.find((block) => block.scope === 'all' && block.provider === 'claude')?.windows[
        '90d'
      ]
    ).toEqual(firstBlock('orca').windows['90d'])
    const actual = projectReportBlocksToQueryResponse(second.blocks, {
      scope: 'all',
      range: '90d',
      nowMs,
      asOfMs: nowMs
    })
    const fresh = aggregateUsageDashboard(
      [local, recent],
      { scope: 'all', range: '90d' },
      nowMs,
      diagnostics
    )
    expect(
      actual.providers.map(({ costUsd, ...provider }) => [Math.round(costUsd * 1e9), provider])
    ).toEqual(
      fresh.providers.map(({ costUsd, ...provider }) => [Math.round(costUsd * 1e9), provider])
    )
    expect(
      db.prepare("SELECT winner_file_id FROM fact WHERE scope='all' AND provider='claude'").get()
        ?.winner_file_id
    ).toBe(localId)
  } finally {
    fixture.close()
  }
})
