import type {
  MinimalSidebarRow,
  MinimalSidebarSettlementMaps,
  MinimalStatusCounts
} from './minimal-sidebar-types'
import { minimalSidebarRowSettlementKey } from './minimal-sidebar-row-classification'

/** True when a row was explicitly settled and no newer activity arrived after `settledAt`. */
export function isMinimalRowSettled(
  row: Pick<
    MinimalSidebarRow,
    'id' | 'settlementKey' | 'kind' | 'botKey' | 'origin' | 'target' | 'status' | 'lastActivityAt'
  >,
  settledRows?: Readonly<Record<string, number>>
): boolean {
  if (row.status === 'needs_you' || row.status === 'failed' || row.status === 'working') {
    return false
  }
  if (
    row.kind === 'bot_home' ||
    (row.kind === 'chat' &&
      row.origin === 'home' &&
      row.target.kind === 'chat' &&
      !row.target.chat.closed)
  ) {
    return false
  }
  const settledAt = settledRows?.[minimalSidebarRowSettlementKey(row)]
  return settledAt !== undefined && row.lastActivityAt <= settledAt
}

/** True when an idle row is held as ready_to_settle (viewed) because the user opened or restored it. */
export function isMinimalRowHeldUnsettled(
  row: Pick<
    MinimalSidebarRow,
    'id' | 'settlementKey' | 'kind' | 'botKey' | 'origin' | 'target' | 'status' | 'lastActivityAt'
  >,
  settlement?: MinimalSidebarSettlementMaps
): boolean {
  if (row.status !== 'idle') {
    return false
  }
  const key = minimalSidebarRowSettlementKey(row)
  const unsettledAt = settlement?.unsettledRows?.[key]
  if (unsettledAt === undefined) {
    return false
  }
  const settledAt = settlement?.settledRows?.[key]
  return settledAt === undefined || unsettledAt > settledAt
}

/** Projects a row's display status & settledState honoring explicit-only settlement. */
export function applyRowSettlementState(
  row: MinimalSidebarRow,
  settlement?: MinimalSidebarSettlementMaps
): MinimalSidebarRow {
  const key = minimalSidebarRowSettlementKey(row)
  const settledAt = settlement?.settledRows?.[key]
  const unsettledAt = settlement?.unsettledRows?.[key]

  if (row.kind === 'closed_session') {
    return { ...row, status: 'idle', unread: false, settledState: 'settled' }
  }
  if (row.status === 'needs_you' || row.status === 'failed' || row.status === 'working') {
    return row
  }
  if (isMinimalRowSettled(row, settlement?.settledRows)) {
    return {
      ...row,
      status: 'idle',
      unread: false,
      settledState: 'settled',
      ...(settledAt !== undefined ? { settledAt } : {})
    }
  }
  if (row.status === 'done_unread') {
    const isViewed = unsettledAt !== undefined && unsettledAt >= row.lastActivityAt
    return { ...row, settledState: isViewed ? 'viewed' : 'unread' }
  }
  if (isMinimalRowHeldUnsettled(row, settlement)) {
    return { ...row, status: 'done_unread', settledState: 'viewed', unread: false }
  }
  return row
}

export type ResurfacedSettlementEntry = {
  readonly key: string
  readonly timestamp: number
  readonly promoteToUnsettled: boolean
}

/** Collects settled rows that observed fresh active work or newer completion so stale settledRows entries are evicted. */
export function collectResurfacedSettlementKeys(
  rows: readonly MinimalSidebarRow[],
  settledRows: Readonly<Record<string, number>>,
  now?: number
): readonly ResurfacedSettlementEntry[] {
  const resurfaced: ResurfacedSettlementEntry[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    const key = minimalSidebarRowSettlementKey(row)
    const settledAt = settledRows[key]
    if (settledAt === undefined || seen.has(key)) {
      continue
    }
    const isActiveWork =
      row.status === 'needs_you' || row.status === 'failed' || row.status === 'working'
    const isNewDoneUnread = row.status === 'done_unread' && row.lastActivityAt > settledAt
    if (isActiveWork || isNewDoneUnread) {
      seen.add(key)
      const timestamp = Math.max(1, row.lastActivityAt, now ?? 0)
      resurfaced.push({ key, timestamp, promoteToUnsettled: isActiveWork })
    }
  }
  return resurfaced
}

export function summarizeStatusCounts(
  rows: readonly MinimalSidebarRow[],
  settlement?: MinimalSidebarSettlementMaps
): MinimalStatusCounts {
  let needsYou = 0
  let failed = 0
  let working = 0
  let doneUnread = 0
  for (const row of rows) {
    if (row.kind === 'closed_session') {
      continue
    }
    if (row.status === 'needs_you') {
      needsYou += 1
    } else if (row.status === 'failed') {
      failed += 1
    } else if (row.status === 'working') {
      working += 1
    } else if (row.status === 'done_unread') {
      if (!isMinimalRowSettled(row, settlement?.settledRows)) {
        doneUnread += 1
      }
    } else if (isMinimalRowHeldUnsettled(row, settlement)) {
      doneUnread += 1
    }
  }
  return { needsYou, failed, working, doneUnread, urgent: needsYou + failed + doneUnread }
}
