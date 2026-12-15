import { join } from 'node:path'
import { expect, it } from 'vitest'
import { writeOpenCodeUsageDatabase } from '../opencode-usage/opencode-usage-sqlite-fixture'
import Database from '../sqlite/sync-database'
import { parseOpenCodeUsageEvents } from './opencode-usage-events'
import { aggregateUsageDashboard } from './usage-dashboard-aggregator'
import { UsageDashboardService } from './usage-dashboard-service'
import { dashboardFixture, writeDashboardFixture } from './usage-dashboard-test-fixture'

const nowMs = Date.parse('2026-12-15T12:00:00Z')
const eventMs = nowMs - 3_600_000

function museEvent(inputTokens: number, outputTokens: number) {
  return {
    recorded_at: eventMs * 1000,
    payload_type: 'runtime.session',
    payload: {
      event: {
        kind: 'model_completed',
        model: 'muse-ember-1.1',
        usage: { input_tokens: inputTokens, output_tokens: outputTokens }
      }
    }
  }
}

async function writeMuseParentAndChild(home: string, cwd: string) {
  const session = join(home, '.local', 'share', 'muse', 'sessions', '2026', '12', '15', 'parent')
  const metadata = {
    payload_type: 'runtime.session.metadata',
    payload: { record: { workspace_root: cwd } }
  }
  await Promise.all([
    writeDashboardFixture(
      join(session, 'session.jsonl'),
      [metadata, museEvent(1000, 100)].map((record) => JSON.stringify(record)).join('\n')
    ),
    writeDashboardFixture(
      join(session, 'subagent', 'child', 'session.jsonl'),
      JSON.stringify(museEvent(5000, 500))
    )
  ])
}

it('opencode-v2-claude-1m-muse-subagent', async () => {
  const fixture = await dashboardFixture()
  try {
    const worktree = join(fixture.home, 'worktree')
    fixture.host.readCatalog = async () => ({
      repoIds: ['repo'],
      worktreesByRepo: [['repo', [{ path: worktree, worktreeId: 'wt', displayName: 'Worktree' }]]]
    })
    const database = join(fixture.userData, 'opencode.db')
    writeOpenCodeUsageDatabase(database, {
      generation: 'v2-only',
      v2Sessions: [
        {
          id: 'opencode-v2',
          directory: worktree,
          model: null,
          timeUpdated: eventMs,
          tokensInput: 10_000,
          tokensOutput: 2_000,
          tokensReasoning: 500,
          tokensCacheRead: 50_000,
          tokensCacheWrite: 1000
        }
      ],
      assistantMessages: [{ sessionId: 'opencode-v2', model: 'claude-sonnet-4-5' }]
    })
    expect.soft(parseOpenCodeUsageEvents(database)).toMatchObject({
      corrupt: false,
      events: [
        {
          timestampMs: eventMs,
          rawModel: 'anthropic/claude-sonnet-4-5',
          uncachedInputTokens: 10_000,
          cacheReadTokens: 50_000,
          cacheWriteTokens: 1000,
          outputTokens: 2500,
          reasoningTokens: 500
        }
      ]
    })

    const claudeModels = [
      'claude-sonnet-4-0[1m]',
      'claude-sonnet-4-5@20250929',
      'us.anthropic.claude-sonnet-4-5-20250929-v1:0'
    ]
    const records = claudeModels.map((model, index) => ({
      type: 'assistant',
      sessionId: 'claude',
      cwd: worktree,
      timestamp: new Date(eventMs + index).toISOString(),
      message: {
        id: `msg-${index}`,
        model,
        usage: { input_tokens: 100_000, cache_read_input_tokens: 500_000, output_tokens: 10_000 }
      }
    }))
    await Promise.all([
      writeDashboardFixture(
        join(fixture.home, '.claude', 'projects', 'claude.jsonl'),
        records.map((record) => JSON.stringify(record)).join('\n')
      ),
      writeMuseParentAndChild(fixture.home, worktree)
    ])

    const query = { range: '24h', scope: 'orca', nowMs }
    const claude = await fixture.service.query({ ...query, provider: 'claude' })
    for (const model of claudeModels) {
      expect.soft(claude.models).toContainEqual(
        expect.objectContaining({
          rawModels: [model],
          costUsd: 1.125,
          cacheSavingsUsd: 2.7,
          unpriced: false
        })
      )
    }
    const museQuery = { ...query, provider: 'muse' }
    expect.soft((await fixture.service.query(museQuery)).totals.totalProcessedTokens).toBe(6600)
    const restarted = new UsageDashboardService(fixture.host, fixture.home, {})
    expect.soft((await restarted.query(museQuery)).totals.totalProcessedTokens).toBe(6600)
  } finally {
    await fixture.cleanup()
  }
})

