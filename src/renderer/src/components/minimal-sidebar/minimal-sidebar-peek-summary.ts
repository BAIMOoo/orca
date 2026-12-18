import type { Translate } from '@/i18n/use-translate'
import { minimalSidebarStatusAccessibleLabel } from './MinimalSidebarRow'
import type { MinimalSidebarBotGroup } from './minimal-sidebar-types'

function botOverviewStatusCount({ dotStatus, counts }: MinimalSidebarBotGroup): number {
  return dotStatus === 'needs_you'
    ? counts.needsYou
    : dotStatus === 'failed'
      ? counts.failed
      : dotStatus === 'working'
        ? counts.working
        : dotStatus === 'done_unread'
          ? counts.doneUnread
          : 0
}

function formatBotOverviewSource(title: string, detail: string): string {
  const cleanTitle = title.trim()
  const cleanDetail = detail.trim()
  if (cleanTitle && cleanDetail && cleanDetail !== cleanTitle) {
    return `${cleanTitle} · ${cleanDetail}`
  }
  return cleanTitle || cleanDetail
}

export function pickBotOverviewSummary(group: MinimalSidebarBotGroup, t: Translate): string {
  const { bot, rows, unassignedItems = [], dotStatus } = group
  if (Boolean(bot.paused ?? bot.bot.paused) || dotStatus === 'idle') {
    const mostRecent = [...rows].sort((a, b) => b.lastActivityAt - a.lastActivityAt)[0]
    return mostRecent?.question || mostRecent?.summary || mostRecent?.title || ''
  }

  const preferQuestion = dotStatus === 'needs_you'
  const byRelevance = <T extends { readonly lastActivityAt: number; readonly question?: string }>(
    a: T,
    b: T
  ): number =>
    (preferQuestion ? Number(Boolean(b.question)) - Number(Boolean(a.question)) : 0) ||
    b.lastActivityAt - a.lastActivityAt
  const leadRow = rows.filter((row) => row.status === dotStatus).sort(byRelevance)[0]
  const leadItem = unassignedItems.filter((item) => item.status === dotStatus).sort(byRelevance)[0]
  const pickItem =
    Boolean(leadItem) &&
    (!leadRow ||
      (preferQuestion && Boolean(leadItem?.question) !== Boolean(leadRow.question)
        ? Boolean(leadItem?.question)
        : (leadItem?.lastActivityAt ?? 0) > leadRow.lastActivityAt))

  let sourceSummary = ''
  if (pickItem && leadItem) {
    sourceSummary = formatBotOverviewSource(
      `#${leadItem.number} ${leadItem.title}`,
      leadItem.question || leadItem.summary
    )
  } else if (leadRow) {
    sourceSummary = formatBotOverviewSource(leadRow.title, leadRow.question || leadRow.summary)
  } else if (dotStatus === 'needs_you') {
    sourceSummary = t('minimalSidebar.workingBackgroundNeedsYouTitle', 'Background task needs you')
  } else if (dotStatus === 'failed') {
    sourceSummary =
      (bot.fallbackFailedWorkers?.length ?? 0) > 0
        ? t('minimalSidebar.workingBackgroundFailedWorkerTitle', 'Background worker failed')
        : t('minimalSidebar.workingBackgroundFailedTitle', 'Background task failed')
  } else if (dotStatus === 'working') {
    sourceSummary = t('minimalSidebar.workingBackgroundWorkingTitle', 'Background activity running')
  } else {
    sourceSummary = t('minimalSidebar.kindBotBackground', 'Bot background')
  }

  const topCount = botOverviewStatusCount(group)
  const statusLabel = minimalSidebarStatusAccessibleLabel({ status: dotStatus }, t)
  const countPrefix =
    topCount > 0
      ? t('minimalSidebar.botOverviewCount', '{{count}} {{status}}', {
          count: topCount,
          status: statusLabel
        })
      : ''
  return [countPrefix, sourceSummary].filter(Boolean).join(' · ')
}
