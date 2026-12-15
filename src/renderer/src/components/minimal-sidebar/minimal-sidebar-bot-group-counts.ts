import {
  computeRemainingBotFallbackFailed,
  type MinimalSidebarSettledFailureCredit
} from './minimal-sidebar-settlement'
import type {
  MinimalSidebarAttributedItem,
  MinimalSidebarBotSummary,
  MinimalStatusCounts
} from './minimal-sidebar-types'

export function countMinimalSidebarBotGroup(
  bot: MinimalSidebarBotSummary,
  rawCounts: MinimalStatusCounts,
  unassignedItems: readonly MinimalSidebarAttributedItem[],
  settledFailureCredits: readonly MinimalSidebarSettledFailureCredit[],
  isPaused: boolean
) {
  let unassignedNeedsYou = 0
  let unassignedWorking = 0
  let unassignedDoneUnread = 0
  for (const item of unassignedItems) {
    unassignedNeedsYou += Number(item.status === 'needs_you')
    unassignedWorking += Number(item.status === 'working')
    unassignedDoneUnread += Number(item.status === 'done_unread')
  }
  const fallbackNeedsYou =
    bot.fallbackStatus === 'needs_you' ? Math.max(1, bot.fallbackWorkerCounts?.needsYou ?? 0) : 0
  const fallbackFailed = computeRemainingBotFallbackFailed(bot, settledFailureCredits)
  const fallbackWorking =
    bot.fallbackStatus === 'working' || (bot.fallbackWorkerCounts?.working ?? 0) > 0
      ? Math.max(1, bot.fallbackWorkerCounts?.working ?? 0)
      : 0
  const needsYou = isPaused
    ? 0
    : Math.max(rawCounts.needsYou + unassignedNeedsYou, bot.listedNeedsOwner, fallbackNeedsYou)
  const failed = isPaused ? 0 : Math.max(rawCounts.failed, fallbackFailed)
  const working = isPaused ? 0 : Math.max(rawCounts.working + unassignedWorking, fallbackWorking)
  const doneUnread = isPaused ? 0 : rawCounts.doneUnread
  const counts: MinimalStatusCounts = isPaused
    ? { needsYou: 0, failed: 0, working: 0, doneUnread: 0, urgent: 0 }
    : { needsYou, failed, working, doneUnread, urgent: needsYou + failed + doneUnread }
  return { counts, unassignedDoneUnread }
}
