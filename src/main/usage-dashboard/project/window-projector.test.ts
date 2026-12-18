import { expect, it, vi } from 'vitest'
import { projectReportBlocksToQueryResponse } from '../../../shared/usage-dashboard'
import { liveCutMs } from '../ledger/ledger-fact-store'
import { readPublication } from '../ledger/ledger-publication-store'
import { projectReportBlocks, publishUsageDashboard } from './block-publisher'
import { event, ledgerFixture, source, targets, writeEvents } from './ledger-fixture'

it.each(['GMT+5', 'GMT-8'])('publishes the runtime fixed-offset timezone (%s)', (zone) => {
  vi.stubEnv('TZ', zone)
  const fixture = ledgerFixture()
  const { ledger, db } = fixture
  try {
    const nowMs = Date.parse('2026-12-18T10:43:00Z')
    writeEvents(ledger, source('codex', 'offset-zone'), [event('codex', 'current', nowMs, 'gpt-5')])
    const snapshot = publishUsageDashboard(db, {
      nowMs,
      indexedAtMs: nowMs,
      lastReconciledMs: nowMs,
      targets: targets(['orca'])
    })
    expect(snapshot.publication.zone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone)
    expect(
      snapshot.blocks.find((block) => block.provider === 'codex')?.windows['24h'].providerSummary
        .totalProcessedTokens
    ).toBe(10)
    expect(readPublication(db)).toEqual(snapshot)
  } finally {
    fixture.close()
    vi.unstubAllEnvs()
  }
})

it('session-last-future-and-historical-isolation', () => {
  const fixture = ledgerFixture()
  const { ledger, db } = fixture
  try {
    const nowMs = Date.parse('2026-12-18T10:43:00Z')
    const day = 86_400_000
    const events = [
      event('codex', 'old', nowMs - 8 * day, 'gpt-5', {}, 'common'),
      event('codex', 'new', nowMs, 'gpt-5', {}, 'common'),
      event('codex', 'other-model', nowMs - day, 'gpt-5.2', {}, 'common'),
      event('codex', 'future', nowMs + 100, 'gpt-5.2', {}, 'future')
    ]
    writeEvents(ledger, source('codex', 'source'), events)
    const options = {
      nowMs,
      indexedAtMs: nowMs,
      lastReconciledMs: nowMs,
      targets: targets(['orca'])
    }
    const snapshot = publishUsageDashboard(db, options)
    const block = snapshot.blocks.find((value) => value.provider === 'codex')!
    expect(block.windows['90d'].providerSummary.sessionCount).toBe(1)
    expect(block.windows['90d'].models.map((model) => model.sessionCount)).toEqual([1, 1])
    expect(block.windows['24h'].providerSummary.totalProcessedTokens).toBe(10)
    const sessions = db
      .prepare('SELECT * FROM session_last ORDER BY level, model_key, session_id')
      .all()
    const cut = nowMs - 7 * day
    const historical = projectReportBlocks(db, options.targets, cut)
    const projected = projectReportBlocksToQueryResponse(historical, {
      scope: 'orca',
      range: '90d',
      nowMs: cut,
      asOfMs: cut
    })
    expect(projected.totalSessionCount).toBe(1)
    expect(projected.models.map((model) => model.model)).toEqual(['gpt-5'])
    expect(projected.totals.totalProcessedTokens).toBe(10)
    expect(
      db.prepare('SELECT * FROM session_last ORDER BY level, model_key, session_id').all()
    ).toEqual(sessions)
    expect(liveCutMs(db)).toBe(nowMs)
    expect(readPublication(db)).toEqual(snapshot)
    expect(() => publishUsageDashboard(db, { ...options, nowMs: cut })).toThrow()
    const next = publishUsageDashboard(db, { ...options, nowMs: nowMs + 100 })
    expect(
      next.blocks.find((value) => value.provider === 'codex')?.windows['90d'].providerSummary
        .sessionCount
    ).toBe(2)
  } finally {
    fixture.close()
  }
})

it('single-event long-context pricing and last unpriced/raw-model deletion refold exact bins', () => {
  const fixture = ledgerFixture()
  const { ledger, db } = fixture
  try {
    const nowMs = Date.parse('2026-12-18T10:43:00Z')
    const one = event('codex', 'one', nowMs - 60_000, 'gpt-6.3-astra-high', {
      uncachedInputTokens: 150_000
    })
    const two = event('codex', 'two', nowMs - 120_000, 'gpt-6.3-astra-low', {
      uncachedInputTokens: 150_000
    })
    const unknown = event('codex', 'three', nowMs, 'unpriced-fixture')
    writeEvents(ledger, source('codex', 'one'), [one])
    const second = writeEvents(ledger, source('codex', 'two'), [two, unknown])
    const options = {
      nowMs,
      indexedAtMs: nowMs,
      lastReconciledMs: nowMs,
      targets: targets(['orca'])
    }
    const read = () =>
      publishUsageDashboard(db, options).blocks.find((block) => block.provider === 'codex')!
    expect(read().windows['24h'].providerSummary).toMatchObject({
      costUsd: 2.4,
      totalProcessedTokens: 300_010,
      hasUnpricedModels: true
    })
    ledger.removeSource(second, 1)
    const remaining = read()
    expect(remaining.windows['24h'].providerSummary).toMatchObject({
      costUsd: 1.2,
      totalProcessedTokens: 150_000,
      hasUnpricedModels: false
    })
    expect(remaining.windows['24h'].models[0].rawModels).toEqual(['gpt-6.3-astra-high'])
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM bin WHERE scope='orca' AND provider='codex'").get()?.n
    ).toBe(1)
    for (let i = 0; i < 3; i++) {
      const id = writeEvents(ledger, source('codex', 'two'), [two, unknown])
      ledger.removeSource(id, 1)
      expect(read().version).toBe(remaining.version)
    }
  } finally {
    fixture.close()
  }
})
