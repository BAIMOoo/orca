import type SyncDatabase from '../../sqlite/sync-database'
import type { SqliteRow } from '../../sqlite/sqlite-statement'
import type {
  UsageDashboardPublication,
  UsageDashboardReportBlock
} from '../../../shared/usage-dashboard/sync-types'
import {
  usageDashboardPublicationSchema,
  usageDashboardReportBlockSchema
} from '../../../shared/usage-dashboard/sync-protocol'
import { integer, text, transaction } from './ledger-sql'

export type LedgerPublicationSnapshot = {
  publication: UsageDashboardPublication
  blocks: UsageDashboardReportBlock[]
}

function decodePublication(row: SqliteRow): UsageDashboardPublication {
  return usageDashboardPublicationSchema.parse({
    epoch: text(row, 'epoch'),
    revision: integer(row, 'revision'),
    asOfMs: integer(row, 'as_of_ms'),
    indexedAtMs: integer(row, 'indexed_at_ms'),
    lastReconciledMs: integer(row, 'last_reconciled_ms'),
    zone: text(row, 'zone'),
    calendarVersion: integer(row, 'calendar_version'),
    pricingVersion: integer(row, 'pricing_version'),
    attributionVersion: integer(row, 'attribution_version'),
    manifest: JSON.parse(text(row, 'manifest_json'))
  })
}

export function readPublication(
  db: SyncDatabase,
  revision?: number
): LedgerPublicationSnapshot | null {
  return transaction(
    db,
    () => {
      const row =
        revision === undefined
          ? db.prepare('SELECT * FROM publication WHERE is_current = 1').get()
          : db.prepare('SELECT * FROM publication WHERE revision = ?').get(revision)
      if (!row) {
        return null
      }
      const publication = decodePublication(row)
      const select = db.prepare(
        'SELECT block_json FROM published_block WHERE scope = ? AND provider = ? AND block_version = ?'
      )
      const blocks = publication.manifest.map((entry) => {
        const block = select.get(entry.scope, entry.provider, entry.version)
        if (!block) {
          throw new Error('Published usage dashboard block is missing')
        }
        const decoded = usageDashboardReportBlockSchema.parse(JSON.parse(text(block, 'block_json')))
        if (
          decoded.scope !== entry.scope ||
          decoded.provider !== entry.provider ||
          decoded.version !== entry.version ||
          decoded.coverage !== entry.coverage
        ) {
          throw new Error('Published usage dashboard block does not match manifest')
        }
        return decoded
      })
      return { publication, blocks }
    },
    'DEFERRED'
  )
}

export function commitPublication(
  db: SyncDatabase,
  publication: UsageDashboardPublication,
  blocks: readonly UsageDashboardReportBlock[]
): void {
  if (!db.isTransaction) {
    throw new Error('Publication requires a write transaction')
  }
  usageDashboardPublicationSchema.parse(publication)
  if (
    blocks.length !== publication.manifest.length ||
    !publication.manifest.every((entry) =>
      blocks.some(
        (block) =>
          block.scope === entry.scope &&
          block.provider === entry.provider &&
          block.version === entry.version &&
          block.coverage === entry.coverage
      )
    )
  ) {
    throw new Error('Publication block set does not match manifest')
  }
  const insert = db.prepare('INSERT OR IGNORE INTO published_block VALUES (?, ?, ?, ?)')
  for (const block of blocks) {
    insert.run(
      block.scope,
      block.provider,
      block.version,
      JSON.stringify(usageDashboardReportBlockSchema.parse(block))
    )
  }
  db.prepare('UPDATE publication SET is_current = 0 WHERE is_current = 1').run()
  db.prepare('INSERT INTO publication VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)').run(
    publication.epoch,
    publication.revision,
    publication.asOfMs,
    publication.indexedAtMs,
    publication.lastReconciledMs,
    publication.zone,
    publication.calendarVersion,
    publication.pricingVersion,
    publication.attributionVersion,
    JSON.stringify(publication.manifest)
  )
  db.prepare('DELETE FROM publication WHERE epoch <> ? OR revision < ?').run(
    publication.epoch,
    publication.revision - 1
  )
  const retained = new Set<string>()
  for (const row of db.prepare('SELECT manifest_json FROM publication').all()) {
    const manifest = usageDashboardPublicationSchema.shape.manifest.parse(
      JSON.parse(text(row, 'manifest_json'))
    )
    for (const entry of manifest) {
      retained.add(JSON.stringify([entry.scope, entry.provider, entry.version]))
    }
  }
  const remove = db.prepare(
    'DELETE FROM published_block WHERE scope = ? AND provider = ? AND block_version = ?'
  )
  for (const row of db
    .prepare('SELECT scope, provider, block_version FROM published_block')
    .all()) {
    const scope = text(row, 'scope')
    const provider = text(row, 'provider')
    const version = text(row, 'block_version')
    if (!retained.has(JSON.stringify([scope, provider, version]))) {
      remove.run(scope, provider, version)
    }
  }
}
