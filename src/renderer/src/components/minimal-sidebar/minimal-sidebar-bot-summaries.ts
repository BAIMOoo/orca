import { getSharedWorktreeAgentRowsSelector } from '@/components/sidebar/workspace-card/activity/worktree-agent-rows-projection'
import { botRefKey } from '@/lib/bot-hosts'
import type { AppState } from '@/store/types'
import {
  selectActivityStampsFor,
  selectWorkspaceLastActivityAt,
  type WorkspaceActivityStampSlots
} from '@/store/slices/worktrees/session/workspace-activity-stamps'
import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import { agentVerdictDisplayMark } from '../../../../shared/agent-status/lifecycle/agent-main-agent-verdict'
import type { Bot } from '../../../../shared/bot-types'
import {
  botPreviewFacts,
  type BotPreviewFacts
} from '../../../../shared/bots/bot-collapsed-preview'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { LineageChildRef } from '../../../../shared/sidebar-list/row-types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { WorktreeStatus } from '../../../../shared/worktree/row-display/worktree-status-rollup'
import type { Worktree } from '../../../../shared/worktree/types'
import {
  resolveDeviceLabel,
  resolveWorktreeHostId,
  type MinimalSidebarRepoIndex
} from './minimal-sidebar-devices'
import {
  highestStatus,
  mapAgentEntryToMinimalStatus,
  mapWorktreeStatusToMinimal,
  maxMinimalStatus
} from './minimal-sidebar-model'
import type { MinimalSidebarActiveSelection } from './minimal-sidebar-rows'
import type {
  MinimalSidebarBotSummary,
  MinimalSidebarFallbackFailedWorker,
  MinimalSidebarStatus
} from './minimal-sidebar-types'

export type MinimalSidebarBotPreviewFacts = BotPreviewFacts & {
  readonly ownStatus: WorktreeStatus
  readonly rollupMinimalStatus: MinimalSidebarStatus
  readonly workerCounts?: {
    readonly needsYou: number
    readonly failed: number
    readonly working: number
  }
  readonly failedWorkers?: readonly MinimalSidebarFallbackFailedWorker[]
  readonly homeFailedAt?: number
}

/** Reads each Bot Home/worker worktree's latest failed pane `stateStartedAt` without whole-map walks (B17). */
export function createBotWorktreeFailedAtSelector(refs: readonly LineageChildRef[]) {
  let previous: ReadonlyMap<string, number> = new Map()
  return (state: AppState): ReadonlyMap<string, number> => {
    const next = new Map<string, number>()
    for (const ref of refs) {
      let maxFailedAt = 0
      const rows = getSharedWorktreeAgentRowsSelector(ref.id, ref.hostId)(state)
      for (const { entry, state: rowState } of rows) {
        if (
          rowState === entry.state &&
          !entry.sessionBoundary &&
          !entry.restoredUnconfirmed &&
          agentVerdictDisplayMark(entry) === 'failed'
        ) {
          maxFailedAt = Math.max(
            maxFailedAt,
            entry.stateStartedAt || 0,
            entry.mainAgent?.stateStartedAt || 0,
            entry.turnEndedAt || 0
          )
        }
      }
      if (maxFailedAt > 0) {
        next.set(composeWorktreeHostIdentity(ref.hostId, ref.id), maxFailedAt)
      }
    }
    if (next.size !== previous.size || [...next].some(([k, v]) => previous.get(k) !== v)) {
      previous = next
    }
    return previous
  }
}

