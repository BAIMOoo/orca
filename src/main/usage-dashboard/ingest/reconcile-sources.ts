import { watchDirectories } from '../maintenance/watch-directories'
import type { UsageDashboardProviderId } from '../../../shared/usage-dashboard/types'
import { isDefinitiveAbsence } from '../../../shared/errors/definitive-filesystem-absence'
import type { UsageWorktreeResolver } from '../../usage/worktree-attribution/usage-worktree-resolver'
import type { UsageDashboardLedger } from '../ledger/ledger-store'
import {
  findSource,
  setSourceDependency,
  writeRoot,
  type LedgerRoot,
  type LedgerSourcePath
} from '../ledger/ledger-source-store'
import { integer, text, transaction } from '../ledger/ledger-sql'
import { usageKey } from '../usage-dashboard-event'
import {
  discoverSources,
  externalAgyRootId,
  type DiscoveredRoot,
  type RootsSnapshot
} from './source-discovery'
import {
  fingerprint,
  ingestSource,
  SourceReadError,
  type IngestDiagnostics,
  type IngestFile
} from './ingest-source'
import { readCheckpoint } from './incremental-jsonl'
import { ExcludedSources } from './admitted-sources'

type ProviderResult = {
  partial: boolean
  diagnostics: IngestDiagnostics
  orcaPartial: boolean
  orcaDiagnostics: IngestDiagnostics
  parsedBytes: number
  watchDirs: string[]
}

function oldPaths(ledger: UsageDashboardLedger, fileId: number): LedgerSourcePath[] {
  return ledger.db
    .prepare('SELECT root_id, path_key FROM source_path WHERE file_id = ?')
    .all(fileId)
    .map((row) => ({ rootId: text(row, 'root_id'), pathKey: text(row, 'path_key') }))
}

function markPartial(root: DiscoveredRoot) {
  root.status = 'partial'
  root.errorCode = 'source-unreadable'
}

function persistRoot(ledger: UsageDashboardLedger, root: DiscoveredRoot) {
  const prior = ledger.db.prepare('SELECT * FROM root WHERE root_id = ?').get(root.rootId)
  const nextGen = prior ? integer(prior, 'discovery_gen') + 1 : 1
  const status = root.status === 'unreadable' ? 'unavailable' : root.status
  const next: LedgerRoot = {
    rootId: root.rootId,
    provider: root.provider,
    discoveryGen: nextGen,
    lastCompleteGen:
      status === 'complete' ? nextGen : prior ? integer(prior, 'last_complete_gen') : 0,
    status,
    gapCode: root.errorCode
  }
  if (prior?.status === status && prior.gap_code === (root.errorCode ?? null)) {
    writeRoot(ledger.db, next)
  } else {
    ledger.updateRoot(next)
  }
}

function cleanup(
  ledger: UsageDashboardLedger,
  provider: UsageDashboardProviderId,
  roots: DiscoveredRoot[],
  seen: Map<string, Set<string>>
) {
  const complete = new Set(
    roots.filter((root) => root.status === 'complete').map((root) => root.rootId)
  )
  for (const row of ledger.db
    .prepare('SELECT file_id, file_gen, source_rank, managed FROM source WHERE provider = ?')
    .all(provider)) {
    const fileId = integer(row, 'file_id')
    const aliases = oldPaths(ledger, fileId)
    const remaining = aliases.filter(
      ({ rootId, pathKey }) => !complete.has(rootId) || seen.get(rootId)?.has(pathKey)
    )
    if (remaining.length === aliases.length && remaining.length) {
      continue
    }
    if (remaining.length) {
      ledger.updateSourceAliases(
        fileId,
        integer(row, 'file_gen'),
        remaining,
        integer(row, 'source_rank'),
        Boolean(integer(row, 'managed'))
      )
    } else {
      ledger.removeSource(fileId, integer(row, 'file_gen'))
    }
  }
}

