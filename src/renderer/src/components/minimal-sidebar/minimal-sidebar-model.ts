import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { WorktreeStatus } from '../../../../shared/worktree/row-display/worktree-status-rollup'
import type {
  MinimalSidebarRow,
  MinimalSidebarSettlementMaps,
  MinimalSidebarStatus,
  MinimalSidebarStatusBuckets,
  MinimalStatusCounts,
  MinimalUrgentTone
} from './minimal-sidebar-types'

import { minimalSidebarRowSettlementKey } from './minimal-sidebar-row-classification'

export {
  isMinimalBotItemUnread,
  minimalSidebarRowSettlementKey,
  pickPendingAgentPane
} from './minimal-sidebar-row-classification'

export {
  buildBotViewGroups,
  INACTIVE_BOT_THRESHOLD_MS,
  isMinimalBotGroupActive,
  resolveDefaultOpenBotKey
} from './minimal-sidebar-bot-groups'

export {
  filterMinimalSidebarRows,
  formatCompactRelativeTime,
  isUrgentStatus,
  matchesMinimalSidebarQuery,
  splitHighlightSegments
} from './minimal-sidebar-search'

const STATUS_PRIORITY: Record<MinimalSidebarStatus, number> = {
  failed: 4,
  needs_you: 3,
  done_unread: 2,
  working: 1,
  idle: 0
}

export function statusPriority(status: MinimalSidebarStatus): number {
  return STATUS_PRIORITY[status]
}

export function maxMinimalStatus(
  left: MinimalSidebarStatus,
  right: MinimalSidebarStatus
): MinimalSidebarStatus {
  return statusPriority(left) >= statusPriority(right) ? left : right
}

export function mapWorktreeStatusToMinimal(
  status: WorktreeStatus,
  isUnread: boolean
): MinimalSidebarStatus {
  if (status === 'failed' || status === 'interrupted') {
    return 'failed'
  }
  if (status === 'permission' || status === 'unconfirmed') {
    return 'needs_you'
  }
  if (status === 'working' || status === 'monitoring') {
    return 'working'
  }
  return isUnread ? 'done_unread' : 'idle'
}

export function mapBotChatToMinimalStatus(chat: BotChatTreeChat): MinimalSidebarStatus {
  if (chat.live === 'needs-you' || chat.running.some((worker) => worker.state === 'needs-you')) {
    return 'needs_you'
  }
  if (chat.failedTotal > 0 && (chat.unread || chat.unseen)) {
    return 'failed'
  }
  if (chat.live === 'replying' || chat.runningTotal > 0) {
    return 'working'
  }
  return chat.unread || chat.unseen ? 'done_unread' : 'idle'
}

export function mapBotItemToMinimalStatus(
  item: Pick<BotItem, 'status' | 'links'>,
  markedUnread = false
): MinimalSidebarStatus {
  if (item.status === 'needs_you') {
    return 'needs_you'
  }
  if (item.status === 'working') {
    return 'working'
  }
  return item.status === 'done' && markedUnread ? 'done_unread' : 'idle'
}

export function urgentToneFromCounts(counts: MinimalStatusCounts): MinimalUrgentTone | null {
  if (counts.failed > 0) {
    return 'red'
  }
  if (counts.needsYou > 0) {
    return 'yellow'
  }
  return counts.doneUnread > 0 ? 'green' : null
}

/** True when a row was explicitly settled and no newer activity arrived after `settledAt`. */
export function isMinimalRowSettled(
  row: Pick<
    MinimalSidebarRow,
    'id' | 'settlementKey' | 'kind' | 'botKey' | 'origin' | 'target' | 'status' | 'lastActivityAt'
  >,
  settledRows?: Readonly<Record<string, number>>
): boolean {
  if (row.status === 'failed' || row.status === 'needs_you' || row.status === 'working') {
    return false
  }
  const settledAt = settledRows?.[minimalSidebarRowSettlementKey(row)]
  return settledAt !== undefined && row.lastActivityAt <= settledAt
}

