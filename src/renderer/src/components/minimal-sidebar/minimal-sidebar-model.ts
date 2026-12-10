import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { WorktreeStatus } from '../../../../shared/worktree/row-display/worktree-status-rollup'
import type {
  MinimalSidebarBotGroup,
  MinimalSidebarBotSummary,
  MinimalSidebarDeviceScope,
  MinimalSidebarRow,
  MinimalSidebarStatus,
  MinimalSidebarStatusBuckets,
  MinimalStatusCounts,
  MinimalUrgentTone
} from './minimal-sidebar-types'

export { isMinimalBotItemUnread, pickPendingAgentPane } from './minimal-sidebar-row-classification'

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

export function summarizeStatusCounts(rows: readonly MinimalSidebarRow[]): MinimalStatusCounts {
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
      doneUnread += 1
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
  options: { readonly query: string; readonly showTempWorktrees: boolean }
): MinimalSidebarStatusBuckets {
  const includeEndedWorktrees = options.query.trim().length > 0 || options.showTempWorktrees
  const attention: MinimalSidebarRow[] = []
  const doneUnread: MinimalSidebarRow[] = []
  const working: MinimalSidebarRow[] = []
  const archive: MinimalSidebarRow[] = []
  let failedCount = 0
  let needsYouCount = 0

  for (const row of rows) {
    if (row.status === 'failed') {
      failedCount += 1
      attention.push(row)
    } else if (row.status === 'needs_you') {
      needsYouCount += 1
      attention.push(row)
    } else if (row.status === 'done_unread') {
      doneUnread.push(row)
    } else if (row.status === 'working') {
      working.push(row)
    } else if (includeEndedWorktrees || !row.isTemporaryWorktree) {
      archive.push(row)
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

export function buildBotViewGroups(
  bots: readonly MinimalSidebarBotSummary[],
  scopedAllRows: readonly MinimalSidebarRow[],
  filteredRows: readonly MinimalSidebarRow[],
  options: {
    readonly activeDevice: MinimalSidebarDeviceScope
    readonly onlyAttention: boolean
    readonly query: string
    readonly showTempWorktrees: boolean
  }
): {
  readonly groups: readonly MinimalSidebarBotGroup[]
  readonly standaloneRows: readonly MinimalSidebarRow[]
} {
  const queryTrimmed = options.query.trim().toLowerCase()
  const showWorktrees = queryTrimmed.length > 0 || options.showTempWorktrees
  const groups: MinimalSidebarBotGroup[] = []

  for (const bot of bots) {
    if (options.activeDevice !== 'all' && bot.hostId !== options.activeDevice) {
      continue
    }
    const rawCounts = summarizeStatusCounts(
      scopedAllRows.filter((row) => row.botKey === bot.botKey)
    )
    const visibleRows = filteredRows
      .filter(
        (row) =>
          row.botKey === bot.botKey &&
          (showWorktrees ||
            !row.isTemporaryWorktree ||
            row.status === 'failed' ||
            row.status === 'needs_you')
      )
      .toSorted(
        (left, right) =>
          statusPriority(right.status) - statusPriority(left.status) ||
          compareByActivityDesc(left, right)
      )

    const needsYou = Math.max(rawCounts.needsYou, bot.listedNeedsOwner)
    const doneUnread = rawCounts.doneUnread > 0 || !bot.fallbackUnread ? rawCounts.doneUnread : 1
    const counts: MinimalStatusCounts = {
      failed: rawCounts.failed,
      needsYou,
      doneUnread,
      working: rawCounts.working,
      urgent: rawCounts.failed + needsYou + doneUnread
    }
    const countStatus: MinimalSidebarStatus =
      counts.failed > 0
        ? 'failed'
        : counts.needsYou > 0
          ? 'needs_you'
          : counts.doneUnread > 0
            ? 'done_unread'
            : counts.working > 0
              ? 'working'
              : 'idle'
    const dotStatus = maxMinimalStatus(bot.fallbackStatus, countStatus)
    const nameMatchesQuery =
      queryTrimmed.length > 0 && bot.name.toLowerCase().includes(queryTrimmed)
    if (
      (!queryTrimmed && !options.onlyAttention) ||
      visibleRows.length > 0 ||
      (!options.onlyAttention && nameMatchesQuery)
    ) {
      groups.push({
        bot,
        rows: visibleRows,
        counts,
        dotStatus,
        countTone: urgentToneFromCounts(counts),
        priority: statusPriority(dotStatus)
      })
    }
  }

  groups.sort(
    (left, right) =>
      right.priority - left.priority || left.bot.sidebarIndex - right.bot.sidebarIndex
  )

  const standaloneRows = filteredRows
    .filter(
      (row) =>
        row.botKey === null &&
        (showWorktrees || row.status === 'failed' || row.status === 'needs_you')
    )
    .toSorted(
      (left, right) =>
        statusPriority(right.status) - statusPriority(left.status) ||
        compareByActivityDesc(left, right)
    )

  return { groups, standaloneRows }
}

export function resolveDefaultOpenBotKey(groups: readonly MinimalSidebarBotGroup[]): string | null {
  return groups.find((group) => group.bot.active)?.bot.botKey ?? groups[0]?.bot.botKey ?? null
}
