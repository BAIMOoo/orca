import { lstat } from 'node:fs/promises'
import { assertWslUncPathRunning } from '../../wsl/filesystem/wsl-unc-access-gate'
import type { BigIntStats } from 'node:fs'
import { isDefinitiveAbsence } from '../../../shared/errors/definitive-filesystem-absence'
import type { UsageWorktreeResolver } from '../../usage/worktree-attribution/usage-worktree-resolver'
import type { UsageDashboardLedger } from '../ledger/ledger-store'
import { findSource, type LedgerSource, type LedgerSourcePath } from '../ledger/ledger-source-store'
import { integer, wideInteger } from '../ledger/ledger-sql'
import { parseDashboardCodexFile } from '../codex-zst-scanner'
import { parseOpenCodeUsageEvents } from '../opencode-usage-events'
import { supportsUsageZstd } from '../read-usage-jsonl'
import { parserContextKey, readCheckpoint, readIncrementalJsonl } from './incremental-jsonl'
import type { DiscoveredSourceFile } from './source-discovery'

export type SourceFingerprint = {
  physicalKey: string
  size: number
  mtimeNs: bigint
  ctimeNs: bigint
  walFingerprint?: string
}
export type IngestFile = DiscoveredSourceFile & {
  fingerprint: SourceFingerprint
  paths: LedgerSourcePath[]
  sourceRank: number
}
export type IngestDiagnostics = {
  zstFilesScanned: number
  zstFilesSkipped: number
  corruptFilesSkipped: number
  scanDurationMs: number
}
export type IngestResult = {
  fileId: number
  finalDependency: string | null
  parsedBytes: number
  archiveSkipped: boolean
  corrupt: boolean
  decompressed: boolean
}

export async function fingerprint(source: DiscoveredSourceFile): Promise<SourceFingerprint | null> {
  await assertWslUncPathRunning(source.path)
  const stat = await lstat(source.path, { bigint: true })
  if (!stat.isFile()) {
    return null
  }
  let wal: BigIntStats | null = null
  if (source.wal) {
    wal = await lstat(`${source.path}-wal`, { bigint: true }).catch((error: unknown) => {
      if (!isDefinitiveAbsence(error)) {
        throw error
      }
      return null
    })
  }
  return {
    physicalKey: stat.ino === 0n ? source.path : `${stat.dev}:${stat.ino}`,
    size: Number(stat.size),
    mtimeNs: stat.mtimeNs,
    ctimeNs: stat.ctimeNs,
    walFingerprint: wal && wal.size > 0n ? [wal.ino, wal.size, wal.mtimeNs].join(':') : undefined
  }
}

export function sameFingerprint(a: SourceFingerprint, b: SourceFingerprint | null) {
  return (
    b &&
    a.physicalKey === b.physicalKey &&
    a.size === b.size &&
    a.mtimeNs === b.mtimeNs &&
    a.ctimeNs === b.ctimeNs &&
    a.walFingerprint === b.walFingerprint
  )
}

export class SourceReadError extends Error {}

async function readStable<T>(file: IngestFile, parse: () => T | Promise<T>): Promise<T> {
  try {
    const result = await parse()
    if (!sameFingerprint(file.fingerprint, await fingerprint(file))) {
      throw new Error('Usage source changed while reading')
    }
    return result
  } catch {
    throw new SourceReadError('Usage source could not be read')
  }
}

function aliasKeys(paths: readonly LedgerSourcePath[]) {
  return [...new Set(paths.map(({ rootId, pathKey }) => JSON.stringify([rootId, pathKey])))]
    .sort()
    .join('\n')
}

