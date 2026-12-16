import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { expect, it } from 'vitest'
import { parseDashboardCodexFile } from './codex-zst-scanner'
import { UsageDashboardService } from './usage-dashboard-service'
import {
  codexFixture,
  dashboardFixture,
  writeDashboardFixture
} from './usage-dashboard-test-fixture'

it('parses zst archives and skips corrupt files', async () => {
  const fixture = await dashboardFixture()
  try {
    const root = join(fixture.userData, 'codex-runtime-home', 'home')
    const plain = join(root, 'sessions', 'session.jsonl')
    const compressed = join(root, 'archived_sessions', 'session.jsonl.zst')
    const nowMs = Date.parse('2026-12-15T12:00:00Z')
    const log = codexFixture('session', fixture.home, new Date(nowMs).toISOString())
    const archive = zstdCompressSync(Buffer.from(log))
    await Promise.all([
      writeDashboardFixture(plain, log),
      writeDashboardFixture(compressed, archive),
      writeDashboardFixture(
        join(root, 'archived_sessions', 'corrupt.jsonl.zst'),
        archive.subarray(0, -1)
      )
    ])
    const [raw, zst] = await Promise.all([
      parseDashboardCodexFile(plain, fixture.host.signal),
      parseDashboardCodexFile(compressed, fixture.host.signal)
    ])
    expect(raw).toEqual(zst)
    expect(raw.events).toMatchObject([
      {
        uncachedInputTokens: 200,
        cacheReadTokens: 800,
        outputTokens: 200,
        reasoningTokens: 60
      }
    ])
    const request = { range: '24h', scope: 'orca', provider: 'codex', nowMs }
    const result = await fixture.service.query(request)
    expect(result.totals).toMatchObject({ totalProcessedTokens: 1200, costUsd: 0.00992 })
    expect(result.diagnostics).toMatchObject({
      corruptFilesSkipped: 1,
      zstFilesSkipped: 1,
      zstFilesScanned: 1
    })

    const cache = await readFile(
      join(fixture.userData, 'orca-usage-dashboard-cache-v1.json'),
      'utf8'
    )
    expect(cache).not.toContain('last_token_usage')
    const restarted = new UsageDashboardService(fixture.host, fixture.home, {})
    const cached = await restarted.query(request)
    expect(cached.totals).toEqual(result.totals)
    expect(cached.diagnostics.zstFilesScanned).toBe(0)
    const refreshed = await restarted.query({ ...request, forceRefresh: true })
    expect(refreshed.diagnostics.zstFilesScanned).toBe(1)
  } finally {
    await fixture.cleanup()
  }
})
