import type { LedgerPublicationSnapshot } from '../ledger/ledger-publication-store'
import { usageDashboardBuckets } from '../usage-dashboard-buckets'

export function publicationNeedsProjection(
  snapshot: LedgerPublicationSnapshot,
  nowMs: number,
  nextFutureMs?: number
): boolean {
  const { asOfMs, zone } = snapshot.publication
  const cut = Math.max(nowMs, asOfMs)
  const block = snapshot.blocks[0]
  return (
    zone !== Intl.DateTimeFormat().resolvedOptions().timeZone ||
    (nextFutureMs !== undefined && nextFutureMs <= cut) ||
    (block !== undefined &&
      (block.hours24.at(-1)?.bucketStartMs !==
        usageDashboardBuckets('24h', cut).at(-1)?.bucketStartMs ||
        block.days90.at(-1)?.bucketStartMs !==
          usageDashboardBuckets('90d', cut).at(-1)?.bucketStartMs))
  )
}
