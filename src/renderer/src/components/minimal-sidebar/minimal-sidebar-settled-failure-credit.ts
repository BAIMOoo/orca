import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import {
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type {
  MinimalSidebarBotSummary,
  MinimalSidebarFallbackFailedWorker,
  MinimalSidebarRow,
  MinimalSidebarSettledBotChatMeta,
  MinimalSidebarSettlementMaps
} from './minimal-sidebar-types'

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

function botFallbackFailedCount(bot: MinimalSidebarBotSummary): number {
  const count = bot.fallbackWorkerCounts?.failed ?? 0
  return bot.fallbackStatus === 'failed' || count > 0 ? Math.max(1, count) : 0
}

/** Allocates each settled Topic credit across the Bot's failures once (B17). */
export function resolveRemainingBotFallbackFailures(
  bot: MinimalSidebarBotSummary,
  credits: readonly MinimalSidebarSettledFailureCredit[]
): { uncoveredWorkers: readonly MinimalSidebarFallbackFailedWorker[]; extra: number } {
  const rawFallbackFailed = botFallbackFailedCount(bot)
  if (rawFallbackFailed === 0) {
    return { uncoveredWorkers: [], extra: 0 }
  }
  const workers = bot.fallbackFailedWorkers ?? []
  if (credits.length === 0) {
    return { uncoveredWorkers: workers, extra: Math.max(0, rawFallbackFailed - workers.length) }
  }
  if (workers.length > 0) {
    const pool = credits.map((c) => ({
      settledAt: c.settledAt,
      remaining: c.count,
      ids: new Set(c.workerIds)
    }))
    const uncoveredWorkers: MinimalSidebarFallbackFailedWorker[] = []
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
        uncoveredWorkers.push(worker)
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
    return { uncoveredWorkers, extra }
  }
  const latestAt = bot.fallbackFailedLatestAt ?? bot.lastActivityAt ?? 0
  let deducted = 0
  for (const c of credits) {
    if (latestAt <= c.settledAt) {
      deducted += c.count
    }
  }
  return { uncoveredWorkers: [], extra: Math.max(0, rawFallbackFailed - deducted) }
}

export function computeRemainingBotFallbackFailed(
  bot: MinimalSidebarBotSummary,
  credits: readonly MinimalSidebarSettledFailureCredit[]
): number {
  if (credits.length === 0) {
    return botFallbackFailedCount(bot)
  }
  const { uncoveredWorkers, extra } = resolveRemainingBotFallbackFailures(bot, credits)
  return uncoveredWorkers.length + extra
}