export function buildHostScopedBotPreviewFacts(input: {
  readonly pairs: readonly { readonly bot: Bot; readonly home: FolderWorkspace }[]
  readonly statusWorkersByHome: readonly (readonly Worktree[])[]
  readonly statusByWorktreeIdentity: ReadonlyMap<string, WorktreeStatus>
  readonly repoIndex: MinimalSidebarRepoIndex
  readonly activityAtByWorktreeIdentity?: ReadonlyMap<string, number>
  readonly failedAtByWorktreeIdentity?: ReadonlyMap<string, number>
}): ReadonlyMap<string, MinimalSidebarBotPreviewFacts> {
  const map = new Map<string, MinimalSidebarBotPreviewFacts>()
  input.pairs.forEach(({ bot, home }, index) => {
    const homeIdentity = composeWorktreeHostIdentity(bot.hostId, folderWorkspaceKey(home.id))
    const own = input.statusByWorktreeIdentity.get(homeIdentity) ?? 'inactive'
    const workers = input.statusWorkersByHome[index] ?? []
    const workerEntries = workers.map((worker) => {
      const hostId = resolveWorktreeHostId(worker, input.repoIndex)
      const worktreeIdentity = composeWorktreeHostIdentity(hostId, worker.id)
      const worktreeStatus = input.statusByWorktreeIdentity.get(worktreeIdentity) ?? 'inactive'
      return {
        worker,
        worktreeIdentity,
        worktreeStatus,
        minimalStatus: mapWorktreeStatusToMinimal(worktreeStatus, false)
      }
    })
    const preview = botPreviewFacts({
      own,
      workspaces: workerEntries.map((entry) => entry.worktreeStatus),
      homeUnread: home.isUnread,
      paused: bot.paused
    })
    // Compute Bot-level fallback across Home + every worker with the unified 5-state comparator so worker `failed` is never dropped (B17).
    let workerNeedsYou = 0
    let workerFailed = 0
    let workerWorking = 0
    const failedWorkers: MinimalSidebarFallbackFailedWorker[] = []
    if (!bot.paused) {
      for (const entry of workerEntries) {
        if (entry.minimalStatus === 'needs_you') {
          workerNeedsYou += 1
        } else if (entry.minimalStatus === 'failed') {
          workerFailed += 1
          failedWorkers.push({
            worktreeIdentity: entry.worktreeIdentity,
            worktreeId: entry.worker.id,
            lastActivityAt: Math.max(
              input.activityAtByWorktreeIdentity?.get(entry.worktreeIdentity) ??
                (entry.worker.lastActivityAt || 0),
              input.failedAtByWorktreeIdentity?.get(entry.worktreeIdentity) ?? 0
            )
          })
        } else if (entry.minimalStatus === 'working') {
          workerWorking += 1
        }
      }
    }
    const rollupMinimalStatus: MinimalSidebarStatus = bot.paused
      ? 'idle'
      : highestStatus([
          mapWorktreeStatusToMinimal(own, preview.unread),
          ...workerEntries.map((entry) => entry.minimalStatus)
        ])
    const homeFailedAt = bot.paused ? 0 : (input.failedAtByWorktreeIdentity?.get(homeIdentity) ?? 0)
    map.set(botRefKey(bot), {
      ...preview,
      ownStatus: own,
      rollupMinimalStatus,
      workerCounts: {
        needsYou: workerNeedsYou,
        failed: workerFailed,
        working: workerWorking
      },
      ...(failedWorkers.length > 0 ? { failedWorkers } : {}),
      ...(homeFailedAt > 0 ? { homeFailedAt } : {})
    })
  })
  return map
}