export async function ingestSource(
  ledger: UsageDashboardLedger,
  file: IngestFile,
  inherited: string | null,
  resolveOrca: UsageWorktreeResolver,
  force: boolean,
  signal: AbortSignal
): Promise<IngestResult> {
  const { db } = ledger
  const version = file.fingerprint
  const previous = findSource(db, file.provider, version.physicalKey)
  const checkpoint = readCheckpoint(previous?.parser_state_json)
  const fileGen = previous ? integer(previous, 'file_gen') : 0
  const unchanged =
    previous &&
    sameFingerprint(version, {
      physicalKey: version.physicalKey,
      size: integer(previous, 'size'),
      mtimeNs: wideInteger(previous, 'mtime_ns'),
      ctimeNs: wideInteger(previous, 'ctime_ns'),
      walFingerprint:
        typeof previous.wal_fingerprint === 'string' ? previous.wal_fingerprint : undefined
    })
  const atomic = file.compressed || file.wal
  if (
    !force &&
    unchanged &&
    previous.status === 'ready' &&
    (atomic ||
      (checkpoint &&
        checkpoint.inherited === inherited &&
        checkpoint.contextKey === parserContextKey(file)))
  ) {
    const fileId = integer(previous, 'file_id')
    const aliases = db
      .prepare('SELECT root_id, path_key FROM source_path WHERE file_id = ?')
      .all(fileId)
    const oldAliases = aliases.map((row) => ({
      rootId: String(row.root_id),
      pathKey: String(row.path_key)
    }))
    if (
      integer(previous, 'source_rank') !== file.sourceRank ||
      Boolean(integer(previous, 'managed')) !== file.managed ||
      aliasKeys(oldAliases) !== aliasKeys(file.paths)
    ) {
      ledger.updateSourceAliases(fileId, fileGen, file.paths, file.sourceRank, file.managed)
    }
    return {
      fileId,
      finalDependency: checkpoint?.finalDependency ?? null,
      parsedBytes: 0,
      archiveSkipped: previous.parser_state_json === 'archive-skipped',
      corrupt: Boolean(integer(previous, 'corrupt_flag')),
      decompressed: false
    }
  }
  signal.throwIfAborted()
  const source: LedgerSource = {
    ...version,
    provider: file.provider,
    fileGen: fileGen + 1,
    byteOffset: version.size,
    managed: file.managed,
    sourceRank: file.sourceRank,
    status: 'ready',
    corrupt: false,
    updatedAtMs: Date.now()
  }
  if (atomic) {
    const parsed = await readStable(file, () =>
      file.compressed
        ? supportsUsageZstd
          ? parseDashboardCodexFile(file.path, signal)
          : { events: [], corrupt: false, archiveSkipped: true }
        : parseOpenCodeUsageEvents(file.path)
    )
    signal.throwIfAborted()
    source.corrupt = parsed.corrupt
    source.parserStateJson = parsed.archiveSkipped ? 'archive-skipped' : 'atomic'
    const fileId = ledger.replaceSource({
      source,
      paths: file.paths,
      resolveOrca,
      candidates: parsed.events.map((event, ordinal) => ({ ordinal, subIndex: 0, event }))
    })
    return {
      fileId,
      finalDependency: null,
      parsedBytes: version.size,
      archiveSkipped: Boolean(parsed.archiveSkipped),
      corrupt: parsed.corrupt,
      decompressed: Boolean(file.compressed && !parsed.archiveSkipped)
    }
  }
  const parsed = await readStable(file, () =>
    readIncrementalJsonl(
      file,
      version.size,
      inherited,
      previous && !force && !file.chunk
        ? {
            byteOffset: integer(previous, 'byte_offset'),
            prefixDigest:
              typeof previous.prefix_digest === 'string' ? previous.prefix_digest : null,
            checkpoint
          }
        : null,
      signal
    )
  )
  signal.throwIfAborted()
  source.fileGen = parsed.append ? fileGen : fileGen + 1
  source.byteOffset = parsed.byteOffset
  source.prefixDigest = parsed.prefixDigest
  source.parserStateJson = JSON.stringify(parsed.checkpoint)
  source.corrupt = parsed.corrupt
  const batch = { source, candidates: parsed.candidates, paths: file.paths, resolveOrca }
  const fileId = parsed.append
    ? ledger.appendSource({
        ...batch,
        expectedByteOffset: parsed.expectedByteOffset,
        truncateFromOrdinal: parsed.truncateFromOrdinal
      })
    : ledger.replaceSource(batch)
  return {
    fileId,
    finalDependency: parsed.checkpoint.finalDependency,
    parsedBytes: parsed.parsedBytes,
    archiveSkipped: false,
    corrupt: parsed.corrupt,
    decompressed: false
  }
}
