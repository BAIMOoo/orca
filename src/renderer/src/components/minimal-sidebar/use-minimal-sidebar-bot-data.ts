import { useMemo } from 'react'
import { useAppStore } from '@/store/index'
import { useHostScopedWorktreeActivityStatuses } from '@/components/sidebar/workspace-card/activity/use-worktree-activity-statuses'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { LineageChildRef } from '../../../../shared/sidebar-list/row-types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../shared/worktree/types'
import {
  buildBotSummaries,
  buildHostScopedBotPreviewFacts,
  buildWorktreeActivityMap
} from './minimal-sidebar-bot-summaries'
import { resolveWorktreeHostId, type MinimalSidebarRepoIndex } from './minimal-sidebar-devices'
import {
  resolveBotBoundProjectKeys,
  type MinimalSidebarProjectDescriptor
} from './minimal-sidebar-project-catalog'
import {
  assembleBotConversationRows,
  type MinimalSidebarActiveSelection,
  type MinimalSidebarRowLabels
} from './minimal-sidebar-rows'
import type { MinimalSidebarLiveBotSnapshot } from './MinimalSidebarBotSubscriptions'
import { useMinimalSidebarBotWorkers } from './use-minimal-sidebar-bot-workers'
import type { MinimalSidebarBotSummary, MinimalSidebarRow } from './minimal-sidebar-types'

