import { appendFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { expect, it } from 'vitest'
import { ledgerFixture } from '../project/ledger-fixture'
import { codexFixture, writeDashboardFixture } from '../usage-dashboard-test-fixture'
import { reconcileProvider } from './reconcile-sources'
import { readCheckpoint } from './incremental-jsonl'

it('resumes-verified-prefix-replays-tail-and-detects-midfile-edit', async () => {
  const fixture = ledgerFixture()
  const { directory, db, ledger } = fixture
  const root = join(directory, 'codex-runtime-home', 'home')
  const path = join(root, 'sessions', 'log.jsonl')
  const archive = join(root, 'archived_sessions', 'archive.jsonl.zst')
  const nowMs = Date.parse('2026-12-15T12:00:00Z')
  const at = (offset: number) => new Date(nowMs - offset).toISOString()
  const first = codexFixture('plain', directory, at(1000))
  const second = codexFixture('plain', directory, at(500), 2000).split('\n').at(-1)!
  const third = codexFixture('plain', directory, at(250), 3000).split('\n').at(-1)!
  const snapshot = {
    userDataPath: directory,
    home: join(directory, 'home'),
    environment: {},
    claudeProfileDirs: [],
    openCodeAccountDataDirs: []
  }
  const run = () =>
    reconcileProvider(
      ledger,
      snapshot,
      'codex',
      false,
      () => null,
      false,
      new AbortController().signal
    )
  const source = () =>
    db
      .prepare(
        'SELECT file_gen, byte_offset, parser_state_json FROM source WHERE prefix_digest IS NOT NULL'
      )
      .get()!
  const total = () =>
    db
      .prepare(
        "SELECT SUM(uncached_input_tokens + cache_read_tokens + output_tokens) AS total FROM fact WHERE scope = 'orca'"
      )
      .get()?.total
  try {
    await Promise.all([
      writeDashboardFixture(path, first),
      writeDashboardFixture(
        archive,
        zstdCompressSync(Buffer.from(codexFixture('archive', directory, at(2000))))
      )
    ])
    expect((await run()).diagnostics.zstFilesScanned).toBe(1)
    const prior = source()
    expect(prior.byte_offset).toBe(Buffer.byteLength(first.slice(0, first.lastIndexOf('\n') + 1)))
    expect(readCheckpoint(prior.parser_state_json)?.tentativeStartOrdinal).toBe(2)
    expect(total()).toBe(2400)
    await appendFile(path, `\n${second}\n`)
    const appended = await run()
    expect(appended.diagnostics.zstFilesScanned).toBe(0)
    expect(appended.parsedBytes).toBe(
      Buffer.byteLength(`${first}\n${second}\n`) - Number(prior.byte_offset)
    )
    expect(source().file_gen).toBe(prior.file_gen)
    expect(total()).toBe(4600)
    await appendFile(path, third.slice(0, -5))
    expect((await run()).diagnostics.corruptFilesSkipped).toBe(1)
    expect(total()).toBe(4600)
    await appendFile(path, `${third.slice(-5)}\n`)
    expect((await run()).diagnostics.corruptFilesSkipped).toBe(0)
    expect(total()).toBe(7800)
    const withEdit = `${first.replace('"input_tokens":1000', '"input_tokens":9000')}\n${second}\n${third}\n`
    await writeFile(path, `${withEdit}\n`)
    const replaced = await run()
    expect(replaced.parsedBytes).toBe(Buffer.byteLength(`${withEdit}\n`))
    expect(replaced.diagnostics.zstFilesScanned).toBe(0)
    expect(Number(source().file_gen)).toBe(Number(prior.file_gen) + 1)
    expect(total()).toBe(15800)
  } finally {
    fixture.close()
  }
})
