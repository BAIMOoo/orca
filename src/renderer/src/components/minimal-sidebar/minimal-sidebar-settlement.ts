import {
  hasNewMinimalSidebarCompletion,
  projectMinimalSidebarReadState
} from './minimal-sidebar-read-ledger'
import type {
  MinimalSidebarArchiveBaseline,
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
  if (row.status !== 'done_unread') {
    return null
  }
  return row.unread ? 'ready_unread' : 'ready_viewed'
}

export function countMinimalSidebarReadyToSettle(rows: readonly MinimalSidebarRow[]): number {
  return rows.filter((row) => minimalSidebarRowCompletion(row) === 'ready_unread').length
}

function effectiveRowActivityAt(
  row: Pick<MinimalSidebarRow, 'activityEventAt' | 'target'>
): number {
  if (row.activityEventAt !== undefined) {
    return row.activityEventAt
  }
  if (row.target.kind === 'chat') {
    const { turnVerdictAt, turnDone } = row.target.chat
    return turnVerdictAt ?? turnDone?.at ?? 0
  }
  return 0
}

export function hasMinimalSidebarArchiveActivity(
  row: MinimalSidebarRow,
  archiveAt: number | undefined,
  baseline?: MinimalSidebarArchiveBaseline
): boolean {
  if (row.status === 'working' || row.status === 'needs_you') {
    return true
  }
  if (row.status === 'failed') {
    return (
      effectiveRowActivityAt(row) >
      (baseline ? (baseline.activityEventAt ?? 0) : (archiveAt ?? Infinity))
    )
  }
  return baseline?.versions
    ? hasNewMinimalSidebarCompletion(row, baseline.versions)
    : row.status === 'done_unread' && effectiveRowActivityAt(row) > (archiveAt ?? Infinity)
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
    | 'activityEventAt'
  >,
  settledRows?: Readonly<Record<string, number>>
): boolean {
  if (!canDragSettleRow(row).allowed) {
    return false
  }
  const settledAt = settledRows?.[minimalSidebarRowSettlementKey(row)]
  return settledAt !== undefined && effectiveRowActivityAt(row) <= settledAt
}

export function applyRowSettlementState(
  raw: MinimalSidebarRow,
  settlement?: MinimalSidebarSettlementMaps
): MinimalSidebarRow {
  const key = minimalSidebarRowSettlementKey(raw)
  const row = settlement?.readLedger
    ? projectMinimalSidebarReadState(raw, settlement.readLedger)
    : raw
  if (isMinimalSidebarHomeChat(row)) {
    const { settledState: _settledState, settledAt: _settledAt, ...home } = row
    return {
      ...home,
      status: row.status === 'done_unread' && !row.unread ? 'idle' : row.status
    }
  }
  const settledAt = settlement?.settledRows?.[key] ?? settlement?.closedSessions?.[key]?.closedAt
  if (
    row.kind === 'closed_session' ||
    (settledAt !== undefined &&
      !hasMinimalSidebarArchiveActivity(
        row,
        settledAt,
        settlement?.settledRowBaselines?.[key] ??
          settlement?.closedSessions?.[key]?.archiveBaseline ??
          settlement?.settledBotChats?.[key]?.archiveBaseline
      ))
  ) {
    return {
      ...row,
      status: 'idle',
      unread: false,
      canMarkRead: false,
      canMarkUnread: false,
      settledState: 'settled',
      ...(settledAt !== undefined ? { settledAt } : {})
    }
  }
  const restoredAt = settlement?.unsettledRows?.[key]
  if (
    row.status === 'failed' &&
    restoredAt !== undefined &&
    effectiveRowActivityAt(row) <= restoredAt
  ) {
    return { ...row, status: 'idle', unread: false }
  }
  if (row.status === 'done_unread' && row.unread && row.settledState === undefined) {
    return { ...row, settledState: 'unread' }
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
  const greens = new Set<string>()
  for (const raw of rows) {
    const row = options?.projected ? raw : applyRowSettlementState(raw, settlement)
    if (
      row.kind === 'closed_session' ||
      row.settledState === 'settled' ||
      (!options?.projected && row.target.kind === 'chat' && row.target.chat.closed)
    ) {
      continue
    }
    if (row.status === 'needs_you') {
      needsYou += 1
    } else if (row.status === 'failed') {
      failed += 1
    } else if (row.status === 'working') {
      working += 1
    } else if (row.status === 'done_unread' && row.unread && row.settledState !== 'viewed') {
      greens.add(minimalSidebarRowSettlementKey(row))
    }
  }
  const doneUnread = greens.size
  return { needsYou, failed, working, doneUnread, urgent: needsYou + failed + doneUnread }
}

export {
  collectChatFailedWorkerIds,
  collectPersistedBotFailureCredits,
  computeRemainingBotFallbackFailed,
  resolveSettledTopicFailureCredit,
  type MinimalSidebarSettledFailureCredit
} from './minimal-sidebar-settled-failure-credit'
