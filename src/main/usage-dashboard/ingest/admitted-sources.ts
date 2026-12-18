import type { UsageDashboardLedger } from '../ledger/ledger-store'
import { integer } from '../ledger/ledger-sql'
import {
  sameFingerprint,
  type IngestFile,
  type IngestResult,
  type SourceFingerprint
} from './ingest-source'

const EXCLUSIVE_SOURCE = `s.managed = 0
  AND EXISTS (SELECT 1 FROM candidate c WHERE c.file_id = s.file_id)
  AND NOT EXISTS (
    SELECT 1 FROM candidate c JOIN cwd w ON w.cwd_id = c.cwd_id
    WHERE c.file_id = s.file_id AND w.resolved_orca = 1 AND c.provider <> 'antigravity'
  )`

export function removeExternalSources(ledger: UsageDashboardLedger): void {
  for (const row of ledger.db
    .prepare(`SELECT s.file_id, s.file_gen FROM source s WHERE ${EXCLUSIVE_SOURCE}`)
    .all()) {
    ledger.removeSource(integer(row, 'file_id'), integer(row, 'file_gen'))
  }
}

type ExcludedSource = {
  fingerprint: SourceFingerprint
  inherited: string | null
  result: IngestResult
}

// Keep a bounded fingerprint-only cache for sources proved outside Orca's catalog.
export class ExcludedSources {
  private readonly entries = new Map<string, ExcludedSource>()

  clear() {
    this.entries.clear()
  }

  private key(file: IngestFile) {
    return `${file.provider}:${file.fingerprint.physicalKey}`
  }

  get(
    ledger: UsageDashboardLedger,
    file: IngestFile,
    inherited: string | null
  ): IngestResult | null {
    const saved = this.entries.get(this.key(file))
    if (
      !saved ||
      file.managed ||
      saved.inherited !== inherited ||
      !sameFingerprint(saved.fingerprint, file.fingerprint)
    ) {
      return null
    }
    const pathOwner = ledger.db.prepare(
      'SELECT 1 FROM source_path WHERE root_id = ? AND path_key = ?'
    )
    if (file.paths.some((path) => pathOwner.get(path.rootId, path.pathKey))) {
      return null
    }
    return { ...saved.result, fileId: 0, parsedBytes: 0, decompressed: false }
  }

  prune(
    ledger: UsageDashboardLedger,
    file: IngestFile,
    inherited: string | null,
    result: IngestResult
  ): IngestResult {
    if (!result.fileId) {
      return result
    }
    const row = ledger.db
      .prepare(`SELECT s.file_gen FROM source s WHERE s.file_id = ? AND ${EXCLUSIVE_SOURCE}`)
      .get(result.fileId)
    if (!row) {
      return result
    }
    ledger.removeSource(result.fileId, integer(row, 'file_gen'))
    if (this.entries.size >= 16_384) {
      const first = this.entries.keys().next().value
      if (first !== undefined) {
        this.entries.delete(first)
      }
    }
    this.entries.set(this.key(file), { fingerprint: file.fingerprint, inherited, result })
    return { ...result, fileId: 0 }
  }
}
