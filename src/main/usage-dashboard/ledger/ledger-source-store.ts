import type SyncDatabase from '../../sqlite/sync-database'
import type { UsageDashboardProviderId } from '../../../shared/usage-dashboard/types'
import {
  isPathSafeUsageModelId,
  usageProviderSchema
} from '../../../shared/usage-dashboard/sync-block-schema'
import {
  normalizeFsPath,
  normalizeComparablePath,
  looksLikeWindowsPath
} from '../../usage/worktree-attribution/usage-path-comparison'
import type { UsageWorktreeResolver } from '../../usage/worktree-attribution/usage-worktree-resolver'
import { usageEventSchema, type UsageEvent } from '../usage-dashboard-event'
import { integer, meta, text } from './ledger-sql'
import { TOKEN_COLUMNS, tokenBindings } from './ledger-tokens'

export type LedgerSource = {
  provider: UsageDashboardProviderId
  physicalKey: string
  fileGen: number
  size: number
  mtimeNs: bigint
  ctimeNs: bigint
  walFingerprint?: string
  prefixDigest?: string
  byteOffset: number
  parserStateJson?: string
  managed: boolean
  sourceRank: number
  status: 'ready' | 'partial' | 'unavailable'
  corrupt: boolean
  updatedAtMs: number
}

export type LedgerRoot = {
  rootId: string
  provider: UsageDashboardProviderId
  discoveryGen: number
  lastCompleteGen: number
  status: 'complete' | 'partial' | 'building' | 'unavailable'
  gapCode?: string
}

export type LedgerSourcePath = { rootId: string; pathKey: string }
export type LedgerCandidate = {
  ordinal: number
  subIndex: number
  event: UsageEvent
}
export type LedgerEventKey = { provider: UsageDashboardProviderId; eventKey: string }

export function writeRoot(db: SyncDatabase, root: LedgerRoot): void {
  if (
    !Number.isSafeInteger(root.discoveryGen) ||
    !Number.isSafeInteger(root.lastCompleteGen) ||
    root.lastCompleteGen < 0 ||
    root.discoveryGen < root.lastCompleteGen
  ) {
    throw new Error('Invalid ledger root generation')
  }
  const result = db
    .prepare(`INSERT INTO root VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(root_id) DO UPDATE SET provider=excluded.provider, discovery_gen=excluded.discovery_gen,
    last_complete_gen=excluded.last_complete_gen, status=excluded.status, gap_code=excluded.gap_code
    WHERE excluded.provider = root.provider AND excluded.discovery_gen >= root.discovery_gen
    AND excluded.last_complete_gen >= root.last_complete_gen`)
    .run(
      root.rootId,
      root.provider,
      root.discoveryGen,
      root.lastCompleteGen,
      root.status,
      root.gapCode ?? null
    )
  if (!result.changes) {
    throw new Error('Stale ledger root generation')
  }
}

export function findSource(
  db: SyncDatabase,
  provider: UsageDashboardProviderId,
  physicalKey: string
) {
  const statement = db.prepare('SELECT * FROM source WHERE provider = ? AND physical_key = ?')
  statement.setReadBigInts(true)
  return statement.get(provider, physicalKey)
}

export function writeSource(db: SyncDatabase, source: LedgerSource): number {
  if (
    ![source.fileGen, source.size, source.byteOffset, source.sourceRank, source.updatedAtMs].every(
      (value) => Number.isSafeInteger(value) && value >= 0
    ) ||
    source.byteOffset > source.size
  ) {
    throw new Error('Invalid ledger source metadata')
  }
  const previous = findSource(db, source.provider, source.physicalKey)
  if (previous && integer(previous, 'file_gen') > source.fileGen) {
    throw new Error('Stale ledger source generation')
  }
  const row = db
    .prepare(`INSERT INTO source (
      provider, physical_key, file_gen, size, mtime_ns, ctime_ns, wal_fingerprint,
      prefix_digest, byte_offset, parser_state_json, managed, source_rank, status, corrupt_flag, updated_at_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(provider, physical_key) DO UPDATE SET
      file_gen=excluded.file_gen, size=excluded.size, mtime_ns=excluded.mtime_ns, ctime_ns=excluded.ctime_ns,
      wal_fingerprint=excluded.wal_fingerprint, prefix_digest=excluded.prefix_digest,
      byte_offset=excluded.byte_offset, parser_state_json=excluded.parser_state_json, managed=excluded.managed,
      source_rank=excluded.source_rank, status=excluded.status, corrupt_flag=excluded.corrupt_flag,
      updated_at_ms=excluded.updated_at_ms
    RETURNING file_id`)
    .get(
      source.provider,
      source.physicalKey,
      source.fileGen,
      source.size,
      source.mtimeNs,
      source.ctimeNs,
      source.walFingerprint ?? null,
      source.prefixDigest ?? null,
      source.byteOffset,
      source.parserStateJson ?? null,
      Number(source.managed),
      source.sourceRank,
      source.status,
      Number(source.corrupt),
      source.updatedAtMs
    )
  if (!row) {
    throw new Error('Missing source ID')
  }
  return integer(row, 'file_id')
}

