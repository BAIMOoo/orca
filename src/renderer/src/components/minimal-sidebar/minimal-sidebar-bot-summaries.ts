import { botRefKey } from '@/lib/bot-hosts'
import {
  selectActivityStampsFor,
  selectWorkspaceLastActivityAt,
  type WorkspaceActivityStampSlots
} from '@/store/slices/worktrees/session/workspace-activity-stamps'
import type { BotHomeWorkersEntry } from '@/components/bots/use-bot-sidebar-arrangement'
import type { Bot } from '../../../../shared/bot-types'
import type { BotPreviewFacts } from '../../../../shared/bots/bot-collapsed-preview'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { getWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../shared/worktree/types'
import { resolveDeviceLabel } from './minimal-sidebar-devices'
import { mapWorktreeStatusToMinimal } from './minimal-sidebar-model'
import type { MinimalSidebarActiveSelection } from './minimal-sidebar-rows'
import type { MinimalSidebarBotSummary } from './minimal-sidebar-types'

export function buildBotSummaries(input: {
  readonly orderedBots: readonly Bot[]
  readonly botMetaSnapshot: string
  readonly previewByBotKey: ReadonlyMap<string, BotPreviewFacts>
  readonly activeSelection: MinimalSidebarActiveSelection
  readonly hostLabels: ReadonlyMap<ExecutionHostId, string>
  readonly localDeviceLabel: string
  readonly offlineHostIds: ReadonlySet<ExecutionHostId>
}): readonly MinimalSidebarBotSummary[] {
  const parsedMeta = input.botMetaSnapshot ? input.botMetaSnapshot.split('|') : []
  return input.orderedBots.map((bot, index) => {
    const botKey = botRefKey(bot)
    const [downFlag = '0', needsRaw = '0'] = (parsedMeta[index] ?? '').split(':')
    const fact = input.previewByBotKey.get(botKey)
    return {
      botKey,
      bot,
      name: bot.name,
      hostId: bot.hostId,
      hostLabel: resolveDeviceLabel(bot.hostId, input.hostLabels, input.localDeviceLabel),
      offline: downFlag === '1' || input.offlineHostIds.has(bot.hostId),
      sidebarIndex: index,
      listedNeedsOwner: Number.parseInt(needsRaw, 10) || 0,
      fallbackStatus: fact ? mapWorktreeStatusToMinimal(fact.status, fact.unread) : 'idle',
      fallbackUnread: fact?.unread ?? false,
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
  homeWorkerEntries: readonly BotHomeWorkersEntry[]
): ReadonlyMap<string, MinimalSidebarBotSummary> {
  const botByKey = new Map(bots.map((entry) => [entry.botKey, entry]))
  const map = new Map<string, MinimalSidebarBotSummary>()
  pairs.forEach(({ bot }, index) => {
    const summary = botByKey.get(botRefKey(bot))
    homeWorkerEntries[index]?.workers.forEach((worker) => {
      if (summary) {
        map.set(getWorktreeHostIdentity(worker), summary)
      }
    })
  })
  return map
}

export function buildWorktreeActivityMap(
  allWorktrees: readonly Worktree[],
  pairs: readonly { bot: Bot; home: FolderWorkspace }[],
  stamps: WorkspaceActivityStampSlots
): ReadonlyMap<string, number> {
  const map = new Map<string, number>()
  for (const wt of allWorktrees) {
    const id = getWorktreeHostIdentity({ id: wt.id, hostId: wt.hostId ?? LOCAL_EXECUTION_HOST_ID })
    map.set(id, selectWorkspaceLastActivityAt(selectActivityStampsFor(stamps, wt.id), wt, id))
  }
  for (const { bot, home } of pairs) {
    const id = getWorktreeHostIdentity({ id: folderWorkspaceKey(home.id), hostId: bot.hostId })
    map.set(id, selectWorkspaceLastActivityAt(stamps.folderActivityStamps, home, id))
  }
  return map
}
