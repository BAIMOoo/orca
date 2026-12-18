import { createHash } from 'node:crypto'
import type SyncDatabase from '../../sqlite/sync-database'
import {
  usageCutSchema,
  usageDashboardReportBlockSchema
} from '../../../shared/usage-dashboard/sync-block-schema'
import type {
  UsageDashboardBlockKey,
  UsageDashboardBlockStatus,
  UsageDashboardCoverage,
  UsageDashboardReportBlock
} from '../../../shared/usage-dashboard/sync-types'
import type { UsageDashboardQueryResponse } from '../../../shared/usage-dashboard/types'
import { projectWindow, sameBucketBoundaries } from './window-projector'

export type ReportBlockTarget = UsageDashboardBlockKey & {
  coverage: UsageDashboardCoverage
  diagnostics: UsageDashboardQueryResponse['diagnostics']
  degradedReasons?: string[]
  status?: UsageDashboardBlockStatus
  observedAtMs?: number
}

export function projectReportBlock(
  db: SyncDatabase,
  target: ReportBlockTarget,
  nowMs: number
): UsageDashboardReportBlock {
  const cut = usageCutSchema.parse(nowMs)
  const key = { scope: target.scope, provider: target.provider }
  const hours = projectWindow(db, key, '24h', cut)
  const days = projectWindow(db, key, '90d', cut)
  const week = projectWindow(db, key, '7d', cut, days.buckets.slice(-7))
  const month = projectWindow(db, key, '30d', cut, days.buckets.slice(-30))
  const content: Omit<UsageDashboardReportBlock, 'version'> = {
    ...key,
    windows: { '24h': hours.window, '7d': week.window, '30d': month.window, '90d': days.window },
    hours24: hours.buckets,
    days90: days.buckets,
    diagnostics: target.diagnostics,
    coverage: target.coverage
  }
  if (!sameBucketBoundaries(week.buckets, days.buckets.slice(-7))) {
    content.days7 = week.buckets
  }
  if (!sameBucketBoundaries(month.buckets, days.buckets.slice(-30))) {
    content.days30 = month.buckets
  }
  if (target.degradedReasons?.length) {
    content.degradedReasons = [...new Set(target.degradedReasons)].sort()
  }
  const block = usageDashboardReportBlockSchema.parse({ ...content, version: 'pending' })
  const version = createHash('sha256')
    .update(
      JSON.stringify({
        ...block,
        diagnostics: { ...block.diagnostics, scanDurationMs: 0, zstFilesScanned: 0 }
      })
    )
    .digest('hex')
    .slice(0, 32)
  return { ...block, version }
}