/** Returns displaced sources that lost their last alias in the caller's transaction. */
export function replaceSourcePaths(
  db: SyncDatabase,
  fileId: number,
  paths: readonly LedgerSourcePath[]
): number[] {
  db.prepare('DELETE FROM source_path WHERE file_id = ?').run(fileId)
  const previous = db.prepare(
    'SELECT file_id FROM source_path WHERE root_id = ? AND path_key = ? AND file_id <> ?'
  )
  const insert = db.prepare(`INSERT INTO source_path(root_id, path_key, file_id) VALUES (?, ?, ?)
    ON CONFLICT(root_id, path_key) DO UPDATE SET file_id = excluded.file_id`)
  const displaced = new Set<number>()
  const visited = new Set<string>()
  for (const { rootId, pathKey } of paths) {
    const key = JSON.stringify([rootId, pathKey])
    if (visited.has(key)) {
      continue
    }
    visited.add(key)
    const old = previous.get(rootId, pathKey, fileId)
    if (old) {
      displaced.add(integer(old, 'file_id'))
    }
    insert.run(rootId, pathKey, fileId)
  }
  const remaining = db.prepare('SELECT file_id FROM source_path WHERE file_id = ? LIMIT 1')
  return [...displaced].filter((oldFileId) => !remaining.get(oldFileId))
}

export function setSourceDependency(
  db: SyncDatabase,
  parentFileId: number,
  childFileId: number,
  kind: 'agy-chunk' | 'muse-cwd'
): void {
  db.prepare('INSERT OR IGNORE INTO dependency VALUES (?, ?, ?)').run(
    parentFileId,
    childFileId,
    kind
  )
}

export function candidateKeysForFile(db: SyncDatabase, fileId: number): LedgerEventKey[] {
  return eventKeys(
    db.prepare('SELECT DISTINCT provider, event_key FROM candidate WHERE file_id = ?').all(fileId)
  )
}

export function truncateCandidatesFrom(
  db: SyncDatabase,
  fileId: number,
  fileGen: number,
  ordinal: number
): LedgerEventKey[] {
  const keys = eventKeys(
    db
      .prepare(
        'SELECT DISTINCT provider, event_key FROM candidate WHERE file_id = ? AND file_gen = ? AND ordinal >= ?'
      )
      .all(fileId, fileGen, ordinal)
  )
  db.prepare('DELETE FROM candidate WHERE file_id = ? AND file_gen = ? AND ordinal >= ?').run(
    fileId,
    fileGen,
    ordinal
  )
  return keys
}

export function eventKeys(rows: ReturnType<SyncDatabase.Statement['all']>): LedgerEventKey[] {
  return rows.map((row) => ({
    provider: usageProviderSchema.parse(row.provider),
    eventKey: text(row, 'event_key')
  }))
}

function cwdId(
  db: SyncDatabase,
  cwd: string | null,
  resolveOrca: UsageWorktreeResolver
): number | null {
  if (!cwd) {
    return null
  }
  const normalized = normalizeFsPath(cwd)
  const comparable =
    process.platform === 'win32' || looksLikeWindowsPath(normalized)
      ? normalizeComparablePath(normalized)
      : normalized
  const existing = db.prepare('SELECT cwd_id FROM cwd WHERE normalized_cwd = ?').get(comparable)
  if (existing) {
    return integer(existing, 'cwd_id')
  }
  const result = db
    .prepare('INSERT INTO cwd(normalized_cwd, resolved_orca, catalog_version) VALUES (?, ?, ?)')
    .run(comparable, Number(Boolean(resolveOrca(normalized))), meta(db, 'catalog_fingerprint'))
  return Number(result.lastInsertRowid)
}

export function writeCandidates(
  db: SyncDatabase,
  fileId: number,
  source: LedgerSource,
  candidates: readonly LedgerCandidate[],
  resolveOrca: UsageWorktreeResolver
): void {
  const insert = db.prepare(`INSERT INTO candidate (
    file_id, file_gen, ordinal, sub_index, provider, event_key, session_id, event_ms, cwd_id, raw_model,
    ${TOKEN_COLUMNS.join(', ')}, managed_source, inheritance_json
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  for (const { ordinal, subIndex, event } of candidates) {
    const checked = usageEventSchema.parse(event)
    if (
      !Number.isSafeInteger(ordinal) ||
      ordinal < 0 ||
      !Number.isSafeInteger(subIndex) ||
      subIndex < 0 ||
      checked.cacheWrite1hTokens > checked.cacheWriteTokens ||
      checked.reasoningTokens > checked.outputTokens ||
      checked.uncachedInputTokens +
        checked.cacheReadTokens +
        checked.cacheWriteTokens +
        checked.outputTokens ===
        0
    ) {
      throw new Error('Invalid ledger candidate')
    }
    insert.run(
      fileId,
      source.fileGen,
      ordinal,
      subIndex,
      source.provider,
      checked.key,
      checked.sessionId,
      checked.timestampMs,
      cwdId(db, checked.cwd, resolveOrca),
      checked.rawModel !== null && isPathSafeUsageModelId(checked.rawModel)
        ? checked.rawModel
        : null,
      ...tokenBindings(checked),
      Number(source.managed),
      checked.inheritModel ? '{"inheritModel":true}' : null
    )
  }
}
