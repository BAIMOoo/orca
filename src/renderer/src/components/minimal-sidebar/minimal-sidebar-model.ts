import { isAgentStatusFresh } from '../../../../shared/agent-status/contracts/agent-status-freshness'
import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import { agentVerdictDisplayMark } from '../../../../shared/agent-status/lifecycle/agent-main-agent-verdict'
import {
  botChatTreeWorkerIsWorking,
  botChatTurnVerdictSuppressesUnread,
  chatRunningCount,
  type BotChatTreeChat,
  type BotChatTurnVerdict
} from '../../../../shared/bots/bot-chat-tree'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { WorktreeStatus } from '../../../../shared/worktree/row-display/worktree-status-rollup'
import type {
  MinimalSidebarStatus,
  MinimalStatusCounts,
  MinimalUrgentTone
} from './minimal-sidebar-types'

export {
  attributeBotItemsToChats,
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
  formatCompactRelativeTime,
  isUrgentStatus,
  matchesMinimalSidebarQuery,
  splitHighlightSegments
} from './minimal-sidebar-search'

export {
  applyRowSettlementState,
  canDragSettleRow,
  collectResurfacedSettlementKeys,
  isMinimalRowHeldUnsettled,
  isMinimalRowSettled,
  minimalSidebarRowCompletion,
  summarizeStatusCounts,
  type ResurfacedSettlementEntry
} from './minimal-sidebar-settlement'

/** Single authoritative five-state priority shared by rows, projects, bot groups, and devices:
 *  needs_you (yellow) > failed (red) > working (blue) > done_unread/ready_to_settle (green) > idle (white). */
const STATUS_PRIORITY: Record<MinimalSidebarStatus, number> = {
  needs_you: 4,
  failed: 3,
  working: 2,
  done_unread: 1,
  idle: 0
}

export function statusPriority(status: MinimalSidebarStatus): number {
  return STATUS_PRIORITY[status]
}

/** Descending priority comparator (negative when `left` outranks `right`). */
export function compareMinimalStatus(
  left: MinimalSidebarStatus,
  right: MinimalSidebarStatus
): number {
  return STATUS_PRIORITY[right] - STATUS_PRIORITY[left]
}

export function maxMinimalStatus(
  left: MinimalSidebarStatus,
  right: MinimalSidebarStatus
): MinimalSidebarStatus {
  return STATUS_PRIORITY[left] >= STATUS_PRIORITY[right] ? left : right
}

export function highestStatus(statuses: readonly MinimalSidebarStatus[]): MinimalSidebarStatus {
  let top: MinimalSidebarStatus = 'idle'
  for (const status of statuses) {
    top = maxMinimalStatus(top, status)
  }
  return top
}

/** Single five-state rollup from counts following the exact same comparator. */
export function highestStatusFromCounts(counts: MinimalStatusCounts): MinimalSidebarStatus {
  const candidates: MinimalSidebarStatus[] = []
  if (counts.needsYou > 0) {
    candidates.push('needs_you')
  }
  if (counts.failed > 0) {
    candidates.push('failed')
  }
  if (counts.working > 0) {
    candidates.push('working')
  }
  if (counts.doneUnread > 0) {
    candidates.push('done_unread')
  }
  return highestStatus(candidates)
}

/**
 * Unified 5-state mapping from Orca WorktreeStatus (A1 + A2):
 * - permission -> needs_you (yellow)
 * - failed -> failed (red, genuine errors only)
 * - working / monitoring -> working (blue)
 * - done + unread -> done_unread (green; genuine completion only)
 * - interrupted (manual Stop) / unconfirmed / inactive / active -> idle (NEVER fake red, yellow, or green)
 */
export function mapWorktreeStatusToMinimal(
  status: WorktreeStatus,
  isUnread: boolean
): MinimalSidebarStatus {
  if (status === 'permission') {
    return 'needs_you'
  }
  if (status === 'failed') {
    return 'failed'
  }
  if (status === 'working' || status === 'monitoring') {
    return 'working'
  }
  if (status === 'done') {
    return isUnread ? 'done_unread' : 'idle'
  }
  return 'idle'
}

