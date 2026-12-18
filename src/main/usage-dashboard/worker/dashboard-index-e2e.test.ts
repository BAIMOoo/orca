import { join } from 'node:path'
import { appendFile } from 'node:fs/promises'
import { zstdCompressSync } from 'node:zlib'
import { expect, it, vi } from 'vitest'
import type {
  UsageDashboardQueryResponse,
  UsageDashboardRange
} from '../../../shared/usage-dashboard/types'
import { writeOpenCodeUsageDatabase } from '../../opencode-usage/opencode-usage-sqlite-fixture'
import Database from '../../sqlite/sync-database'
import { UsageScanWorkerClient } from '../../usage/scan-worker/usage-scan-worker-client'
import * as legacySpawn from '../../usage/scan-worker/usage-scan-worker-spawn'
import { spawnWorkerThread } from '../../worker-threads/worker-thread-spawn'
import { UsageDashboardService } from '../usage-dashboard-service'
import {
  agyFixture,
  codexFixture,
  dashboardFixture,
  writeDashboardFixture
} from './dashboard-index-test-fixture'

const nowMs = Date.parse('2026-12-15T12:00:00Z')
const at = (days: number) => new Date(nowMs - days * 86_400_000).toISOString()

function numericReport(response: UsageDashboardQueryResponse) {
  const { generatedAtMs: _, diagnostics: __, ...report } = response
  return JSON.parse(
    JSON.stringify(report, (key, value: unknown) =>
      (key === 'costUsd' || key === 'cacheSavingsUsd' || key === 'totalCostUsd') &&
      typeof value === 'number'
        ? Math.round(value * 1_000_000_000)
        : value
    )
  )
}

