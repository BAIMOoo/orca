import type SyncDatabase from '../../sqlite/sync-database'
import { usageCutSchema, uniqueBlockKeys } from '../../../shared/usage-dashboard/sync-block-schema'
import { usageDashboardPublicationSchema } from '../../../shared/usage-dashboard/sync-protocol'
import type { UsageDashboardReportBlock } from '../../../shared/usage-dashboard/sync-types'
import { advanceLiveCut, liveCutMs } from '../ledger/ledger-fact-store'
import {
  completeDirty,
  markProjectionDirty,
  publicationDirtyWatermark
} from '../ledger/ledger-dirty-store'
import {
  commitPublication,
  readPublication,
  type LedgerPublicationSnapshot
} from '../ledger/ledger-publication-store'
import { incrementMeta, meta, setMeta, transaction } from '../ledger/ledger-sql'
import { projectReportBlock, type ReportBlockTarget } from './report-block-projector'

export type PublicationOptions = {
  nowMs: number
  indexedAtMs: number
  lastReconciledMs: number
  targets: readonly ReportBlockTarget[]
}

function checkTargets(targets: readonly ReportBlockTarget[]): void {
  if (targets.length > 10 || !uniqueBlockKeys([...targets])) {
    throw new Error('Invalid report block targets')
  }
}

export function projectReportBlocks(
  db: SyncDatabase,
  targets: readonly ReportBlockTarget[],
  nowMs: number
): UsageDashboardReportBlock[] {
  checkTargets(targets)
  usageCutSchema.parse(nowMs)
  return transaction(
    db,
    () => targets.map((target) => projectReportBlock(db, target, nowMs)),
    'DEFERRED'
  )
}

export function publishUsageDashboard(
  db: SyncDatabase,
  options: PublicationOptions
): LedgerPublicationSnapshot {
  const { nowMs, targets, indexedAtMs, lastReconciledMs } = options
  usageCutSchema.parse(nowMs)
  usageCutSchema.parse(indexedAtMs)
  usageCutSchema.parse(lastReconciledMs)
  checkTargets(targets)
  transaction(db, () => {
    if (nowMs !== liveCutMs(db)) {
      advanceLiveCut(db, nowMs)
      markProjectionDirty(db)
    }
  })
  // Hold a read snapshot during projection; only the pointer switch requires a write lock.
  const staged = transaction(
    db,
    () => ({
      factRevision: meta(db, 'fact_revision'),
      revision: meta(db, 'revision'),
      epoch: meta(db, 'index_epoch'),
      dirtyWatermark: publicationDirtyWatermark(db),
      blocks: targets.map((target) => projectReportBlock(db, target, nowMs))
    }),
    'DEFERRED'
  )

  transaction(db, () => {
    if (
      staged.factRevision !== meta(db, 'fact_revision') ||
      staged.revision !== meta(db, 'revision') ||
      staged.epoch !== meta(db, 'index_epoch') ||
      liveCutMs(db) !== nowMs
    ) {
      throw new Error('Ledger changed during projection')
    }
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    setMeta(db, 'zone', zone)
    const publication = usageDashboardPublicationSchema.parse({
      epoch: staged.epoch,
      revision: incrementMeta(db, 'revision'),
      asOfMs: nowMs,
      indexedAtMs,
      lastReconciledMs,
      zone,
      calendarVersion: Number(meta(db, 'calendar_version')),
      pricingVersion: Number(meta(db, 'pricing_version')),
      attributionVersion: Number(meta(db, 'attribution_version')),
      manifest: staged.blocks.map((block, index) => ({
        scope: block.scope,
        provider: block.provider,
        version: block.version,
        coverage: block.coverage,
        status: targets[index].status ?? (block.coverage === 'complete' ? 'ready' : block.coverage),
        observedAtMs: targets[index].observedAtMs ?? indexedAtMs
      }))
    })
    commitPublication(db, publication, staged.blocks)
    completeDirty(db, 'publication', 'blocks', staged.dirtyWatermark)
  })
  const snapshot = readPublication(db)
  if (!snapshot) {
    throw new Error('Missing committed usage dashboard publication')
  }
  return snapshot
}
