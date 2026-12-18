import { unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import {
  agyFixture,
  dashboardFixture,
  writeDashboardFixture
} from './worker/dashboard-index-test-fixture'

it('dedupes mirror files and treats input_tokens as exclusive', async () => {
  const fixture = await dashboardFixture()
  try {
    const logs = join(
      fixture.userData,
      'agy-sessions',
      'slot',
      'brain',
      'session',
      '.system_generated',
      'logs'
    )
    const nowMs = Date.parse('2026-12-15T12:00:00Z')
    const transcript = agyFixture(new Date(nowMs).toISOString())
    await Promise.all(
      [
        ['transcript.jsonl'],
        ['transcript_full.jsonl'],
        ['chunks', 'transcript', '0.jsonl'],
        ['chunks', 'transcript_full', '0.jsonl']
      ].map((parts) => writeDashboardFixture(join(logs, ...parts), transcript))
    )
    const request = { range: '24h', scope: 'orca', provider: 'antigravity', nowMs }
    const scan = await fixture.service.query(request)
    expect(scan.totals).toMatchObject({
      uncachedInputTokens: 100,
      cacheReadTokens: 500,
      outputTokens: 50,
      totalProcessedTokens: 650
    })
    expect(scan.models).toMatchObject([
      { model: 'gemini-4-neon', rawModels: ['gemini-4-neon-high'] }
    ])
    expect(scan.totalSessionCount).toBe(1)

    const [context, checkpoint] = transcript.split('\n')
    await writeDashboardFixture(join(logs, 'chunks', 'transcript', '0.jsonl'), context)
    await writeDashboardFixture(join(logs, 'chunks', 'transcript', '1.jsonl'), checkpoint)
    await unlink(join(logs, 'transcript.jsonl'))
    const fallback = await fixture.service.query(request)
    expect(fallback.models).toEqual(scan.models)
    expect(fallback.totals).toEqual(scan.totals)
  } finally {
    await fixture.cleanup()
  }
})
