import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  projectReportBlocksToQueryResponse,
  usageDashboardSyncReplySchema
} from '../../../shared/usage-dashboard'
import type {
  UsageDashboardQueryResponse,
  UsageDashboardRange
} from '../../../shared/usage-dashboard/types'
import { aggregateUsageDashboard } from '../usage-dashboard-aggregator'
import { usageDashboardBuckets } from '../usage-dashboard-buckets'
import { reattributeByCatalog } from './catalog-reattribution'
import { publishUsageDashboard } from './block-publisher'
import { diagnostics, event, ledgerFixture, source, targets, writeEvents } from './ledger-fixture'

const ranges: UsageDashboardRange[] = ['24h', '7d', '30d', '90d']
const fixtures: ReturnType<typeof ledgerFixture>[] = []
afterEach(() => {
  for (const fixture of fixtures.splice(0)) {
    fixture.close()
  }
  vi.unstubAllEnvs()
})

// Integer nanodollar equality avoids comparing incidental IEEE-754 addition order.
function comparable(response: UsageDashboardQueryResponse) {
  const { generatedAtMs: _, ...rest } = response
  return JSON.parse(
    JSON.stringify(rest, (key, value: unknown) =>
      (key === 'costUsd' || key === 'cacheSavingsUsd' || key === 'totalCostUsd') &&
      typeof value === 'number'
        ? Math.round(value * 1_000_000_000)
        : value
    )
  )
}