/** True when an idle row is still held in "Done · to settle" because the user opened or restored it. */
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

export type ResurfacedSettlementEntry = {
  readonly key: string
  readonly timestamp: number
  /** Active work promotes into unsettledRows so completion cannot drop to Settled; fresh done_unread stays unread until opened. */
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
      row.status === 'failed' || row.status === 'needs_you' || row.status === 'working'
    const isNewDoneUnread = row.status === 'done_unread' && row.lastActivityAt > settledAt
    if (isActiveWork || isNewDoneUnread) {
      seen.add(key)
      // Stamp with fresh activity/clock time rather than stale settledAt so 200-entry LRU keeps resurfaced rows.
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
  let failed = 0
  let needsYou = 0
  let doneUnread = 0
  let working = 0
  for (const row of rows) {
    if (row.status === 'failed') {
      failed += 1
    } else if (row.status === 'needs_you') {
      needsYou += 1
    } else if (row.status === 'done_unread') {
      if (!isMinimalRowSettled(row, settlement?.settledRows)) {
        doneUnread += 1
      }
    } else if (row.status === 'working') {
      working += 1
    }
  }
  return { failed, needsYou, doneUnread, working, urgent: failed + needsYou + doneUnread }
}

function compareByActivityDesc(left: MinimalSidebarRow, right: MinimalSidebarRow): number {
  return right.lastActivityAt - left.lastActivityAt || left.id.localeCompare(right.id)
}

export function buildStatusViewBuckets(
  rows: readonly MinimalSidebarRow[],
  options: {
    readonly query: string
    readonly showTempWorktrees: boolean
    readonly unsettledRows?: Readonly<Record<string, number>>
    readonly settledRows?: Readonly<Record<string, number>>
  }
): MinimalSidebarStatusBuckets {
  const includeEndedWorktrees = options.query.trim().length > 0 || options.showTempWorktrees
  const attention: MinimalSidebarRow[] = []
  const doneUnread: MinimalSidebarRow[] = []
  const working: MinimalSidebarRow[] = []
  const archive: MinimalSidebarRow[] = []
  let failedCount = 0
  let needsYouCount = 0

  for (const row of rows) {
    const key = minimalSidebarRowSettlementKey(row)
    const settledAt = options.settledRows?.[key]
    const unsettledAt = options.unsettledRows?.[key]
    if (row.status === 'failed') {
      failedCount += 1
      attention.push(row)
    } else if (row.status === 'needs_you') {
      needsYouCount += 1
      attention.push(row)
    } else if (row.status === 'working') {
      working.push(row)
    } else if (row.status === 'done_unread') {
      if (isMinimalRowSettled(row, options.settledRows)) {
        if (includeEndedWorktrees || !row.isTemporaryWorktree || settledAt !== undefined) {
          archive.push({ ...row, status: 'idle', unread: false, settledState: 'settled' })
        }
      } else {
        const isViewed = unsettledAt !== undefined && unsettledAt >= row.lastActivityAt
        doneUnread.push({
          ...row,
          settledState: isViewed ? 'viewed' : 'unread'
        })
      }
    } else if (isMinimalRowHeldUnsettled(row, options)) {
      doneUnread.push({ ...row, settledState: 'viewed' })
    } else if (includeEndedWorktrees || !row.isTemporaryWorktree || settledAt !== undefined) {
      archive.push({ ...row, settledState: 'settled' })
    }
  }

  attention.sort(
    (left, right) =>
      statusPriority(right.status) - statusPriority(left.status) ||
      compareByActivityDesc(left, right)
  )
  doneUnread.sort(compareByActivityDesc)
  working.sort(compareByActivityDesc)
  archive.sort(compareByActivityDesc)

  return { attention, failedCount, needsYouCount, doneUnread, working, archive }
}
