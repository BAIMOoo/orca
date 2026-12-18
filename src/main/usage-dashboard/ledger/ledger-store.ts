import type SyncDatabase from '../../sqlite/sync-database'
import type { UsageWorktreeResolver } from '../../usage/worktree-attribution/usage-worktree-resolver'
import { reclaimEventKeys } from '../project/claim-engine'
import { openUsageDashboardLedger } from './ledger-db'
import { markProjectionDirty, completeDirty, enqueueDirty } from './ledger-dirty-store'
import { integer, transaction } from './ledger-sql'
import {
  candidateKeysForFile,
  findSource,
  writeSource,
  writeCandidates,
  replaceSourcePaths,
  truncateCandidatesFrom,
  writeRoot,
  type LedgerCandidate,
  type LedgerEventKey,
  type LedgerRoot,
  type LedgerSource,
  type LedgerSourcePath
} from './ledger-source-store'

export type LedgerDirtyReceipt = { kind: string; targetKey: string; throughSeq: number }
export type LedgerSourceBatch = {
  source: LedgerSource
  candidates: readonly LedgerCandidate[]
  paths?: readonly LedgerSourcePath[]
  resolveOrca: UsageWorktreeResolver
  receipt?: LedgerDirtyReceipt
}

/** Single-writer entry point for parsed, validated file batches. */
export class UsageDashboardLedger {
  constructor(readonly db: SyncDatabase) {}

  static open(baseDir: string): UsageDashboardLedger {
    return new UsageDashboardLedger(openUsageDashboardLedger(baseDir))
  }

  close(): void {
    this.db.close()
  }

  updateRoot(root: LedgerRoot): void {
    transaction(this.db, () => {
      writeRoot(this.db, root)
      markProjectionDirty(this.db)
    })
  }

  replaceSource(batch: LedgerSourceBatch): number {
    return this.writeBatch(batch)
  }

  appendSource(
    batch: LedgerSourceBatch & { expectedByteOffset: number; truncateFromOrdinal?: number }
  ): number {
    const { truncateFromOrdinal } = batch
    if (
      truncateFromOrdinal !== undefined &&
      (!Number.isSafeInteger(truncateFromOrdinal) || truncateFromOrdinal < 0)
    ) {
      throw new Error('Invalid ledger tail truncation ordinal')
    }
    return this.writeBatch(batch, batch.expectedByteOffset, truncateFromOrdinal)
  }

  private writeBatch(
    { source, candidates, paths, resolveOrca, receipt }: LedgerSourceBatch,
    expectedByteOffset?: number,
    truncateFromOrdinal?: number
  ): number {
    const db = this.db
    return transaction(db, () => {
      const previous = findSource(db, source.provider, source.physicalKey)
      const append = expectedByteOffset !== undefined
      if (
        append &&
        (!previous ||
          integer(previous, 'file_gen') !== source.fileGen ||
          integer(previous, 'byte_offset') !== expectedByteOffset ||
          expectedByteOffset > source.byteOffset)
      ) {
        throw new Error('Append requires the current ledger source generation and cursor')
      }
      const fileId = writeSource(db, source)
      const rankChanged =
        previous &&
        (integer(previous, 'source_rank') !== source.sourceRank ||
          integer(previous, 'managed') !== Number(source.managed))
      const oldKeys = !append || rankChanged ? candidateKeysForFile(db, fileId) : []
      if (!append) {
        db.prepare('DELETE FROM candidate WHERE file_id = ?').run(fileId)
      } else if (rankChanged) {
        db.prepare('UPDATE candidate SET managed_source = ? WHERE file_id = ?').run(
          Number(source.managed),
          fileId
        )
      }
      const truncatedKeys =
        truncateFromOrdinal === undefined
          ? []
          : truncateCandidatesFrom(db, fileId, source.fileGen, truncateFromOrdinal)
      const displacedKeys = paths ? this.replacePaths(fileId, paths) : []
      writeCandidates(db, fileId, source, candidates, resolveOrca)
      reclaimEventKeys(db, [
        ...oldKeys,
        ...truncatedKeys,
        ...displacedKeys,
        ...candidates.map(({ event }) => ({ provider: source.provider, eventKey: event.key }))
      ])
      this.dirtyDependents(fileId)
      markProjectionDirty(db)
      if (receipt && receipt.kind !== 'publication') {
        completeDirty(db, receipt.kind, receipt.targetKey, receipt.throughSeq)
      }
      return fileId
    })
  }

  updateSourceAliases(
    fileId: number,
    fileGen: number,
    paths: readonly LedgerSourcePath[],
    sourceRank: number,
    managed: boolean
  ): void {
    const db = this.db
    transaction(db, () => {
      const result = db
        .prepare(
          'UPDATE source SET source_rank = ?, managed = ? WHERE file_id = ? AND file_gen = ?'
        )
        .run(sourceRank, Number(managed), fileId, fileGen)
      if (!result.changes) {
        throw new Error('Stale ledger source generation')
      }
      const displacedKeys = this.replacePaths(fileId, paths)
      db.prepare('UPDATE candidate SET managed_source = ? WHERE file_id = ?').run(
        Number(managed),
        fileId
      )
      reclaimEventKeys(db, [...candidateKeysForFile(db, fileId), ...displacedKeys])
      this.dirtyDependents(fileId)
      markProjectionDirty(db)
    })
  }

  removeSource(fileId: number, fileGen: number): void {
    const db = this.db
    transaction(db, () => {
      const keys = candidateKeysForFile(db, fileId)
      this.dirtyDependents(fileId)
      const result = db
        .prepare('DELETE FROM source WHERE file_id = ? AND file_gen = ?')
        .run(fileId, fileGen)
      if (!result.changes) {
        throw new Error('Stale ledger source generation')
      }
      reclaimEventKeys(db, keys)
      markProjectionDirty(db)
    })
  }

  private replacePaths(fileId: number, paths: readonly LedgerSourcePath[]): LedgerEventKey[] {
    const orphaned = replaceSourcePaths(this.db, fileId, paths)
    return orphaned.flatMap((oldFileId) => {
      const keys = candidateKeysForFile(this.db, oldFileId)
      this.dirtyDependents(oldFileId)
      this.db.prepare('DELETE FROM source WHERE file_id = ?').run(oldFileId)
      return keys
    })
  }

  private dirtyDependents(fileId: number): void {
    const rows = this.db
      .prepare('SELECT child_file_id FROM dependency WHERE parent_file_id = ?')
      .all(fileId)
    for (const row of rows) {
      enqueueDirty(this.db, 'dependency', String(integer(row, 'child_file_id')), {
        parentFileId: fileId
      })
    }
  }
}
