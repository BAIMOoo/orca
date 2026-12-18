import * as fs from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { UsageDashboardProviderId } from '../../../shared/usage-dashboard/types'
import { writeOpenCodeUsageDatabase } from '../../opencode-usage/opencode-usage-sqlite-fixture'
import Database from '../../sqlite/sync-database'
import { ledgerFixture } from '../project/ledger-fixture'
import { agyFixture, codexFixture, writeDashboardFixture } from '../usage-dashboard-test-fixture'
import { reconcileProvider } from './reconcile-sources'

vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof fs>()
  return { ...actual, readdir: vi.fn(actual.readdir), open: vi.fn(actual.open) }
})

it('does not mark a newly discovered root complete before the first file is read', async () => {
  const fixture = ledgerFixture()
  try {
    const snapshot = {
      userDataPath: fixture.directory,
      home: join(fixture.directory, 'home'),
      environment: {},
      claudeProfileDirs: [],
      openCodeAccountDataDirs: []
    }
    const log = join(fixture.directory, 'codex-runtime-home', 'home', 'sessions', 'log.jsonl')
    await writeDashboardFixture(
      log,
      codexFixture('root', fixture.directory, '2026-12-15T12:00:00Z')
    )
    const run = () =>
      reconcileProvider(
        fixture.ledger,
        snapshot,
        'codex',
        true,
        () => null,
        false,
        new AbortController().signal
      )
    const root = () =>
      fixture.db
        .prepare(
          "SELECT status, discovery_gen, last_complete_gen FROM root WHERE provider = 'codex'"
        )
        .get()
    vi.mocked(fs.open).mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'EACCES' }))
    expect((await run()).partial).toBe(true)
    expect.soft(root()).toEqual({ status: 'partial', discovery_gen: 1, last_complete_gen: 0 })
    expect((await run()).partial).toBe(false)
    expect.soft(root()).toEqual({ status: 'complete', discovery_gen: 2, last_complete_gen: 2 })
  } finally {
    vi.mocked(fs.open).mockReset()
    fixture.close()
  }
})

it('handles-partial-dir-atomic-replace-agy-flip-and-opencode-delete', async () => {
  const fixture = ledgerFixture()
  const { directory, ledger, db } = fixture
  const home = join(directory, 'home')
  const cwd = join(home, 'workspace')
  const opencode = join(directory, 'opencode')
  const at = '2026-12-15T11:00:00Z'
  const atMs = Date.parse(at)
  const snapshot = {
    userDataPath: directory,
    home,
    environment: {},
    claudeProfileDirs: [],
    openCodeAccountDataDirs: [opencode]
  }
  const resolver = (path: string) =>
    path === cwd ? { path, repoId: 'repo', worktreeId: 'worktree', displayName: 'Worktree' } : null
  const run = (provider: UsageDashboardProviderId) =>
    reconcileProvider(
      ledger,
      snapshot,
      provider,
      true,
      resolver,
      false,
      new AbortController().signal
    )
  const total = (provider: UsageDashboardProviderId) =>
    db
      .prepare(
        "SELECT COALESCE(SUM(uncached_input_tokens + cache_read_tokens + output_tokens), 0) AS total FROM fact WHERE scope = 'orca' AND provider = ?"
      )
      .get(provider)?.total
  let writer: Database | undefined
  try {
    const log = join(directory, 'codex-runtime-home', 'home', 'sessions', 'session.jsonl')
    await writeDashboardFixture(log, codexFixture('codex', cwd, at))
    await run('codex')
    expect(total('codex')).toBe(1200)
    vi.mocked(fs.readdir).mockRejectedValueOnce(
      Object.assign(new Error('denied'), { code: 'EACCES' })
    )
    try {
      const partial = await run('codex')
      expect(partial.partial).toBe(true)
      expect(total('codex')).toBe(1200)
      expect(db.prepare("SELECT status FROM root WHERE provider = 'codex'").get()?.status).toBe(
        'partial'
      )
    } finally {
      vi.mocked(fs.readdir).mockReset()
    }
    const replaced = `${log}.new`
    await fs.writeFile(replaced, codexFixture('codex', cwd, at, 2000))
    await fs.rename(replaced, log)
    expect((await run('codex')).partial).toBe(false)
    expect(total('codex')).toBe(2200)
    expect(db.prepare("SELECT COUNT(*) AS n FROM source WHERE provider='codex'").get()?.n).toBe(1)

    const logs = join(
      directory,
      'agy-sessions',
      'slot',
      'brain',
      'session',
      '.system_generated',
      'logs'
    )
    const primary = join(logs, 'transcript.jsonl')
    const transcript = agyFixture(at)
    const [context, checkpoint] = transcript.split('\n')
    await writeDashboardFixture(join(logs, 'chunks', 'transcript', '0.jsonl'), context)
    await writeDashboardFixture(join(logs, 'chunks', 'transcript', '1.jsonl'), checkpoint)
    await run('antigravity')
    expect(total('antigravity')).toBe(650)
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM dependency WHERE dep_kind='agy-chunk'").get()?.n
    ).toBe(1)
    await writeDashboardFixture(primary, agyFixture(at, 200))
    await run('antigravity')
    expect(total('antigravity')).toBe(750)
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM source WHERE provider='antigravity'").get()?.n
    ).toBe(1)
    await fs.unlink(primary)
    await run('antigravity')
    expect(total('antigravity')).toBe(650)

    const muse = join(home, '.local', 'share', 'muse', 'sessions', '2026', '12', '15', 'parent')
    const parent = join(muse, 'session.jsonl')
    const metadata = (workspace: string) =>
      JSON.stringify({
        payload_type: 'runtime.session.metadata',
        payload: { record: { workspace_root: workspace } }
      })
    await writeDashboardFixture(parent, metadata(cwd))
    await writeDashboardFixture(
      join(muse, 'subagent', 'child', 'session.jsonl'),
      JSON.stringify({
        recorded_at: atMs * 1000,
        payload_type: 'runtime.session',
        payload: {
          event: {
            kind: 'model_completed',
            model: 'muse-ember-1.1',
            usage: { input_tokens: 100, output_tokens: 20 }
          }
        }
      })
    )
    await run('muse')
    expect(total('muse')).toBe(120)
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM dependency WHERE dep_kind='muse-cwd'").get()?.n
    ).toBe(1)
    await fs.writeFile(parent, metadata(join(home, 'outside')))
    await run('muse')
    expect(total('muse')).toBe(0)

    const dbPath = join(opencode, 'opencode.db')
    writeOpenCodeUsageDatabase(dbPath, {
      generation: 'v1',
      legacySessions: [{ id: 'session', directory: cwd }]
    })
    writer = new Database(dbPath)
    writer.exec('PRAGMA journal_mode = WAL')
    writer
      .prepare('INSERT INTO message VALUES (?, ?, ?, ?, ?)')
      .run(
        'one',
        'session',
        atMs,
        atMs,
        JSON.stringify({ role: 'assistant', tokens: { input: 99, output: 1 } })
      )
    await run('opencode')
    expect(total('opencode')).toBe(100)
    expect((await run('opencode')).parsedBytes).toBe(0)
    writer.prepare('DELETE FROM message WHERE id = ?').run('one')
    await run('opencode')
    expect(total('opencode')).toBe(0)
  } finally {
    writer?.close()
    fixture.close()
  }
})
