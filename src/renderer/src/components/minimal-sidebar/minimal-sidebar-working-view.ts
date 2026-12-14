import { parseExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import { statusPriority } from './minimal-sidebar-model'
import { minimalSidebarRowSettlementKey } from './minimal-sidebar-row-classification'
import { matchesMinimalSidebarQuery } from './minimal-sidebar-search'
import { resolveRemainingBotFallbackFailures } from './minimal-sidebar-settled-failure-credit'
import type {
  MinimalSidebarAttributedItem,
  MinimalSidebarBotGroup,
  MinimalSidebarBotSummary,
  MinimalSidebarFallbackFailedWorker,
  MinimalSidebarRow,
  MinimalSidebarStatus
} from './minimal-sidebar-types'

const WORKING_STATUSES = ['needs_you', 'failed', 'working'] as const
export type MinimalSidebarWorkingStatus = (typeof WORKING_STATUSES)[number]

type WorkingSignal = {
  readonly status: MinimalSidebarWorkingStatus
  readonly lastActivityAt: number
}

type BackgroundSource =
  | { readonly kind: 'unassigned_item'; readonly item: MinimalSidebarAttributedItem }
  | { readonly kind: 'failed_worker'; readonly worker: MinimalSidebarFallbackFailedWorker }
  | { readonly kind: 'bot_status' }

export type MinimalSidebarWorkingBackground = WorkingSignal & {
  readonly kind: 'background'
  readonly id: string
  readonly bot: MinimalSidebarBotSummary
  readonly source: BackgroundSource
}

export type MinimalSidebarWorkingEntry =
  | (WorkingSignal & {
      readonly kind: 'conversation'
      readonly id: string
      readonly row: MinimalSidebarRow
    })
  | MinimalSidebarWorkingBackground

export type MinimalSidebarWorkingView = {
  readonly totalCount: number
  readonly matchedCount: number
  readonly badgeStatus: MinimalSidebarWorkingStatus | null
  readonly sections: readonly {
    readonly status: MinimalSidebarWorkingStatus
    readonly entries: readonly MinimalSidebarWorkingEntry[]
  }[]
}

function isWorkingStatus(status: MinimalSidebarStatus): status is MinimalSidebarWorkingStatus {
  return status === 'needs_you' || status === 'failed' || status === 'working'
}

function workingEntryKey(entry: MinimalSidebarWorkingEntry): string {
  return entry.kind === 'conversation' ? minimalSidebarRowSettlementKey(entry.row) : entry.id
}

function collectCoveredWorktrees(
  rows: readonly MinimalSidebarRow[],
  coveredWorktrees: Set<string>
): void {
  for (const { target } of rows) {
    if (target.kind === 'session') {
      coveredWorktrees.add(composeWorktreeHostIdentity(target.hostId, target.worktreeId))
    } else if (target.kind === 'chat') {
      for (const worker of target.chat.running) {
        if (worker.worktreeId) {
          const host = parseExecutionHostId(worker.hostId ?? '')?.id ?? target.bot.hostId
          coveredWorktrees.add(composeWorktreeHostIdentity(host, worker.worktreeId))
        }
      }
      if (target.chat.run?.worktreeId) {
        coveredWorktrees.add(
          composeWorktreeHostIdentity(target.bot.hostId, target.chat.run.worktreeId)
        )
      }
    }
  }
}

function pickBackgroundEntry(
  group: MinimalSidebarBotGroup,
  scopedRows: readonly MinimalSidebarRow[],
  coveredWorktrees: ReadonlySet<string>
): MinimalSidebarWorkingBackground | null {
  const { bot } = group
  if (bot.paused ?? bot.bot.paused) {
    return null
  }
  const coveredItems = new Set<string>()
  // A conversation's higher-priority state can already account for a lower-priority count.
  let coveredPriority = 0
  for (const row of [...group.rows, ...scopedRows]) {
    coveredPriority = Math.max(coveredPriority, statusPriority(row.status))
    for (const item of row.attributedItems ?? []) {
      coveredItems.add(item.uid)
    }
  }

  for (const status of WORKING_STATUSES) {
    const item = group.unassignedItems
      ?.filter((entry) => entry.status === status && !coveredItems.has(entry.uid))
      .sort((a, b) => b.lastActivityAt - a.lastActivityAt || a.uid.localeCompare(b.uid))[0]
    const remainingFailures =
      status === 'failed' && group.counts.failed > 0
        ? resolveRemainingBotFallbackFailures(bot, group.settledFailureCredits ?? [])
        : null
    const worker = remainingFailures?.uncoveredWorkers
      .filter((entry) => !coveredWorktrees.has(entry.worktreeIdentity))
      .sort(
        (a, b) =>
          b.lastActivityAt - a.lastActivityAt ||
          a.worktreeIdentity.localeCompare(b.worktreeIdentity)
      )[0]
    const fallbackCount =
      status === 'failed'
        ? (remainingFailures?.extra ?? 0)
        : group.counts[status === 'needs_you' ? 'needsYou' : 'working']
    const source: BackgroundSource | null = item
      ? { kind: 'unassigned_item', item }
      : worker
        ? { kind: 'failed_worker', worker }
        : fallbackCount > 0 && statusPriority(status) > coveredPriority
          ? { kind: 'bot_status' }
          : null
    if (source) {
      return {
        kind: 'background',
        id: `working-background:${bot.botKey}`,
        bot,
        source,
        status,
        lastActivityAt: item?.lastActivityAt ?? worker?.lastActivityAt ?? group.lastActivityAt
      }
    }
  }
  return null
}

function matchesWorkingEntry(entry: MinimalSidebarWorkingEntry, query: string): boolean {
  if (entry.kind === 'conversation') {
    return matchesMinimalSidebarQuery(entry.row, query)
  }
  const { bot, source } = entry
  const item = source.kind === 'unassigned_item' ? source.item : undefined
  return matchesMinimalSidebarQuery(
    {
      id: entry.id,
      kind: 'bot_home',
      botKey: bot.botKey,
      botName: bot.name,
      title: item?.title ?? bot.name,
      summary: item?.summary ?? '',
      question: item?.question,
      attributedItems: item ? [item] : undefined,
      hostId: bot.hostId,
      hostLabel: bot.hostLabel,
      status: entry.status,
      lastActivityAt: entry.lastActivityAt,
      repoName: '',
      branch: '',
      path: bot.homePath ?? '',
      selected: false,
      unread: false,
      target: { kind: 'bot_home', bot: bot.bot }
    },
    query
  )
}

export function buildMinimalSidebarWorkingView(input: {
  readonly projectTree: { readonly allScopedActiveRows: readonly MinimalSidebarRow[] }
  readonly baselineBotView: { readonly groups: readonly MinimalSidebarBotGroup[] }
  readonly query: string
}): MinimalSidebarWorkingView {
  const buckets: Record<MinimalSidebarWorkingStatus, MinimalSidebarWorkingEntry[]> = {
    needs_you: [],
    failed: [],
    working: []
  }
  const coveredWorktrees = new Set<string>()
  const scopedRowsByBotKey = new Map<string, MinimalSidebarRow[]>()
  const { allScopedActiveRows } = input.projectTree
  collectCoveredWorktrees(allScopedActiveRows, coveredWorktrees)
  for (const row of allScopedActiveRows) {
    if (row.botKey) {
      const rows = scopedRowsByBotKey.get(row.botKey) ?? []
      rows.push(row)
      scopedRowsByBotKey.set(row.botKey, rows)
    }
    if (isWorkingStatus(row.status)) {
      buckets[row.status].push({
        kind: 'conversation',
        id: row.id,
        row,
        status: row.status,
        lastActivityAt: row.lastActivityAt
      })
    }
  }
  for (const group of input.baselineBotView.groups) {
    const entry = pickBackgroundEntry(
      group,
      scopedRowsByBotKey.get(group.bot.botKey) ?? [],
      coveredWorktrees
    )
    if (entry) {
      buckets[entry.status].push(entry)
    }
  }

  const query = input.query.trim()
  let totalCount = 0
  let matchedCount = 0
  let badgeStatus: MinimalSidebarWorkingStatus | null = null
  const sections: MinimalSidebarWorkingView['sections'][number][] = []
  for (const status of WORKING_STATUSES) {
    const entries = buckets[status]
    if (entries.length === 0) {
      continue
    }
    totalCount += entries.length
    badgeStatus ??= status
    const matches = query ? entries.filter((entry) => matchesWorkingEntry(entry, query)) : entries
    if (matches.length > 0) {
      matches.sort(
        (a, b) =>
          b.lastActivityAt - a.lastActivityAt ||
          workingEntryKey(a).localeCompare(workingEntryKey(b))
      )
      sections.push({ status, entries: matches })
      matchedCount += matches.length
    }
  }
  return { totalCount, matchedCount, badgeStatus, sections }
}