export async function reconcileProvider(
  ledger: UsageDashboardLedger,
  snapshot: RootsSnapshot,
  provider: UsageDashboardProviderId,
  all: boolean,
  resolveOrca: UsageWorktreeResolver,
  force: boolean,
  signal: AbortSignal,
  excluded = new ExcludedSources()
): Promise<ProviderResult> {
  const started = performance.now()
  const roots = await discoverSources(snapshot, provider, all, signal)
  const discovered = new Set(roots.map((root) => root.rootId))
  for (const row of ledger.db
    .prepare('SELECT root_id FROM root WHERE provider = ?')
    .all(provider)) {
    const rootId = text(row, 'root_id')
    if (!discovered.has(rootId)) {
      roots.push({ rootId, provider, status: 'complete', files: [] })
    }
  }
  const rootById = new Map(roots.map((root) => [root.rootId, root]))
  const seen = new Map(roots.map((root) => [root.rootId, new Set<string>()]))
  const files = new Map<string, IngestFile>()
  const diagnostics: IngestDiagnostics = {
    zstFilesScanned: 0,
    zstFilesSkipped: 0,
    corruptFilesSkipped: 0,
    scanDurationMs: 0
  }
  const orcaDiagnostics = { ...diagnostics }
  let parsedBytes = 0
  for (const root of roots) {
    if (!ledger.db.prepare('SELECT 1 FROM root WHERE root_id = ?').get(root.rootId)) {
      writeRoot(ledger.db, {
        rootId: root.rootId,
        provider,
        status: 'building',
        discoveryGen: 0,
        lastCompleteGen: 0
      })
    }
    for (const source of root.files) {
      signal.throwIfAborted()
      const pathKey = usageKey(source.path)
      try {
        const version = await fingerprint(source)
        if (!version) {
          continue
        }
        seen.get(root.rootId)?.add(pathKey)
        const alias = { rootId: root.rootId, pathKey }
        const prior = files.get(version.physicalKey)
        if (prior) {
          if (
            !prior.paths.some(
              (path) => path.rootId === alias.rootId && path.pathKey === alias.pathKey
            )
          ) {
            prior.paths.push(alias)
          }
        } else {
          files.set(version.physicalKey, {
            ...source,
            fingerprint: version,
            paths: [alias],
            sourceRank: files.size
          })
        }
      } catch (error) {
        if (!isDefinitiveAbsence(error)) {
          markPartial(root)
          diagnostics.corruptFilesSkipped++
          diagnostics.zstFilesSkipped += Number(Boolean(source.compressed))
          if (provider !== 'antigravity' || source.managed) {
            orcaDiagnostics.corruptFilesSkipped++
            orcaDiagnostics.zstFilesSkipped += Number(Boolean(source.compressed))
          }
        }
      }
    }
  }
  const groups = new Map<string, { fileId: number; value: string | null }>()
  for (const file of files.values()) {
    signal.throwIfAborted()
    const dependency = file.group ? groups.get(file.group) : undefined
    const previous = findSource(ledger.db, provider, file.fingerprint.physicalKey)
    const uncertain = file.paths.some(({ rootId }) => rootById.get(rootId)?.status !== 'complete')
    const inherited =
      file.subagent || provider === 'antigravity'
        ? (dependency?.value ??
          (uncertain ? (readCheckpoint(previous?.parser_state_json)?.inherited ?? null) : null))
        : null
    if (previous) {
      const known = new Set(file.paths.map((path) => JSON.stringify(path)))
      for (const alias of oldPaths(ledger, integer(previous, 'file_id'))) {
        if (!seen.get(alias.rootId)?.has(alias.pathKey) && !known.has(JSON.stringify(alias))) {
          file.paths.push(alias)
          if (rootById.get(alias.rootId)?.status !== 'complete') {
            file.managed ||= Boolean(integer(previous, 'managed'))
          }
        }
      }
    }
    try {
      const dependencyDirty = Boolean(
        previous &&
        ledger.db
          .prepare("SELECT 1 FROM dirty WHERE kind = 'dependency' AND target_key = ? LIMIT 1")
          .get(String(integer(previous, 'file_id')))
      )
      const parsed =
        (!all && !force ? excluded.get(ledger, file, inherited) : null) ??
        (await ingestSource(ledger, file, inherited, resolveOrca, force || dependencyDirty, signal))
      const result = all ? parsed : excluded.prune(ledger, file, inherited, parsed)
      parsedBytes += result.parsedBytes
      diagnostics.zstFilesScanned += Number(result.decompressed)
      diagnostics.zstFilesSkipped += Number(result.archiveSkipped)
      diagnostics.corruptFilesSkipped += Number(result.corrupt)
      if (provider !== 'antigravity' || file.managed) {
        orcaDiagnostics.zstFilesScanned += Number(result.decompressed)
        orcaDiagnostics.zstFilesSkipped += Number(result.archiveSkipped)
        orcaDiagnostics.corruptFilesSkipped += Number(result.corrupt)
      }
      if (result.fileId && file.group) {
        transaction(ledger.db, () => {
          ledger.db.prepare('DELETE FROM dependency WHERE child_file_id = ?').run(result.fileId)
          if (dependency?.fileId && (file.subagent || provider === 'antigravity')) {
            setSourceDependency(
              ledger.db,
              dependency.fileId,
              result.fileId,
              file.subagent ? 'muse-cwd' : 'agy-chunk'
            )
          }
          ledger.db
            .prepare("DELETE FROM dirty WHERE kind = 'dependency' AND target_key = ?")
            .run(String(result.fileId))
        })
      }
      if (
        file.group &&
        !file.subagent &&
        (provider === 'antigravity' || result.finalDependency || !dependency)
      ) {
        groups.set(file.group, {
          fileId: result.fileId,
          value: result.finalDependency ?? inherited
        })
      }
    } catch (error) {
      signal.throwIfAborted()
      if (!(error instanceof SourceReadError)) {
        throw error
      }
      for (const alias of file.paths) {
        const root = rootById.get(alias.rootId)
        if (root) {
          markPartial(root)
        }
      }
      diagnostics.corruptFilesSkipped++
      if (file.compressed) {
        diagnostics.zstFilesSkipped++
      }
      if (provider !== 'antigravity' || file.managed) {
        orcaDiagnostics.corruptFilesSkipped++
        orcaDiagnostics.zstFilesSkipped += Number(Boolean(file.compressed))
      }
      if (file.group && previous && !file.subagent) {
        groups.set(file.group, {
          fileId: integer(previous, 'file_id'),
          value: readCheckpoint(previous.parser_state_json)?.finalDependency ?? inherited
        })
      }
    }
  }
  cleanup(ledger, provider, roots, seen)
  roots.forEach((root) => persistRoot(ledger, root))
  diagnostics.scanDurationMs = Math.round(performance.now() - started)
  orcaDiagnostics.scanDurationMs = diagnostics.scanDurationMs
  return {
    watchDirs: watchDirectories(roots, files.values()),
    diagnostics,
    orcaDiagnostics,
    parsedBytes,
    partial: roots.some((root) => root.status !== 'complete'),
    orcaPartial: roots.some(
      (root) => root.rootId !== externalAgyRootId && root.status !== 'complete'
    )
  }
}
