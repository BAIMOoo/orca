import type {
  MinimalSidebarRow,
  MinimalSidebarSettlementMaps,
  MinimalStatusCounts
} from './minimal-sidebar-types'
import {
  isMinimalSidebarHomeChat,
  minimalSidebarRowSettlementKey
} from './minimal-sidebar-row-classification'

export type MinimalSidebarSettleEligibility =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly reason: 'home_chat' | 'working' | 'needs_you' }

export function canDragSettleRow(
  row: Pick<MinimalSidebarRow, 'kind' | 'origin' | 'target' | 'isHomeChat' | 'status'>
): MinimalSidebarSettleEligibility {
  if (isMinimalSidebarHomeChat(row)) {
    return { allowed: false, reason: 'home_chat' }
  }
  if (row.status === 'needs_you' || row.status === 'working') {
    return { allowed: false, reason: row.status }
  }
  return { allowed: true }
}

export function minimalSidebarRowCompletion(
  row: MinimalSidebarRow
): 'done_unread' | 'ready_unread' | 'ready_viewed' | 'settled' | null {
  if (isMinimalSidebarHomeChat(row)) {
    return row.status === 'done_unread' && row.unread ? 'done_unread' : null
  }
  if (row.settledState === 'settled') {
    return 'settled'
  }
  if (row.settledState === 'viewed') {
    return 'ready_viewed'
  }
  return row.status === 'done_unread' ? (row.unread ? 'ready_unread' : 'ready_viewed') : null
}

export function countMinimalSidebarReadyToSettle(rows: readonly MinimalSidebarRow[]): number {
  return rows.filter((row) => {
    const completion = minimalSidebarRowCompletion(row)
    return completion === 'ready_unread' || completion === 'ready_viewed'
  }).length
}

function effectiveRowActivityAt(row: Pick<MinimalSidebarRow, 'lastActivityAt' | 'target'>): number {
  const verdictAt =
    row.target.kind === 'chat' &&
    (row.target.chat.turnVerdict === 'failure' || row.target.chat.turnVerdict === 'interruption') &&
    typeof row.target.chat.turnVerdictAt === 'number' &&
    Number.isFinite(row.target.chat.turnVerdictAt) &&
    row.target.chat.turnVerdictAt > 0
      ? row.target.chat.turnVerdictAt
      : 0
  return Math.max(row.lastActivityAt, verdictAt)
}

/** True when a row was explicitly settled and no newer activity arrived after `settledAt`.
 *  Only active live states (`needs_you`, `working`) block settling; terminated `failed` turns can be settled (B20). */
export function isMinimalRowSettled(
  row: Pick<
    MinimalSidebarRow,
    | 'id'
    | 'settlementKey'
    | 'kind'
    | 'botKey'
    | 'origin'
    | 'target'
    | 'isHomeChat'
    | 'status'
    | 'lastActivityAt'
  >,
  settledRows?: Readonly<Record<string, number>>
): boolean {
  if (!canDragSettleRow(row).allowed) {
    return false
  }
  const settledAt = settledRows?.[minimalSidebarRowSettlementKey(row)]
  return settledAt !== undefined && effectiveRowActivityAt(row) <= settledAt
}

/** True when an idle row is held as ready_to_settle (viewed) because the user opened or restored it.
 *  A newer manual Stop (`endedWithoutCompletion`) or newer non-completed activity clears old hold protection (B13). */