/**
 * Unified 5-state mapping for a single AgentStatusEntry (per-session tab, A1 + A2).
 * - AgentStatus.blocked / AgentStatus.waiting -> needs_you (yellow; strictly distinct from BotItem.waiting)
 * - Genuine failure / host interruption -> failed (red)
 * - working / monitoring -> working (blue)
 * - Manual Stop (cancellation/superseded), unconfirmed, empty sessionBoundary, or missing entry -> idle
 * - Genuine completed turn (`state === 'done'`) + unread -> done_unread (green)
 */
export type MinimalSidebarAgentStatusInput = Pick<
  AgentStatusEntry,
  'state' | 'workingMode' | 'interrupted' | 'mainAgent' | 'sessionBoundary'
> &
  Partial<
    Pick<
      AgentStatusEntry,
      | 'restoredUnconfirmed'
      | 'structuredHostOwned'
      | 'stateStartedAt'
      | 'turnStartedAt'
      | 'turnEndedAt'
      | 'updatedAt'
      | 'evidenceObservedAt'
      | 'mirroredEvidenceReceivedAt'
    >
  >

export function mapAgentEntryToMinimalStatus(
  entry: MinimalSidebarAgentStatusInput | undefined,
  isUnread: boolean,
  now?: number
): MinimalSidebarStatus {
  if (!entry || entry.sessionBoundary || entry.restoredUnconfirmed === true) {
    return 'idle'
  }
  if (
    now !== undefined &&
    entry.state !== 'done' &&
    typeof entry.updatedAt === 'number' &&
    entry.updatedAt > 0 &&
    !isAgentStatusFresh({ ...entry, updatedAt: entry.updatedAt }, now)
  ) {
    return 'idle'
  }
  if (entry.state === 'blocked' || entry.state === 'waiting') {
    return 'needs_you'
  }
  const verdict = agentVerdictDisplayMark(entry)
  if (verdict === 'failed') {
    return 'failed'
  }
  if (entry.state === 'working') {
    return 'working'
  }
  if (verdict === 'interrupted' || verdict === 'unconfirmed') {
    return 'idle'
  }
  if (entry.state === 'done' && (isUnread || entry.mainAgent?.outcome === 'success')) {
    return 'done_unread'
  }
  return 'idle'
}

function hasActiveWorkingBotWorker(chat: BotChatTreeChat): boolean {
  if (
    chat.running.some(
      (worker) =>
        botChatTreeWorkerIsWorking(worker) ||
        (worker.state === 'running' && Boolean(worker.waitsOnBackground) && !worker.idle)
    )
  ) {
    return true
  }
  // Only consult paginated overflow count when `running` actually reached a paged slice; never trust bare runningTotal over unreachable/idle/asking-bot rows.
  return (
    chat.running.length > 0 && chat.runningTotal > chat.running.length && chatRunningCount(chat) > 0
  )
}

export function isBotChatFaultVerdict(
  verdict: BotChatTurnVerdict | undefined
): verdict is 'failure' | 'interruption' {
  return verdict === 'failure' || verdict === 'interruption'
}

export function botChatFaultVerdictAt(
  chat: Pick<BotChatTreeChat, 'turnVerdict' | 'turnVerdictAt'>
): number {
  return isBotChatFaultVerdict(chat.turnVerdict) &&
    typeof chat.turnVerdictAt === 'number' &&
    Number.isFinite(chat.turnVerdictAt) &&
    chat.turnVerdictAt > 0
    ? chat.turnVerdictAt
    : 0
}

/**
 * True only when a local `AgentStatusEntry` belongs to the Bot chat's current idle turn (B14):
 * - When the Bot tree already moved to `replying` or `needs-you`, never let an older local verdict override it.
 * - When the Bot tree has a newer `turnDone.at` or `turnVerdictAt`, ignore any local entry whose `stateStartedAt` precedes it.
 */
