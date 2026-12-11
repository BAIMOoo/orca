import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import {
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type {
  MinimalSidebarBotSummary,
  MinimalSidebarRow,
  MinimalSidebarSettledBotChatMeta,
  MinimalSidebarSettlementMaps,
  MinimalStatusCounts
} from './minimal-sidebar-types'
import { minimalSidebarRowSettlementKey } from './minimal-sidebar-row-classification'

/** True when a row was explicitly settled and no newer activity arrived after `settledAt`.
 *  Only active live states (`needs_you`, `working`) block settling; terminated `failed` turns can be settled (B20). */
export function isMinimalRowSettled(
  row: Pick<
    MinimalSidebarRow,
    'id' | 'settlementKey' | 'kind' | 'botKey' | 'origin' | 'target' | 'status' | 'lastActivityAt'
  >,
  settledRows?: Readonly<Record<string, number>>
): boolean {
  if (row.status === 'needs_you' || row.status === 'working') {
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
    | 'target'
    | 'status'
    | 'lastActivityAt'
    | 'endedWithoutCompletion'
  >,
  settlement?: MinimalSidebarSettlementMaps
): boolean {
  if (row.status !== 'idle' || row.endedWithoutCompletion) {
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
    const key = minimalSidebarRowSettlementKey(row)
    const settledAt = settledRows[key]
    if (settledAt === undefined || seen.has(key)) {
      continue
    }
    const isLiveWork = row.status === 'needs_you' || row.status === 'working'
    const isNewTerminalAlert =
      (row.status === 'done_unread' || row.status === 'failed') && row.lastActivityAt > settledAt
    if (isLiveWork || isNewTerminalAlert) {
      seen.add(key)
      const timestamp = Math.max(1, row.lastActivityAt, now ?? 0)
      resurfaced.push({ key, timestamp, promoteToUnsettled: isLiveWork })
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
    if (
      row.kind === 'closed_session' ||
      row.settledState === 'settled' ||
      (row.target.kind === 'chat' && row.target.chat.closed && row.settledState !== 'viewed')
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
      if (!isMinimalRowSettled(row, settlement?.settledRows)) {
        doneUnread += 1
      }
    } else if (isMinimalRowHeldUnsettled(row, settlement)) {
      doneUnread += 1
    }
  }
  return { needsYou, failed, working, doneUnread, urgent: needsYou + failed + doneUnread }
}

export type MinimalSidebarSettledFailureCredit = {
  readonly settledAt: number
  readonly count: number
  readonly workerIds: readonly string[]
}

export function collectChatFailedWorkerIds(
  chat: Pick<BotChatTreeChat, 'running'>,
  botHostId: ExecutionHostId
): readonly string[] {
  const ids = new Set<string>()
  for (const worker of chat.running) {
    if (worker.state === 'failed' && worker.worktreeId) {
      const hostId = (worker.hostId ? parseExecutionHostId(worker.hostId)?.id : null) ?? botHostId
      ids.add(composeWorktreeHostIdentity(hostId, worker.worktreeId))
    }
  }
  return [...ids]
}

/** Resolves settled failure credit from a live/folded Bot Topic row plus persisted metadata when folded (B17). */
export function resolveSettledTopicFailureCredit(input: {
  readonly rawRow: MinimalSidebarRow
  readonly botHostId: ExecutionHostId
  readonly settledAt: number
  readonly persistedMeta?: MinimalSidebarSettledBotChatMeta
}): {
  readonly count: number
  readonly workerIds: readonly string[]
  readonly credit: MinimalSidebarSettledFailureCredit | null
} {
  const liveWorkerIds =
    input.rawRow.status === 'failed' && input.rawRow.target.kind === 'chat'
      ? collectChatFailedWorkerIds(input.rawRow.target.chat, input.botHostId)
      : []
  const liveCount = input.rawRow.status === 'failed' ? Math.max(1, liveWorkerIds.length) : 0
  const count = Math.max(liveCount, input.persistedMeta?.settledFailedCount ?? 0)
  const workerIds =
    liveWorkerIds.length > 0 ? liveWorkerIds : (input.persistedMeta?.settledFailedWorkerIds ?? [])
  return {
    count,
    workerIds,
    credit: count > 0 ? { settledAt: input.settledAt, count, workerIds } : null
  }
}

export function collectPersistedBotFailureCredits(input: {
  readonly botKey: string
  readonly persistedSettledBotChats?: Readonly<Record<string, MinimalSidebarSettledBotChatMeta>>
  readonly seenSettledChatKeys: ReadonlySet<string>
  readonly liveActiveChatKeys: ReadonlySet<string>
  readonly settlement?: MinimalSidebarSettlementMaps
}): readonly MinimalSidebarSettledFailureCredit[] {
  if (!input.persistedSettledBotChats) {
    return []
  }
  const credits: MinimalSidebarSettledFailureCredit[] = []
  for (const [key, meta] of Object.entries(input.persistedSettledBotChats)) {
    if (
      meta.botKey !== input.botKey ||
      input.seenSettledChatKeys.has(key) ||
      input.liveActiveChatKeys.has(key) ||
      !(meta.settledFailedCount && meta.settledFailedCount > 0)
    ) {
      continue
    }
    const unsettledAt = input.settlement?.unsettledRows?.[key]
    const creditAt = input.settlement?.settledRows?.[key] ?? meta.settledAt
    if (unsettledAt === undefined || unsettledAt <= creditAt) {
      credits.push({
        settledAt: creditAt,
        count: meta.settledFailedCount,
        workerIds: meta.settledFailedWorkerIds ?? []
      })
    }
  }
  return credits
}

/** Deducts settled Topic failures from Bot fallback failure rollup only when no newer failure arrived (B17). */
export function computeRemainingBotFallbackFailed(
  bot: MinimalSidebarBotSummary,
  credits: readonly MinimalSidebarSettledFailureCredit[]
): number {
  const rawFallbackFailed =
    bot.fallbackStatus === 'failed' || (bot.fallbackWorkerCounts?.failed ?? 0) > 0
      ? Math.max(1, bot.fallbackWorkerCounts?.failed ?? 0)
      : 0
  if (rawFallbackFailed === 0 || credits.length === 0) {
    return rawFallbackFailed
  }
  const workers = bot.fallbackFailedWorkers
  if (workers && workers.length > 0) {
    const pool = credits.map((c) => ({
      settledAt: c.settledAt,
      remaining: c.count,
      ids: new Set(c.workerIds)
    }))
    let uncovered = 0
    for (const worker of workers) {
      const botScopedId = composeWorktreeHostIdentity(bot.hostId, worker.worktreeId)
      const match =
        pool.find(
          (c) =>
            c.remaining > 0 &&
            worker.lastActivityAt <= c.settledAt &&
            (c.ids.has(worker.worktreeIdentity) ||
              c.ids.has(botScopedId) ||
              c.ids.has(worker.worktreeId))
        ) ??
        pool.find(
          (c) => c.remaining > 0 && c.ids.size === 0 && worker.lastActivityAt <= c.settledAt
        )
      if (match) {
        match.remaining -= 1
      } else {
        uncovered += 1
      }
    }
    let extra = Math.max(0, rawFallbackFailed - workers.length)
    const homeAt = bot.lastActivityAt ?? 0
    for (const c of pool) {
      if (extra <= 0) {
        break
      }
      if (c.remaining > 0 && homeAt <= c.settledAt) {
        const used = Math.min(extra, c.remaining)
        c.remaining -= used
        extra -= used
      }
    }
    return uncovered + extra
  }
  const latestAt = bot.fallbackFailedLatestAt ?? bot.lastActivityAt ?? 0
  let deducted = 0
  for (const c of credits) {
    if (latestAt <= c.settledAt) {
      deducted += c.count
    }
  }
  return Math.max(0, rawFallbackFailed - deducted)
}