export function isMinimalRowHeldUnsettled(
  row: Pick<
    MinimalSidebarRow,
    | 'id'
    | 'settlementKey'
    | 'kind'
    | 'botKey'
    | 'origin'
    | 'isHomeChat'
    | 'target'
    | 'status'
    | 'lastActivityAt'
    | 'endedWithoutCompletion'
  >,
  settlement?: MinimalSidebarSettlementMaps
): boolean {
  if (row.status !== 'idle' || row.endedWithoutCompletion || isMinimalSidebarHomeChat(row)) {
    return false
  }
  const key = minimalSidebarRowSettlementKey(row)
  const unsettledAt = settlement?.unsettledRows?.[key]
  if (unsettledAt === undefined) {
    return false
  }
  if (row.lastActivityAt > unsettledAt) {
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
  if (isMinimalSidebarHomeChat(row)) {
    const { settledState: _settledState, settledAt: _settledAt, ...home } = row
    return {
      ...home,
      status: row.status === 'done_unread' && !row.unread ? 'idle' : row.status
    }
  }
  const key = minimalSidebarRowSettlementKey(row)
  const settledAt = settlement?.settledRows?.[key]
  const unsettledAt = settlement?.unsettledRows?.[key]

  if (row.kind === 'closed_session') {
    return { ...row, status: 'idle', unread: false, settledState: 'settled' }
  }
  if (row.status === 'needs_you' || row.status === 'working') {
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
  if (row.status === 'failed') {
    return row
  }
  if (row.status === 'done_unread') {
    const isViewed = !row.unread || (unsettledAt !== undefined && unsettledAt >= row.lastActivityAt)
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

/** Collects settled rows that observed fresh active work or newer completion/failure so stale settledRows entries are evicted. */
export function collectResurfacedSettlementKeys(
  rows: readonly MinimalSidebarRow[],
  settledRows: Readonly<Record<string, number>>,
  now?: number
): readonly ResurfacedSettlementEntry[] {
  const resurfaced: ResurfacedSettlementEntry[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    if (isMinimalSidebarHomeChat(row)) {
      continue
    }
    const key = minimalSidebarRowSettlementKey(row)
    const settledAt = settledRows[key]
    if (settledAt === undefined || seen.has(key)) {
      continue
    }
    const activityAt = effectiveRowActivityAt(row)
    const isLiveWork = row.status === 'needs_you' || row.status === 'working'
    const isNewTerminalAlert =
      (row.status === 'done_unread' || row.status === 'failed') && activityAt > settledAt
    if (isLiveWork || isNewTerminalAlert) {
      seen.add(key)
      const timestamp = Math.max(1, activityAt, now ?? 0)
      resurfaced.push({ key, timestamp, promoteToUnsettled: isLiveWork })
    }
  }
  return resurfaced
}

export function summarizeStatusCounts(
  rows: readonly MinimalSidebarRow[],
  settlement?: MinimalSidebarSettlementMaps,
  options?: { readonly projected: boolean }
): MinimalStatusCounts {
  let needsYou = 0
  let failed = 0
  let working = 0
  let doneUnread = 0
  for (const row of rows) {
    const home = isMinimalSidebarHomeChat(row)
    if (
      row.kind === 'closed_session' ||
      (!home &&
        (row.settledState === 'settled' ||
          (!options?.projected &&
            row.target.kind === 'chat' &&
            row.target.chat.closed &&
            row.settledState !== 'viewed')))
    ) {
      continue
    }
    if (row.status === 'needs_you') {
      needsYou += 1
    } else if (row.status === 'failed') {
      if (!isMinimalRowSettled(row, settlement?.settledRows)) {
        failed += 1
      }
    } else if (row.status === 'working') {
      working += 1
    } else if (row.status === 'done_unread') {
      if (home ? row.unread : !isMinimalRowSettled(row, settlement?.settledRows)) {
        doneUnread += 1
      }
    } else if (isMinimalRowHeldUnsettled(row, settlement)) {
      doneUnread += 1
    }
  }
  return { needsYou, failed, working, doneUnread, urgent: needsYou + failed + doneUnread }
}

export {
  collectChatFailedWorkerIds,
  collectPersistedBotFailureCredits,
  computeRemainingBotFallbackFailed,
  resolveSettledTopicFailureCredit,
  type MinimalSidebarSettledFailureCredit
} from './minimal-sidebar-settled-failure-credit'