export function isLocalRootEntryCurrentForBotChat(
  chat: Pick<BotChatTreeChat, 'live' | 'turnDone' | 'turnVerdictAt'>,
  rootEntry?: MinimalSidebarAgentStatusInput
): boolean {
  if (!rootEntry || rootEntry.sessionBoundary || rootEntry.restoredUnconfirmed === true) {
    return false
  }
  if (chat.live !== 'idle') {
    return false
  }
  const chatStamp = Math.max(chat.turnDone?.at ?? 0, chat.turnVerdictAt ?? 0)
  if (chatStamp > 0) {
    const rootStamp = rootEntry.stateStartedAt ?? rootEntry.turnEndedAt ?? rootEntry.updatedAt
    if (rootStamp !== undefined && rootStamp < chatStamp) {
      return false
    }
  }
  return true
}

/**
 * Maps a BotChatTreeChat into the unified 5-state model (A3/B14):
 * - NEVER uses historical cumulative `failedTotal > 0` to paint current turns red.
 * - NEVER uses raw `runningTotal > 0` (which counts `unreachable`/`idle`/`asking-bot`) to paint blue.
 * - Decides strictly from current live chat/workers (plus current-turn authoritative root pane status or host `turnVerdict`).
 */
export function mapBotChatToMinimalStatus(
  chat: BotChatTreeChat,
  rootEntry?: MinimalSidebarAgentStatusInput,
  now?: number
): MinimalSidebarStatus {
  const usableRoot = isLocalRootEntryCurrentForBotChat(chat, rootEntry) ? rootEntry : undefined
  const rootStatus = usableRoot ? mapAgentEntryToMinimalStatus(usableRoot, false, now) : 'idle'
  const rootVerdict = usableRoot ? agentVerdictDisplayMark(usableRoot) : null
  const chatFault = !usableRoot && isBotChatFaultVerdict(chat.turnVerdict)

  if (
    chat.live === 'needs-you' ||
    chat.running.some((worker) => worker.state === 'needs-you') ||
    rootStatus === 'needs_you'
  ) {
    return 'needs_you'
  }
  if (
    rootStatus === 'failed' ||
    chatFault ||
    chat.running.some((worker) => worker.state === 'failed')
  ) {
    return 'failed'
  }
  if (chat.live === 'replying' || hasActiveWorkingBotWorker(chat) || rootStatus === 'working') {
    return 'working'
  }
  if (
    rootVerdict === 'interrupted' ||
    rootVerdict === 'unconfirmed' ||
    (!usableRoot && botChatTurnVerdictSuppressesUnread(chat.turnVerdict))
  ) {
    return 'idle'
  }
  // Never treat stale `unseen`-only idle threads without completion evidence (`turnDone`) as ready_to_settle (B10).
  if (
    chat.unread ||
    (Boolean(chat.unseen) && Boolean(chat.turnDone)) ||
    rootStatus === 'done_unread'
  ) {
    return 'done_unread'
  }
  return 'idle'
}

/** Maps a BotItem into the unified 5-state model; BotItem.waiting and planned map strictly to idle (A1). */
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
  if (item.status === 'waiting' || item.status === 'planned') {
    return 'idle'
  }
  return item.status === 'done' && markedUnread ? 'done_unread' : 'idle'
}

/** Maps status counts to a badge tone using the single 5-state priority comparator: yellow > red > blue > green (B17). */
export function urgentToneFromCounts(counts: MinimalStatusCounts): MinimalUrgentTone | null {
  const top = highestStatusFromCounts(counts)
  if (top === 'needs_you') {
    return 'yellow'
  }
  if (top === 'failed') {
    return 'red'
  }
  if (top === 'working') {
    return 'blue'
  }
  return top === 'done_unread' ? 'green' : null
}
