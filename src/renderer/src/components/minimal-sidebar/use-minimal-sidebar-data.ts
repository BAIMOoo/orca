import { useMemo, useSyncExternalStore } from 'react'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import {
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { getIndexedAllWorktrees } from '@/store/slices/worktrees/listing/worktree-catalog-index'
import { useBots, useBotsEnabled, useBotHomeWorkspaces } from '@/lib/bot-catalog'
import { useNow } from '@/lib/window-activity/use-now'
import { useHostScopedWorktreeActivityStatuses } from '@/components/sidebar/workspace-card/activity/use-worktree-activity-statuses'
import { isHome, sortBotsBySidebarOrder } from '../../../../shared/bots/bot-homes'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { getFolderWorkspaceWorktree } from '../../../../shared/folder-workspaces/folder-workspace-worktree'
import type { LineageChildRef } from '../../../../shared/sidebar-list/row-types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { WorktreeStatus } from '../../../../shared/worktree/row-display/worktree-status-rollup'
import {
  buildBotSummaries,
  buildHostScopedBotPreviewFacts,
  buildWorktreeActivityMap,
  indexBotsByWorktreeIdentity
} from './minimal-sidebar-bot-summaries'
import {
  buildDeviceDescriptors,
  buildDevicePills,
  buildMinimalSidebarRepoIndex,
  resolveWorktreeHostId
} from './minimal-sidebar-devices'
import { assembleMinimalSidebarRows } from './minimal-sidebar-rows'
import { useMinimalSidebarBotWorkers } from './use-minimal-sidebar-bot-workers'
import {
  useMinimalSidebarActiveSelection,
  useMinimalSidebarChildWorktreeIdentities,
  useMinimalSidebarHostMeta,
  usePendingAgentPanesByWorktreeIdentity
} from './use-minimal-sidebar-hosts'
import type { MinimalSidebarLiveBotCache } from './MinimalSidebarBotSubscriptions'
import type {
  MinimalSidebarBotSummary,
  MinimalSidebarDevice,
  MinimalSidebarRow,
  MinimalSidebarSettlementMaps
} from './minimal-sidebar-types'

const EMPTY_GROUPS: readonly BotGroup[] = []

function needsPendingAgentPane(status: WorktreeStatus | undefined): boolean {
  return (
    status === 'permission' ||
    status === 'failed' ||
    status === 'interrupted' ||
    status === 'unconfirmed'
  )
}

export type MinimalSidebarData = {
  readonly bots: readonly MinimalSidebarBotSummary[]
  readonly rows: readonly MinimalSidebarRow[]
  readonly devices: readonly MinimalSidebarDevice[]
  readonly now: number
}

export function useMinimalSidebarData(
  liveCache: MinimalSidebarLiveBotCache,
  settlement?: MinimalSidebarSettlementMaps
): MinimalSidebarData {
  const t = useTranslate()
  const now = useNow(60_000)
  const botsEnabled = useBotsEnabled()
  const rawBots = useBots(botsEnabled)
  const orderedBots = useMemo(() => sortBotsBySidebarOrder(rawBots), [rawBots])
  const botHomes = useBotHomeWorkspaces(orderedBots, EMPTY_GROUPS)

  const worktreesByRepo = useAppStore(selectWorktreesByRepo)
  const folderWorkspaces = useAppStore(selectFolderWorkspaces)
  const repos = useAppStore((s) => s.repos)
  const runtimeEnvironments = useAppStore((s) => s.runtimeEnvironments)
  const worktreeActivityStamps = useAppStore((s) => s.worktreeActivityStamps)
  const folderActivityStamps = useAppStore((s) => s.folderActivityStamps)
  const botItemActivityMarks = useAppStore((s) => s.botItemActivityMarks)
  const activeSelection = useMinimalSidebarActiveSelection()
  const liveBotData = useSyncExternalStore(
    liveCache.subscribe,
    liveCache.getSnapshot,
    liveCache.getSnapshot
  )

  const repoIndex = useMemo(() => buildMinimalSidebarRepoIndex(repos), [repos])
  const botWorkers = useMinimalSidebarBotWorkers(orderedBots, botHomes, liveBotData.itemsByBotKey)

  const allWorktrees = useMemo(() => {
    const gitWorktrees = getIndexedAllWorktrees(worktreesByRepo)
    const nonHomeFolders = folderWorkspaces
      .filter((folder) => !isHome(folder, orderedBots))
      .map((folder) => getFolderWorkspaceWorktree(folder))
    return [...gitWorktrees, ...nonHomeFolders]
  }, [worktreesByRepo, folderWorkspaces, orderedBots])

  const statusRefs = useMemo<readonly LineageChildRef[]>(() => {
    const refs: LineageChildRef[] = []
    const seen = new Set<string>()
    const add = (id: string, hostId: LineageChildRef['hostId']): void => {
      const key = composeWorktreeHostIdentity(hostId, id)
      if (!seen.has(key)) {
        seen.add(key)
        refs.push({ id, hostId })
      }
    }
    for (const worktree of allWorktrees) {
      if (!worktree.isArchived) {
        add(worktree.id, resolveWorktreeHostId(worktree, repoIndex))
      }
    }
    for (const { bot, home } of botWorkers.pairs) {
      add(folderWorkspaceKey(home.id), bot.hostId)
    }
    for (const workers of botWorkers.statusWorkersByHome) {
      for (const worker of workers) {
        add(worker.id, resolveWorktreeHostId(worker, repoIndex))
      }
    }
    return refs
  }, [allWorktrees, botWorkers.pairs, botWorkers.statusWorkersByHome, repoIndex])

  const statusByWorktreeIdentity = useHostScopedWorktreeActivityStatuses(statusRefs)

  const urgentWorktreeRefs = useMemo<readonly LineageChildRef[]>(() => {
    const refs: LineageChildRef[] = []
    for (const worktree of allWorktrees) {
      if (worktree.isArchived) {
        continue
      }
      const hostId = resolveWorktreeHostId(worktree, repoIndex)
      const identity = composeWorktreeHostIdentity(hostId, worktree.id)
      if (needsPendingAgentPane(statusByWorktreeIdentity.get(identity))) {
        refs.push({ id: worktree.id, hostId })
      }
    }
    return refs
  }, [allWorktrees, repoIndex, statusByWorktreeIdentity])
  const pendingAgentPaneByWorktreeIdentity =
    usePendingAgentPanesByWorktreeIdentity(urgentWorktreeRefs)

  const previewByBotKey = useMemo(
    () =>
      buildHostScopedBotPreviewFacts({
        pairs: botWorkers.pairs,
        statusWorkersByHome: botWorkers.statusWorkersByHome,
        statusByWorktreeIdentity,
        repoIndex
      }),
    [botWorkers.pairs, botWorkers.statusWorkersByHome, statusByWorktreeIdentity, repoIndex]
  )

  const childWorktreeIdentities = useMinimalSidebarChildWorktreeIdentities(allWorktrees, repoIndex)
  const { hostLabels, offlineHostIds, sshTargetLabels } = useMinimalSidebarHostMeta(
    runtimeEnvironments,
    orderedBots,
    allWorktrees,
    repoIndex
  )

  const labels = useMemo(
    () => ({
      localDevice: t('minimalSidebar.deviceLocal', 'Local'),
      allDevices: t('minimalSidebar.deviceAll', 'All'),
      allDevicesFull: t('minimalSidebar.deviceAllTooltip', 'All devices'),
      homeChat: t('minimalSidebar.homeChat', 'Home chat'),
      untitledChat: t('minimalSidebar.untitledChat', 'New chat'),
      botHomeSummary: t('minimalSidebar.botHomeSummary', 'Bot home conversation')
    }),
    [t]
  )

  const activityAtByWorktreeIdentity = useMemo(
    () =>
      buildWorktreeActivityMap(
        allWorktrees,
        botWorkers.pairs,
        { worktreeActivityStamps, folderActivityStamps },
        repoIndex
      ),
    [allWorktrees, botWorkers.pairs, worktreeActivityStamps, folderActivityStamps, repoIndex]
  )

  const bots = useMemo(
    () =>
      buildBotSummaries({
        orderedBots,
        botMetaSnapshot: botWorkers.botMetaSnapshot,
        previewByBotKey,
        activeSelection,
        hostLabels,
        localDeviceLabel: labels.localDevice,
        offlineHostIds,
        homeByBotKey: botWorkers.homeByBotKey,
        activityAtByWorktreeIdentity
      }),
    [
      orderedBots,
      botWorkers.botMetaSnapshot,
      previewByBotKey,
      activeSelection,
      hostLabels,
      labels.localDevice,
      offlineHostIds,
      botWorkers.homeByBotKey,
      activityAtByWorktreeIdentity
    ]
  )

  const botByWorktreeIdentity = useMemo(
    () => indexBotsByWorktreeIdentity(bots, botWorkers.pairs, botWorkers.workersByHome, repoIndex),
    [bots, botWorkers.pairs, botWorkers.workersByHome, repoIndex]
  )

  const rows = useMemo(
    () =>
      assembleMinimalSidebarRows({
        bots,
        homeByBotKey: botWorkers.homeByBotKey,
        itemsByBotKey: botWorkers.itemsByBotKey,
        liveItemBotKeys: liveBotData.liveItemBotKeys,
        botSeenCursorByBotKey: botWorkers.botSeenCursorByBotKey,
        botItemActivityMarks,
        chatsByBotKey: liveBotData.chatsByBotKey,
        liveChatBotKeys: liveBotData.liveChatBotKeys,
        worktrees: allWorktrees,
        botByWorktreeIdentity,
        childWorktreeIdentities,
        statusByWorktreeIdentity,
        pendingAgentPaneByWorktreeIdentity,
        activityAtByWorktreeIdentity,
        repoIndex,
        hostLabels,
        active: activeSelection,
        labels,
        now,
        unsettledRows: settlement?.unsettledRows,
        settledRows: settlement?.settledRows
      }),
    [
      bots,
      botWorkers.homeByBotKey,
      botWorkers.itemsByBotKey,
      liveBotData.liveItemBotKeys,
      botWorkers.botSeenCursorByBotKey,
      botItemActivityMarks,
      liveBotData.chatsByBotKey,
      liveBotData.liveChatBotKeys,
      allWorktrees,
      botByWorktreeIdentity,
      childWorktreeIdentities,
      statusByWorktreeIdentity,
      pendingAgentPaneByWorktreeIdentity,
      activityAtByWorktreeIdentity,
      repoIndex,
      hostLabels,
      activeSelection,
      labels,
      now,
      settlement?.unsettledRows,
      settlement?.settledRows
    ]
  )

  const devices = useMemo(
    () =>
      buildDevicePills(
        buildDeviceDescriptors({
          environments: runtimeEnvironments,
          sshTargetLabels,
          bots,
          worktrees: allWorktrees,
          repoIndex,
          hostLabels,
          offlineHostIds,
          localDeviceLabel: labels.localDevice
        }),
        rows,
        labels.allDevices,
        labels.allDevicesFull,
        settlement
      ),
    [
      runtimeEnvironments,
      sshTargetLabels,
      bots,
      allWorktrees,
      repoIndex,
      hostLabels,
      offlineHostIds,
      labels,
      rows,
      settlement
    ]
  )

  return { bots, rows, devices, now }
}
