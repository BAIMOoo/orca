import { botRefKey } from '@/lib/bot-hosts'
import {
  selectActivityStampsFor,
  selectWorkspaceLastActivityAt,
  type WorkspaceActivityStampSlots
} from '@/store/slices/worktrees/session/workspace-activity-stamps'
import type { Bot } from '../../../../shared/bot-types'
import {
  botPreviewFacts,
  type BotPreviewFacts
} from '../../../../shared/bots/bot-collapsed-preview'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { WorktreeStatus } from '../../../../shared/worktree/row-display/worktree-status-rollup'
import type { Worktree } from '../../../../shared/worktree/types'
import {
  resolveDeviceLabel,
  resolveWorktreeHostId,
  type MinimalSidebarRepoIndex
} from './minimal-sidebar-devices'
import { mapWorktreeStatusToMinimal, maxMinimalStatus } from './minimal-sidebar-model'
import type { MinimalSidebarActiveSelection } from './minimal-sidebar-rows'
import type { MinimalSidebarBotSummary } from './minimal-sidebar-types'

export type MinimalSidebarBotPreviewFacts = BotPreviewFacts & {
  readonly ownStatus: WorktreeStatus
}

export function buildHostScopedBotPreviewFacts(input: {
  readonly pairs: readonly { readonly bot: Bot; readonly home: FolderWorkspace }[]
  readonly statusWorkersByHome: readonly (readonly Worktree[])[]
  readonly statusByWorktreeIdentity: ReadonlyMap<string, WorktreeStatus>
  readonly repoIndex: MinimalSidebarRepoIndex
}): ReadonlyMap<string, MinimalSidebarBotPreviewFacts> {
  const map = new Map<string, MinimalSidebarBotPreviewFacts>()
  input.pairs.forEach(({ bot, home }, index) => {
    const homeIdentity = composeWorktreeHostIdentity(bot.hostId, folderWorkspaceKey(home.id))
    const own = input.statusByWorktreeIdentity.get(homeIdentity) ?? 'inactive'
    const workers = input.statusWorkersByHome[index] ?? []
    const workerStatuses = workers.map((worker) => {
      const hostId = resolveWorktreeHostId(worker, input.repoIndex)
      return (
        input.statusByWorktreeIdentity.get(composeWorktreeHostIdentity(hostId, worker.id)) ??
        'inactive'
      )
    })
    map.set(botRefKey(bot), {
      ...botPreviewFacts({
        own,
        workspaces: workerStatuses,
        homeUnread: home.isUnread,
        paused: bot.paused
      }),
      ownStatus: own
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
}): readonly MinimalSidebarBotSummary[] {
  const parsedMeta = input.botMetaSnapshot ? input.botMetaSnapshot.split('|') : []
  return input.orderedBots.map((bot, index) => {
    const botKey = botRefKey(bot)
    const [downFlag = '0', needsRaw = '0', askFlag = '0'] = (parsedMeta[index] ?? '').split(':')
    const paused = Boolean(bot.paused)
    const fact = input.previewByBotKey.get(botKey)
    const baseStatus = fact ? mapWorktreeStatusToMinimal(fact.status, fact.unread) : 'idle'
    const fallbackStatus = paused
      ? 'idle'
      : askFlag === '1'
        ? maxMinimalStatus(baseStatus, 'needs_you')
        : baseStatus
    // Keep Bot Home row scoped to the bot's own Home session so child worker prompts are not double-counted.
    const ownBaseStatus = fact ? mapWorktreeStatusToMinimal(fact.ownStatus, fact.unread) : 'idle'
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
      offline: downFlag === '1' || input.offlineHostIds.has(bot.hostId),
      paused,
      lastActivityAt: homeActivityAt,
      sidebarIndex: index,
      listedNeedsOwner: paused ? 0 : Number.parseInt(needsRaw, 10) || 0,
      fallbackStatus,
      homeStatus,
      // Only treat Home unread as a completion signal when a turn actually completed (no fake green on inactive — A2).
      fallbackUnread: paused
        ? false
        : Boolean(fact?.unread && (fact.ownStatus === 'done' || fact.status === 'done')),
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
