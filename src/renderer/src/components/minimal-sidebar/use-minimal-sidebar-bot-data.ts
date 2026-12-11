import { useMemo, useSyncExternalStore } from 'react'
import { useAppStore } from '@/store/index'
import { useHostScopedWorktreeActivityStatuses } from '@/components/sidebar/workspace-card/activity/use-worktree-activity-statuses'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import {
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { LineageChildRef } from '../../../../shared/sidebar-list/row-types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../shared/worktree/types'
import {
  buildBotSummaries,
  buildHostScopedBotPreviewFacts,
  buildWorktreeActivityMap,
  createBotWorktreeFailedAtSelector
} from './minimal-sidebar-bot-summaries'
import { resolveWorktreeHostId, type MinimalSidebarRepoIndex } from './minimal-sidebar-devices'
import {
  resolveBotProjectBindings,
  type MinimalSidebarBotProjectBinding,
  type MinimalSidebarProjectDescriptor,
  type MinimalSidebarWorktreeProjectInfo
} from './minimal-sidebar-project-catalog'
import {
  assembleBotConversationRows,
  type MinimalSidebarActiveSelection,
  type MinimalSidebarRowLabels
} from './minimal-sidebar-rows'
import type { MinimalSidebarLiveBotSnapshot } from './MinimalSidebarBotSubscriptions'
import { useMinimalSidebarBotPaneEntries } from './use-minimal-sidebar-bot-pane-entries'
import { useMinimalSidebarBotWorkers } from './use-minimal-sidebar-bot-workers'
import type {
  MinimalSidebarAttributedItem,
  MinimalSidebarBotSummary,
  MinimalSidebarRow
} from './minimal-sidebar-types'

const noopUnsubscribe = (): (() => void) => () => {}
const getAppStoreState = () => useAppStore.getState()
const subscribeAppStore = (listener: () => void) => useAppStore.subscribe(listener)

export function useMinimalSidebarBotData(input: {
  readonly orderedBots: readonly Bot[]
  readonly botHomes: readonly FolderWorkspace[]
  readonly allWorktrees: readonly Worktree[]
  readonly catalog: readonly MinimalSidebarProjectDescriptor[]
  readonly projectInfoByWorktreeIdentity: ReadonlyMap<string, MinimalSidebarWorktreeProjectInfo>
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
  readonly unassignedItemsByBotKey: ReadonlyMap<string, readonly MinimalSidebarAttributedItem[]>
  readonly boundProjectKeysByBotKey: ReadonlyMap<string, readonly string[]>
  readonly botProjectBindingsByBotKey: ReadonlyMap<string, MinimalSidebarBotProjectBinding>
  readonly botWorkerWorktreeIdentities: ReadonlySet<string>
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
  const botPaneSnapshot = useMinimalSidebarBotPaneEntries(
    input.orderedBots,
    input.liveBotData.chatsByBotKey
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
  const getFailedAt = useMemo(() => {
    const select = createBotWorktreeFailedAtSelector(botStatusRefs)
    return () => select(getAppStoreState())
  }, [botStatusRefs])
  const failedAtByWorktreeIdentity = useSyncExternalStore(
    botStatusRefs.length > 0 ? subscribeAppStore : noopUnsubscribe,
    getFailedAt,
    getFailedAt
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

  const previewByBotKey = useMemo(
    () =>
      buildHostScopedBotPreviewFacts({
        pairs: botWorkers.pairs,
        statusWorkersByHome: botWorkers.statusWorkersByHome,
        statusByWorktreeIdentity,
        repoIndex: input.repoIndex,
        activityAtByWorktreeIdentity,
        failedAtByWorktreeIdentity
      }),
    [
      botWorkers.pairs,
      botWorkers.statusWorkersByHome,
      statusByWorktreeIdentity,
      input.repoIndex,
      activityAtByWorktreeIdentity,
      failedAtByWorktreeIdentity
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
        activityAtByWorktreeIdentity,
        agentEntryByPaneKey: botPaneSnapshot.agentEntryByPaneKey,
        siblingChatHomeKeys: botPaneSnapshot.siblingChatHomeKeys,
        now: input.now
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
      activityAtByWorktreeIdentity,
      botPaneSnapshot.agentEntryByPaneKey,
      botPaneSnapshot.siblingChatHomeKeys,
      input.now
    ]
  )

  const { botRows, unassignedItemsByBotKey } = useMemo(() => {
    const unassignedOut = new Map<string, readonly MinimalSidebarAttributedItem[]>()
    const rows = assembleBotConversationRows({
      bots,
      homeByBotKey: botWorkers.homeByBotKey,
      itemsByBotKey: botWorkers.itemsByBotKey,
      liveItemBotKeys: input.liveBotData.liveItemBotKeys,
      botSeenCursorByBotKey: botWorkers.botSeenCursorByBotKey,
      botItemActivityMarks,
      chatsByBotKey: input.liveBotData.chatsByBotKey,
      liveChatBotKeys: input.liveBotData.liveChatBotKeys,
      agentEntryByPaneKey: botPaneSnapshot.agentEntryByPaneKey,
      unassignedItemsOut: unassignedOut,
      active: input.activeSelection,
      labels: input.labels,
      now: input.now
    })
    return { botRows: rows, unassignedItemsByBotKey: unassignedOut }
  }, [
    bots,
    botWorkers.homeByBotKey,
    botWorkers.itemsByBotKey,
    input.liveBotData.liveItemBotKeys,
    botWorkers.botSeenCursorByBotKey,
    botItemActivityMarks,
    input.liveBotData.chatsByBotKey,
    input.liveBotData.liveChatBotKeys,
    botPaneSnapshot.agentEntryByPaneKey,
    input.activeSelection,
    input.labels,
    input.now
  ])

  const botWorkerWorktreeIdentities = useMemo<ReadonlySet<string>>(() => {
    const set = new Set<string>()
    for (const workers of botWorkers.workersByHome) {
      for (const worker of workers) {
        const hostId = resolveWorktreeHostId(worker, input.repoIndex)
        set.add(composeWorktreeHostIdentity(hostId, worker.id))
      }
    }
    for (const bot of input.orderedBots) {
      for (const handed of bot.handedPairedWorkspaces ?? []) {
        set.add(
          composeWorktreeHostIdentity(
            toRuntimeExecutionHostId(handed.environmentId),
            handed.worktreeId
          )
        )
      }
    }
    return set
  }, [botWorkers.workersByHome, input.orderedBots, input.repoIndex])

  const { boundProjectKeysByBotKey, botProjectBindingsByBotKey } = useMemo(() => {
    const workersByBotKey = new Map<string, readonly Worktree[]>()
    botWorkers.pairs.forEach(({ bot }, index) => {
      workersByBotKey.set(botRefKey(bot), botWorkers.workersByHome[index] ?? [])
    })
    const keysMap = new Map<string, readonly string[]>()
    const bindingsMap = new Map<string, MinimalSidebarBotProjectBinding>()
    for (const bot of bots) {
      const binding = resolveBotProjectBindings({
        bot,
        home: botWorkers.homeByBotKey.get(bot.botKey),
        workerWorktrees: workersByBotKey.get(bot.botKey) ?? [],
        workspaceChats: input.liveBotData.workspaceChatsByBotKey.get(bot.botKey),
        catalog: input.catalog,
        projectInfoByWorktreeIdentity: input.projectInfoByWorktreeIdentity,
        storeProjects,
        projectHostSetups,
        repoIndex: input.repoIndex
      })
      if (binding.allBoundProjectKeys.length > 0) {
        keysMap.set(bot.botKey, binding.allBoundProjectKeys)
        bindingsMap.set(bot.botKey, binding)
      }
    }
    return { boundProjectKeysByBotKey: keysMap, botProjectBindingsByBotKey: bindingsMap }
  }, [
    bots,
    botWorkers.homeByBotKey,
    botWorkers.pairs,
    botWorkers.workersByHome,
    input.liveBotData.workspaceChatsByBotKey,
    input.catalog,
    input.projectInfoByWorktreeIdentity,
    storeProjects,
    projectHostSetups,
    input.repoIndex
  ])

  return {
    bots,
    botRows,
    unassignedItemsByBotKey,
    boundProjectKeysByBotKey,
    botProjectBindingsByBotKey,
    botWorkerWorktreeIdentities
  }
}