it('opencode-migrated-dedupe-and-external-muse', async () => {
  const fixture = await dashboardFixture()
  try {
    const database = join(fixture.userData, 'opencode.db')
    const directory = join(fixture.home, 'external')
    writeOpenCodeUsageDatabase(database, {
      generation: 'migrated',
      legacySessions: [
        { id: 'migrated', directory },
        { id: 'legacy-only', directory },
        { id: 'aggregate', directory, tokensInput: 11, tokensOutput: 1 }
      ],
      v2Sessions: [
        { id: 'migrated', directory, tokensInput: 2000 },
        { id: 'aggregate', directory, tokensInput: 7, tokensOutput: 9 }
      ],
      assistantMessages: [19, 23].map((input) => ({
        sessionId: 'migrated',
        rawData: JSON.stringify({ tokens: { input } })
      }))
    })
    const db = new Database(database)
    try {
      const insert = db.prepare('INSERT INTO message VALUES (?, ?, ?, ?, ?)')
      const assistant = (input: number) => JSON.stringify({ role: 'assistant', tokens: { input } })
      insert.run('frozen-copy', 'migrated', eventMs, eventMs, assistant(300))
      insert.run('legacy-message', 'legacy-only', eventMs, eventMs, assistant(7))
    } finally {
      db.close()
    }
    const parsed = parseOpenCodeUsageEvents(database)
    expect
      .soft(
        parsed.events
          .map((event) => [event.uncachedInputTokens, event.outputTokens])
          .sort((a, b) => a[0] - b[0])
      )
      .toEqual([
        [7, 0],
        [11, 9],
        [19, 0],
        [23, 0]
      ])

    await writeMuseParentAndChild(fixture.home, directory)
    const query = { range: '24h', provider: 'muse', nowMs }
    expect(
      (await fixture.service.query({ ...query, scope: 'orca' })).totals.totalProcessedTokens
    ).toBe(0)
    expect(
      (await fixture.service.query({ ...query, scope: 'all' })).totals.totalProcessedTokens
    ).toBe(6600)
  } finally {
    await fixture.cleanup()
  }
})

it('opencode-migrated-resumed-and-session-context-pricing', async () => {
  const fixture = await dashboardFixture()
  try {
    const database = join(fixture.userData, 'opencode.db')
    const directory = fixture.home
    writeOpenCodeUsageDatabase(database, {
      generation: 'migrated',
      legacySessions: [{ id: 'resumed', directory }],
      v2Sessions: [
        {
          id: 'resumed',
          directory,
          model: null,
          timeUpdated: eventMs,
          tokensInput: 50_000,
          tokensOutput: 10_000
        },
        {
          id: 'multi-turn',
          directory,
          timeUpdated: eventMs,
          tokensInput: 50_000,
          tokensCacheRead: 300_000,
          tokensOutput: 20_000
        }
      ],
      assistantMessages: [{ sessionId: 'resumed', model: 'claude-sonnet-4-5' }]
    })
    const db = new Database(database)
    try {
      const oldMs = eventMs - 10 * 86_400_000
      db.prepare('INSERT INTO message VALUES (?, ?, ?, ?, ?)').run(
        'frozen',
        'resumed',
        oldMs,
        oldMs,
        JSON.stringify({ role: 'assistant', tokens: { input: 1000, output: 200 } })
      )
    } finally {
      db.close()
    }

    const { events } = parseOpenCodeUsageEvents(database)
    expect
      .soft(events.filter((event) => event.cacheReadTokens === 0))
      .toMatchObject([{ timestampMs: eventMs, uncachedInputTokens: 50_000, outputTokens: 10_000 }])
    const multiTurn = events.filter((event) => event.cacheReadTokens > 0)
    expect.soft(multiTurn).toMatchObject([{ contextTokens: 0 }])
    const { totals } = aggregateUsageDashboard(
      multiTurn.map((event) => ({ ...event, provider: 'opencode' })),
      { range: '24h', scope: 'all' },
      nowMs,
      { zstFilesScanned: 0, zstFilesSkipped: 0, corruptFilesSkipped: 0, scanDurationMs: 0 }
    )
    expect.soft(totals.costUsd).toBeCloseTo(0.54, 6)
    expect.soft(totals.cacheSavingsUsd).toBeCloseTo(0.81, 6)
  } finally {
    await fixture.cleanup()
  }
})

it('opencode-v1-only-message-granularity', async () => {
  const fixture = await dashboardFixture()
  try {
    const database = join(fixture.userData, 'opencode.db')
    writeOpenCodeUsageDatabase(database, {
      generation: 'v1',
      legacySessions: [
        {
          id: 'legacy',
          directory: fixture.home,
          timeUpdated: eventMs + 60_000,
          tokensInput: 30_000,
          tokensCacheRead: 300_000
        }
      ]
    })
    const db = new Database(database)
    try {
      const insert = db.prepare('INSERT INTO message VALUES (?, ?, ?, ?, ?)')
      insert.run(
        'first',
        'legacy',
        eventMs,
        eventMs,
        JSON.stringify({ role: 'assistant', tokens: { input: 10_000, cache: { read: 80_000 } } })
      )
      insert.run(
        'second',
        'legacy',
        eventMs + 1000,
        eventMs + 1000,
        JSON.stringify({ role: 'assistant', tokens: { input: 20_000, cache: { read: 220_000 } } })
      )
    } finally {
      db.close()
    }

    const { events } = parseOpenCodeUsageEvents(database)
    expect(events.sort((a, b) => a.timestampMs - b.timestampMs)).toMatchObject([
      { timestampMs: eventMs, contextTokens: 90_000 },
      { timestampMs: eventMs + 1000, contextTokens: 240_000 }
    ])
  } finally {
    await fixture.cleanup()
  }
})