export function useMinimalSidebarBotData(input: {
  readonly orderedBots: readonly Bot[]
  readonly botHomes: readonly FolderWorkspace[]
  readonly allWorktrees: readonly Worktree[]
  readonly catalog: readonly MinimalSidebarProjectDescriptor[]
  readonly liveBotData: MinimalSidebarLiveBotSnapshot
  readonly repoIndex: MinimalSidebarRepoIndex
  readonly hostLabels: ReadonlyMap<ExecutionHostId, string>
  readonly offlineHostIds: ReadonlySet<ExecutionHostId>
  readonly deviceAliases: Readonly<Record<string, string>>
  readonly activeSelection: MinimalSidebarActiveSelection
  readonly labels: MinimalSidebarRowLabels
  readonly now: number
}): {
  readonly bots: readonly MinimalSidebarBotSummary[]
  readonly botRows: readonly MinimalSidebarRow[]
  readonly boundProjectKeysByBotKey: ReadonlyMap<string, readonly string[]>
} {
  const storeProjects = useAppStore((s) => s.projects)
  const projectHostSetups = useAppStore((s) => s.projectHostSetups)
  const worktreeActivityStamps = useAppStore((s) => s.worktreeActivityStamps)
  const folderActivityStamps = useAppStore((s) => s.folderActivityStamps)
  const botItemActivityMarks = useAppStore((s) => s.botItemActivityMarks)

  const botWorkers = useMinimalSidebarBotWorkers(
    input.orderedBots,
    input.botHomes,
    input.liveBotData.itemsByBotKey
  )

  const botStatusRefs = useMemo<readonly LineageChildRef[]>(() => {
    const refs: LineageChildRef[] = []
    const seen = new Set<string>()
    const add = (id: string, hostId: LineageChildRef['hostId']): void => {
      const key = composeWorktreeHostIdentity(hostId, id)
      if (!seen.has(key)) {
        seen.add(key)
        refs.push({ id, hostId })
      }
    }
    for (const { bot, home } of botWorkers.pairs) {
      add(folderWorkspaceKey(home.id), bot.hostId)
    }
    for (const workers of botWorkers.statusWorkersByHome) {
      for (const worker of workers) {
        add(worker.id, resolveWorktreeHostId(worker, input.repoIndex))
      }
    }
    return refs
  }, [botWorkers.pairs, botWorkers.statusWorkersByHome, input.repoIndex])

  const statusByWorktreeIdentity = useHostScopedWorktreeActivityStatuses(botStatusRefs)

  const previewByBotKey = useMemo(
    () =>
      buildHostScopedBotPreviewFacts({
        pairs: botWorkers.pairs,
        statusWorkersByHome: botWorkers.statusWorkersByHome,
        statusByWorktreeIdentity,
        repoIndex: input.repoIndex
      }),
    [botWorkers.pairs, botWorkers.statusWorkersByHome, statusByWorktreeIdentity, input.repoIndex]
  )

  const activityAtByWorktreeIdentity = useMemo(
    () =>
      buildWorktreeActivityMap(
        input.allWorktrees,
        botWorkers.pairs,
        { worktreeActivityStamps, folderActivityStamps },
        input.repoIndex
      ),
    [
      input.allWorktrees,
      botWorkers.pairs,
      worktreeActivityStamps,
      folderActivityStamps,
      input.repoIndex
    ]
  )

  const bots = useMemo(
    () =>
      buildBotSummaries({
        orderedBots: input.orderedBots,
        botMetaSnapshot: botWorkers.botMetaSnapshot,
        previewByBotKey,
        activeSelection: input.activeSelection,
        hostLabels: input.hostLabels,
        localDeviceLabel: input.labels.localDevice,
        deviceAliases: input.deviceAliases,
        offlineHostIds: input.offlineHostIds,
        homeByBotKey: botWorkers.homeByBotKey,
        activityAtByWorktreeIdentity
      }),
    [
      input.orderedBots,
      botWorkers.botMetaSnapshot,
      previewByBotKey,
      input.activeSelection,
      input.hostLabels,
      input.labels.localDevice,
      input.deviceAliases,
      input.offlineHostIds,
      botWorkers.homeByBotKey,
      activityAtByWorktreeIdentity
    ]
  )

  const botRows = useMemo(
    () =>
      assembleBotConversationRows({
        bots,
        homeByBotKey: botWorkers.homeByBotKey,
        itemsByBotKey: botWorkers.itemsByBotKey,
        liveItemBotKeys: input.liveBotData.liveItemBotKeys,
        botSeenCursorByBotKey: botWorkers.botSeenCursorByBotKey,
        botItemActivityMarks,
        chatsByBotKey: input.liveBotData.chatsByBotKey,
        liveChatBotKeys: input.liveBotData.liveChatBotKeys,
        active: input.activeSelection,
        labels: input.labels,
        now: input.now
      }),
    [
      bots,
      botWorkers.homeByBotKey,
      botWorkers.itemsByBotKey,
      input.liveBotData.liveItemBotKeys,
      botWorkers.botSeenCursorByBotKey,
      botItemActivityMarks,
      input.liveBotData.chatsByBotKey,
      input.liveBotData.liveChatBotKeys,
      input.activeSelection,
      input.labels,
      input.now
    ]
  )

  const boundProjectKeysByBotKey = useMemo(() => {
    const workersByBotKey = new Map<string, readonly Worktree[]>()
    botWorkers.pairs.forEach(({ bot }, index) => {
      workersByBotKey.set(botRefKey(bot), botWorkers.workersByHome[index] ?? [])
    })
    const map = new Map<string, readonly string[]>()
    for (const bot of bots) {
      const keys = resolveBotBoundProjectKeys({
        bot,
        home: botWorkers.homeByBotKey.get(bot.botKey),
        workerWorktrees: workersByBotKey.get(bot.botKey) ?? [],
        catalog: input.catalog,
        storeProjects,
        projectHostSetups,
        repoIndex: input.repoIndex
      })
      if (keys.length > 0) {
        map.set(bot.botKey, keys)
      }
    }
    return map
  }, [
    bots,
    botWorkers.homeByBotKey,
    botWorkers.pairs,
    botWorkers.workersByHome,
    input.catalog,
    storeProjects,
    projectHostSetups,
    input.repoIndex
  ])

  return { bots, botRows, boundProjectKeysByBotKey }
}
