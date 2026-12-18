import { link, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import {
  agyFixture,
  codexFixture,
  dashboardFixture,
  writeDashboardFixture
} from './worker/dashboard-index-test-fixture'

it('isolates orca scope from external cli sessions', async () => {
  const fixture = await dashboardFixture()
  try {
    const nowMs = Date.parse('2026-12-15T12:00:00Z')
    const at = (seconds: number) => new Date(nowMs - seconds * 1000).toISOString()
    const agyManaged = join(fixture.userData, 'agy-sessions', 'slot', 'brain')
    const agyExternal = join(fixture.home, '.gemini', 'antigravity-cli', 'brain')
    const agyPath = (root: string, session: string) =>
      join(root, session, '.system_generated', 'logs', 'transcript.jsonl')
    const codex = join(fixture.home, '.codex', 'sessions')
    const botLog = join(codex, 'bot.jsonl')
    const bot = join(fixture.home, '.orca', 'bots', 'example')
    const folder = join(fixture.home, 'orca-folder')
    fixture.host.readCatalog = async () => ({
      repoIds: [],
      worktreesByRepo: [['folder', [{ path: folder, worktreeId: 'folder', displayName: 'Folder' }]]]
    })
    await Promise.all([
      writeDashboardFixture(agyPath(agyManaged, 'managed'), agyFixture(at(60))),
      writeDashboardFixture(agyPath(agyExternal, 'external'), agyFixture(at(40))),
      writeDashboardFixture(agyPath(agyExternal, 'managed'), agyFixture(at(60))),
      writeDashboardFixture(botLog, codexFixture('bot', bot, at(30))),
      writeDashboardFixture(
        join(codex, 'external.jsonl'),
        codexFixture('external', join(fixture.home, 'standalone'), at(10))
      ),
      writeDashboardFixture(join(codex, 'folder.jsonl'), codexFixture('folder', folder, at(5))),
      writeDashboardFixture(
        join(codex, 'outside-bots.jsonl'),
        codexFixture('outside', join(fixture.home, '.orca', 'bots-other'), at(2))
      )
    ])
    const hardLink = join(codex, 'alias', 'bot.jsonl')
    await mkdir(dirname(hardLink), { recursive: true })
    await link(botLog, hardLink)
    const onlyOrca = await fixture.service.query({ range: '24h', scope: 'orca', nowMs })
    const all = await fixture.service.query({ range: '24h', scope: 'all', nowMs })
    expect(onlyOrca.totalSessionCount).toBe(3)
    expect(onlyOrca.providers).toMatchObject([
      { provider: 'antigravity', sessionCount: 1, totalProcessedTokens: 650 },
      { provider: 'codex', sessionCount: 2, totalProcessedTokens: 2400 }
    ])
    expect(all.totalSessionCount).toBe(6)
    expect(all.providers).toMatchObject([
      { provider: 'antigravity', sessionCount: 2, totalProcessedTokens: 1300 },
      { provider: 'codex', sessionCount: 4, totalProcessedTokens: 4800 }
    ])
    const codexOnly = await fixture.service.query({
      range: '7d',
      scope: 'all',
      nowMs,
      provider: 'codex'
    })
    expect(codexOnly.totals.totalProcessedTokens).toBe(4800)
  } finally {
    await fixture.cleanup()
  }
})

it('rejects invalid range, scope and provider before a scan', async () => {
  const fixture = await dashboardFixture()
  try {
    for (const [field, value] of [
      ['range', '12h'],
      ['scope', 'external'],
      ['provider', 'other']
    ]) {
      await expect(
        fixture.service.query({ range: '24h', scope: 'orca', [field]: value })
      ).rejects.toThrow(field)
    }
  } finally {
    await fixture.cleanup()
  }
})