describe('ledger conservation', () => {
  it.each(['UTC', 'Asia/Kolkata', 'America/New_York', 'Pacific/Chatham', 'Africa/Monrovia'])(
    'matches-legacy-aggregator-all-windows (%s)',
    (zone) => {
      vi.stubEnv('TZ', zone)
      const fixture = ledgerFixture()
      fixtures.push(fixture)
      const { db, ledger } = fixture
      const nowMs = Date.parse(
        zone === 'Africa/Monrovia' ? '1971-11-01T07:17:13.012Z' : '2026-11-01T07:17:13.012Z'
      )
      const day = 86_400_000
      const cwd = join(fixture.directory, 'private-log-directory')
      const events = [
        event(
          'antigravity',
          'a',
          nowMs,
          'gemini-4-neon',
          { uncachedInputTokens: 210_000, cacheReadTokens: 10_000 },
          'a',
          cwd
        ),
        event('antigravity', 'a2', nowMs - day, 'gemini-4-hydrogen'),
        event(
          'codex',
          'b',
          nowMs - 1,
          'gpt-6.3-astra-high',
          { uncachedInputTokens: 150_000, outputTokens: 20, reasoningTokens: 4 },
          'same'
        ),
        event(
          'codex',
          'b2',
          nowMs - day,
          'gpt-6.3-astra-low',
          { uncachedInputTokens: 150_000 },
          'same'
        ),
        event('codex', 'b3', nowMs - 8 * day, 'gpt-5.4-nano', { cacheReadTokens: 37 }, 'same'),
        event('claude', 'c', nowMs - 6 * day, 'claude-haiku-5-5', {
          cacheWriteTokens: 301,
          cacheWrite1hTokens: 131,
          cacheReadTokens: 19,
          outputTokens: 7
        }),
        event('claude', 'c2', nowMs - 29 * day, 'claude-sonnet-4-5', {
          uncachedInputTokens: 201_000,
          cacheReadTokens: 419,
          cacheWriteTokens: 27,
          cacheWrite1hTokens: 5
        }),
        event(
          'opencode',
          'd',
          nowMs - 40 * day,
          'openai/gpt-5.2',
          { cacheReadTokens: 13, outputTokens: 14, reasoningTokens: 13 },
          'cross'
        ),
        event('opencode', 'd2', nowMs - 1, 'unknown-model', {}, 'cross'),
        event('muse', 'e', nowMs, null),
        event('muse', 'e2', nowMs + 1, 'gpt-5'),
        ...ranges.flatMap((range, i) => {
          const start = usageDashboardBuckets(range, nowMs)[0].bucketStartMs
          return [
            event('muse', `edge-${i}`, start, 'gpt-5.4'),
            event('muse', `before-${i}`, start - 1, 'gpt-5.4')
          ]
        })
      ]
      for (const provider of new Set(events.map((value) => value.provider))) {
        writeEvents(
          ledger,
          source(provider, `managed-${provider}`),
          events.filter((value) => value.provider === provider)
        )
      }
      const external = [
        event('antigravity', 'ext-a', nowMs, 'gemini-4-neon', {}, 'external', cwd),
        event('claude', 'ext-c', nowMs - 30 * day, 'claude-haiku-3'),
        event('codex', 'ext-b', nowMs, 'gpt-6.3-astra')
      ]
      for (const value of external) {
        writeEvents(ledger, source(value.provider, `external-${value.provider}`, false, 1), [value])
      }
      const snapshot = publishUsageDashboard(db, {
        nowMs,
        indexedAtMs: nowMs,
        lastReconciledMs: nowMs,
        targets: targets()
      })
      expect(snapshot.blocks).toHaveLength(10)
      expect(
        usageDashboardSyncReplySchema.safeParse({
          ...snapshot.publication,
          schema: 2,
          state: 'reset',
          replace: snapshot.blocks,
          remove: []
        }).success
      ).toBe(true)
      const serialized = JSON.stringify(snapshot.blocks)
      for (const secret of [
        cwd,
        'private-log-directory',
        events[0].sessionId,
        'sessionId',
        'cwd',
        'physicalKey',
        'eventKey'
      ]) {
        expect(serialized).not.toContain(secret)
      }
      for (const scope of ['orca', 'all'] as const) {
        for (const range of ranges) {
          const included = scope === 'orca' ? events : [...events, ...external]
          const expected = aggregateUsageDashboard(included, { scope, range }, nowMs, diagnostics)
          const actual = projectReportBlocksToQueryResponse(snapshot.blocks, {
            range,
            scope,
            nowMs,
            asOfMs: nowMs
          })
          expect(comparable(actual)).toEqual(comparable(expected))
        }
      }
      // Both occurrences of 01:00 remain distinct at the US fall-back.
      if (zone === 'America/New_York') {
        expect(
          snapshot.blocks[0].hours24.filter((bucket) => bucket.bucketKey.endsWith('T01'))
        ).toHaveLength(2)
      }
      expect(snapshot.blocks.every((block) => !block.days7 && !block.days30)).toBe(true)
    }
  )

  it('catalog-reattribution-and-half-hour-boundary', () => {
    vi.stubEnv('TZ', 'Asia/Kolkata')
    const fixture = ledgerFixture()
    fixtures.push(fixture)
    const { db, ledger } = fixture
    const nowMs = Date.parse('2026-12-18T11:17:13.123Z')
    const cwd = join(fixture.directory, 'worktree')
    const events = [
      event('codex', 'current', nowMs, 'gpt-6.3-astra', {}, 'one', cwd),
      event('codex', 'whole', nowMs - 20 * 60_000, 'gpt-6.3-astra', {}, 'one', cwd),
      event('codex', 'future', nowMs + 1, 'gpt-6.3-astra', {}, 'one', cwd),
      event('antigravity', 'outside', nowMs, 'gemini-4-neon', {}, 'two', cwd)
    ]
    writeEvents(ledger, source('codex', 'external', false), events.slice(0, 3))
    writeEvents(ledger, source('antigravity', 'external-agy', false), events.slice(3))
    const options = { nowMs, indexedAtMs: nowMs, lastReconciledMs: nowMs, targets: targets() }
    expect(
      publishUsageDashboard(db, options).blocks.find(
        (block) => block.scope === 'orca' && block.provider === 'codex'
      )?.windows['24h'].providerSummary.sessionCount
    ).toBe(0)
    const resolver = vi.fn(() => ({
      path: cwd,
      repoId: 'fixture-repo',
      worktreeId: 'fixture',
      displayName: 'Fixture'
    }))
    expect(reattributeByCatalog(db, 'new-catalog', resolver)).toBe(4)
    expect(resolver).toHaveBeenCalledTimes(1)
    const snapshot = publishUsageDashboard(db, options)
    const actual = projectReportBlocksToQueryResponse(snapshot.blocks, {
      range: '24h',
      scope: 'orca',
      nowMs,
      asOfMs: nowMs
    })
    expect(comparable(actual)).toEqual(
      comparable(
        aggregateUsageDashboard(
          events.slice(0, 3),
          { range: '24h', scope: 'orca' },
          nowMs,
          diagnostics
        )
      )
    )
    expect(actual.totals.totalProcessedTokens).toBe(20)
    expect(db.prepare('SELECT COUNT(*) AS n FROM candidate').get()?.n).toBe(4)
  })
})