it('matches-legacy-service-on-real-five-provider-fixture', async () => {
  const fixture = await dashboardFixture()
  const { host, home, userData } = fixture
  const cwd = join(home, 'folder')
  const outside = join(home, 'outside')
  const claudeProfile = join(userData, 'claude-profiles', 'profile', 'projects')
  const opencode = join(userData, 'opencode')
  let catalogReads = 0
  host.readCatalog = async () => {
    catalogReads++
    return {
      repoIds: ['folder'],
      worktreesByRepo: [['folder', [{ path: cwd, worktreeId: 'folder', displayName: 'Folder' }]]]
    }
  }
  host.claudeProfileDirs = async () => [claudeProfile]
  host.openCodeAccountDataDirs = async () => [opencode]
  const oldClient = new UsageScanWorkerClient({
    workerFactory: () => spawnWorkerThread(fixture.workerPath, { name: 'orca-usage-scan' })
  })
  const legacyRead = vi
    .spyOn(legacySpawn, 'readDashboardOpenCodeViaWorker')
    .mockImplementation((path) => oldClient.readDashboardOpenCode(path))
  let legacy: UsageDashboardService | undefined
  let writer: Database | undefined
  try {
    const logs = join(
      userData,
      'agy-sessions',
      'slot',
      'brain',
      'same',
      '.system_generated',
      'logs'
    )
    const mirror = agyFixture(at(0.1))
    const chunk = agyFixture(at(2)).split('\n')
    const chunkLogs = join(
      userData,
      'agy-sessions',
      'slot',
      'brain',
      'chunked',
      '.system_generated',
      'logs',
      'chunks',
      'transcript'
    )
    const external = join(home, '.gemini', 'antigravity-cli', 'brain')
    const claude = (input: number, timestamp: string, id: string) =>
      JSON.stringify({
        type: 'assistant',
        sessionId: 'claude',
        requestId: id,
        cwd,
        timestamp,
        message: {
          id,
          model: 'claude-sonnet-4-5',
          usage: { input_tokens: input, cache_read_input_tokens: 30, output_tokens: 20 }
        }
      })
    const muse = (input: number, days: number) =>
      JSON.stringify({
        recorded_at: Date.parse(at(days)) * 1000,
        payload_type: 'runtime.session',
        payload: {
          event: {
            kind: 'model_completed',
            model: 'muse-ember-1.1',
            usage: { input_tokens: input, output_tokens: 12 }
          }
        }
      })
    const museRoot = join(home, '.local', 'share', 'muse', 'sessions', '2026', '12', '15', 'parent')
    const codex = join(home, '.codex')
    const codexPlain = join(codex, 'sessions', 'orca.jsonl')
    const claudePlain = join(claudeProfile, 'a.jsonl')
    const filler = `${JSON.stringify({ type: 'noise', text: 'x'.repeat(256) })}\n`
    const historicalPrefix = filler.repeat(5000)
    const codexLog = historicalPrefix + codexFixture('codex-orca', cwd, at(0.1))
    const claudeLog = historicalPrefix + claude(100, at(0.1), 'same')
    await Promise.all([
      ...[
        'transcript.jsonl',
        'transcript_full.jsonl',
        join('chunks', 'transcript', '0.jsonl'),
        join('chunks', 'transcript_full', '0.jsonl')
      ].map((name) => writeDashboardFixture(join(logs, name), mirror)),
      writeDashboardFixture(join(chunkLogs, '0.jsonl'), chunk[0]),
      writeDashboardFixture(join(chunkLogs, '1.jsonl'), chunk[1]),
      writeDashboardFixture(
        join(external, 'same', '.system_generated', 'logs', 'transcript.jsonl'),
        mirror
      ),
      writeDashboardFixture(
        join(external, 'external', '.system_generated', 'logs', 'transcript.jsonl'),
        agyFixture(at(40))
      ),
      writeDashboardFixture(codexPlain, codexLog),
      writeDashboardFixture(
        join(codex, 'sessions', 'external.jsonl'),
        codexFixture('codex-outside', outside, at(12))
      ),
      writeDashboardFixture(
        join(codex, 'archived_sessions', 'archive.jsonl.zst'),
        zstdCompressSync(Buffer.from(codexFixture('codex-archive', cwd, at(40))))
      ),
      writeDashboardFixture(claudePlain, claudeLog),
      writeDashboardFixture(
        join(home, '.claude', 'projects', 'copy.jsonl'),
        [claude(200, at(0.1), 'same'), claude(300, at(8), 'other')].join('\n')
      ),
      writeDashboardFixture(
        join(museRoot, 'session.jsonl'),
        [
          JSON.stringify({
            payload_type: 'runtime.session.metadata',
            payload: { record: { workspace_root: cwd } }
          }),
          muse(400, 0.1)
        ].join('\n')
      ),
      writeDashboardFixture(join(museRoot, 'subagent', 'child', 'session.jsonl'), muse(600, 8))
    ])
    const dbPath = join(opencode, 'opencode.db')
    writeOpenCodeUsageDatabase(dbPath, {
      generation: 'v1',
      legacySessions: [{ id: 'opencode', directory: cwd, timeUpdated: Date.parse(at(1)) }]
    })
    writer = new Database(dbPath)
    writer.exec('PRAGMA journal_mode = WAL')
    for (const [id, days] of [
      ['one', 0.1],
      ['two', 29]
    ] as const) {
      writer.prepare('INSERT INTO message VALUES (?, ?, ?, ?, ?)').run(
        id,
        'opencode',
        Date.parse(at(days)),
        Date.parse(at(days)),
        JSON.stringify({
          role: 'assistant',
          tokens: { input: 800, output: 20, cache: { read: 40 } }
        })
      )
    }
    // Exercise the real v1 fallback with its original OpenCode scan worker.
    const unavailable = join(userData, 'unavailable.cjs')
    await writeDashboardFixture(
      unavailable,
      "const { parentPort } = require('node:worker_threads'); parentPort.postMessage({ type: 'unavailable', reason: 'sqlite-unavailable' }); parentPort.close()"
    )
    legacy = new UsageDashboardService(host, home, {}, unavailable)
    const ranges: UsageDashboardRange[] = ['24h', '7d', '30d', '90d']
    for (const scope of ['orca', 'all'] as const) {
      for (const range of ranges) {
        const request = { range, scope, nowMs }
        const expected = await legacy.query(request)
        const actual = await fixture.service.query(request)
        expect(numericReport(actual)).toEqual(numericReport(expected))
      }
    }
    expect(fixture.service.getLatestPublication()?.blocks).toHaveLength(10)
    expect(
      (await fixture.service.query({ range: '90d', scope: 'all', nowMs })).providers
    ).toHaveLength(5)
    const codexAppend = `\n${codexFixture('codex-orca', cwd, at(0.05), 2000).split('\n').at(-1)!}\n`
    await appendFile(codexPlain, codexAppend)
    const codexDelta = await fixture.service.reconcile(['codex'])
    expect(codexDelta.parsedBytes).toBe(
      Buffer.byteLength(codexLog.slice(codexLog.lastIndexOf('\n') + 1) + codexAppend)
    )
    expect(codexDelta.blocks.every((block) => block.diagnostics.zstFilesScanned === 0)).toBe(true)
    const claudeAppend = `\n${claude(500, at(0.05), 'new')}\n`
    await appendFile(claudePlain, claudeAppend)
    const claudeDelta = await fixture.service.reconcile(['claude'])
    expect(claudeDelta.parsedBytes).toBe(
      Buffer.byteLength(claudeLog.slice(claudeLog.lastIndexOf('\n') + 1) + claudeAppend)
    )
    const after = { range: '90d', scope: 'all', nowMs } as const
    expect(numericReport(await fixture.service.query(after))).toEqual(
      numericReport(await legacy.query(after))
    )
    const { epoch, revision, manifest } = fixture.service.getLatestPublication()!.publication
    const beforeRead = catalogReads
    const read = await fixture.service.sync({
      scopes: ['orca', 'all'],
      providers: 'all',
      action: 'read',
      known: {
        epoch,
        revision,
        blocks: manifest.map(({ scope, provider, version }) => ({ scope, provider, version }))
      }
    })
    expect(read).toMatchObject({ state: 'unchanged', revision, replace: [], remove: [] })
    // Drain any scheduled reconciliation behind the read.
    await fixture.service.reconcile(['codex'])
    expect(catalogReads - beforeRead).toBe(1)
  } finally {
    legacyRead.mockRestore()
    await legacy?.dispose()
    await oldClient.dispose()
    writer?.close()
    await fixture.cleanup()
  }
})