export function buildBotSummaries(input: {
  readonly orderedBots: readonly Bot[]
  readonly botMetaSnapshot: string
  readonly previewByBotKey: ReadonlyMap<string, MinimalSidebarBotPreviewFacts>
  readonly activeSelection: MinimalSidebarActiveSelection
  readonly hostLabels: ReadonlyMap<ExecutionHostId, string>
  readonly localDeviceLabel: string
  readonly deviceAliases?: Readonly<Record<string, string>>
  readonly offlineHostIds: ReadonlySet<ExecutionHostId>
  readonly homeByBotKey?: ReadonlyMap<string, FolderWorkspace>
  readonly activityAtByWorktreeIdentity?: ReadonlyMap<string, number>
  readonly agentEntryByPaneKey?: ReadonlyMap<string, AgentStatusEntry>
  readonly siblingChatHomeKeys?: ReadonlySet<string>
  readonly now?: number
}): readonly MinimalSidebarBotSummary[] {
  const parsedMeta = input.botMetaSnapshot ? input.botMetaSnapshot.split('|') : []
  return input.orderedBots.map((bot, index) => {
    const botKey = botRefKey(bot)
    const [downFlag = '0', needsRaw = '0', askFlag = '0'] = (parsedMeta[index] ?? '').split(':')
    const paused = Boolean(bot.paused)
    const fact = input.previewByBotKey.get(botKey)
    const baseStatus = fact
      ? (fact.rollupMinimalStatus ?? mapWorktreeStatusToMinimal(fact.status, fact.unread))
      : 'idle'
    const fallbackStatus = paused
      ? 'idle'
      : askFlag === '1'
        ? maxMinimalStatus(baseStatus, 'needs_you')
        : baseStatus
    // Scope folded Home Chat status to Home's own pane when available (or avoid folder rollup bleed when sibling Topics are open — B14).
    const homeEntry = bot.chatSessionId
      ? input.agentEntryByPaneKey?.get(chatPaneKey(bot.chatSessionId))
      : undefined
    const hasSiblingChats = Boolean(input.siblingChatHomeKeys?.has(botKey))
    const homeUnread = Boolean(fact?.unread)
    const ownStatus = homeEntry
      ? mapAgentEntryToMinimalStatus(homeEntry, homeUnread, input.now)
      : hasSiblingChats
        ? 'idle'
        : fact
          ? mapWorktreeStatusToMinimal(fact.ownStatus, fact.unread)
          : 'idle'
    const ownBaseStatus = ownStatus === 'done_unread' && !homeUnread ? 'idle' : ownStatus
    const homeStatus = paused
      ? 'idle'
      : askFlag === '1'
        ? maxMinimalStatus(ownBaseStatus, 'needs_you')
        : ownBaseStatus
    const home = input.homeByBotKey?.get(botKey)
    const homeActivityAt = home
      ? (input.activityAtByWorktreeIdentity?.get(
          composeWorktreeHostIdentity(bot.hostId, folderWorkspaceKey(home.id))
        ) ?? home.lastActivityAt)
      : (bot.createdAt ?? 0)
    return {
      botKey,
      bot,
      name: bot.name,
      hostId: bot.hostId,
      hostLabel: resolveDeviceLabel(
        bot.hostId,
        input.hostLabels,
        input.localDeviceLabel,
        input.deviceAliases
      ),
      ...(home?.folderPath ? { homePath: home.folderPath } : {}),
      offline: downFlag === '1' || input.offlineHostIds.has(bot.hostId),
      paused,
      lastActivityAt: homeActivityAt,
      sidebarIndex: index,
      listedNeedsOwner: paused ? 0 : Number.parseInt(needsRaw, 10) || 0,
      fallbackStatus,
      homeStatus,
      ...(fact?.workerCounts && !paused ? { fallbackWorkerCounts: fact.workerCounts } : {}),
      ...(fact?.failedWorkers && fact.failedWorkers.length > 0 && !paused
        ? { fallbackFailedWorkers: fact.failedWorkers }
        : {}),
      ...(fact?.homeFailedAt && fact.homeFailedAt > homeActivityAt && !paused
        ? { fallbackFailedLatestAt: fact.homeFailedAt }
        : {}),
      // Only treat Home unread as a completion signal when a turn actually completed (no fake green on inactive — A2).
      fallbackUnread:
        !paused &&
        homeUnread &&
        (ownBaseStatus === 'done_unread' || fact?.ownStatus === 'done' || fact?.status === 'done'),
      active:
        input.activeSelection.activeWorktreeId === folderWorkspaceKey(bot.folderWorkspaceId) &&
        (input.activeSelection.activeWorkspaceExecutionHostId === null ||
          input.activeSelection.activeWorkspaceExecutionHostId === bot.hostId)
    }
  })
}

export function indexBotsByWorktreeIdentity(
  bots: readonly MinimalSidebarBotSummary[],
  pairs: readonly { bot: Bot; home: FolderWorkspace }[],
  workersByHome: readonly (readonly Worktree[])[],
  repoIndex: MinimalSidebarRepoIndex
): ReadonlyMap<string, MinimalSidebarBotSummary> {
  const botByKey = new Map(bots.map((entry) => [entry.botKey, entry]))
  const map = new Map<string, MinimalSidebarBotSummary>()
  pairs.forEach(({ bot }, index) => {
    const summary = botByKey.get(botRefKey(bot))
    workersByHome[index]?.forEach((worker) => {
      if (summary) {
        const hostId = resolveWorktreeHostId(worker, repoIndex)
        map.set(composeWorktreeHostIdentity(hostId, worker.id), summary)
      }
    })
  })
  return map
}

export function buildWorktreeActivityMap(
  allWorktrees: readonly Worktree[],
  pairs: readonly { bot: Bot; home: FolderWorkspace }[],
  stamps: WorkspaceActivityStampSlots,
  repoIndex: MinimalSidebarRepoIndex
): ReadonlyMap<string, number> {
  const map = new Map<string, number>()
  for (const wt of allWorktrees) {
    const hostId = resolveWorktreeHostId(wt, repoIndex)
    const id = composeWorktreeHostIdentity(hostId, wt.id)
    map.set(id, selectWorkspaceLastActivityAt(selectActivityStampsFor(stamps, wt.id), wt, id))
  }
  for (const { bot, home } of pairs) {
    const id = composeWorktreeHostIdentity(bot.hostId, folderWorkspaceKey(home.id))
    map.set(id, selectWorkspaceLastActivityAt(stamps.folderActivityStamps, home, id))
  }
  return map
}
