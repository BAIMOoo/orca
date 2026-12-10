import { useMemo, useSyncExternalStore } from 'react'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import {
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { getIndexedAllWorktrees } from '@/store/slices/worktrees/listing/worktree-catalog-index'
import { useBots, useBotsEnabled, useBotHomeWorkspaces } from '@/lib/bot-catalog'
import { botRefKey } from '@/lib/bot-hosts'
import {
  readBotHostState,
  readBotItemsNeedingOwner,
  subscribeToBotChanges
} from '@/lib/bot-catalog-snapshot'
import { isBotHostDown } from '@/lib/bot-host-views'
import { useNow } from '@/lib/window-activity/use-now'
import { useBotHomeWorkers } from '@/components/bots/use-bot-sidebar-arrangement'
import { useBotPreviewFacts } from '@/components/bots/BotCollapsedPreview'
import { useHostScopedWorktreeActivityStatuses } from '@/components/sidebar/workspace-card/activity/use-worktree-activity-statuses'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { isBotHome, isHome, sortBotsBySidebarOrder } from '../../../../shared/bots/bot-homes'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import {
  getFolderWorkspaceHostIdentity,
  getFolderWorkspaceWorktree
} from '../../../../shared/folder-workspaces/folder-workspace-worktree'
import type { LineageChildRef } from '../../../../shared/sidebar-list/row-types'
import {
  buildBotSummaries,
  buildWorktreeActivityMap,
  indexBotsByWorktreeIdentity
} from './minimal-sidebar-bot-summaries'
import { buildDeviceDescriptors, buildDevicePills } from './minimal-sidebar-devices'
import { assembleMinimalSidebarRows } from './minimal-sidebar-rows'
import {
  useMinimalSidebarActiveSelection,
  useMinimalSidebarChildWorktreeIdentities,
  useMinimalSidebarHostMeta
} from './use-minimal-sidebar-hosts'
import type { MinimalSidebarLiveBotCache } from './MinimalSidebarBotSubscriptions'
import type {
  MinimalSidebarBotSummary,
  MinimalSidebarDevice,
  MinimalSidebarRow
} from './minimal-sidebar-types'

const EMPTY_GROUPS: readonly BotGroup[] = []

export type MinimalSidebarData = {
  readonly bots: readonly MinimalSidebarBotSummary[]
  readonly rows: readonly MinimalSidebarRow[]
  readonly devices: readonly MinimalSidebarDevice[]
  readonly now: number
}

export function useMinimalSidebarData(liveCache: MinimalSidebarLiveBotCache): MinimalSidebarData {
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
  const activeSelection = useMinimalSidebarActiveSelection()
  const liveBotData = useSyncExternalStore(
    liveCache.subscribe,
    liveCache.getSnapshot,
    liveCache.getSnapshot
  )

  const botWithHome = useMemo(() => {
    const homeByBotKey = new Map<string, FolderWorkspace>()
    const pairs: { bot: (typeof orderedBots)[number]; home: FolderWorkspace }[] = []
    for (const bot of orderedBots) {
      const home = botHomes.find((workspace) => isBotHome(workspace, bot))
      if (home) {
        homeByBotKey.set(botRefKey(bot), home)
        pairs.push({ bot, home })
      }
    }
    return { homeByBotKey, pairs }
  }, [orderedBots, botHomes])

  const homeWorkerEntries = useBotHomeWorkers(botWithHome.pairs)
  const homeWorkersByHostIdentity = useMemo(
    () =>
      new Map(
        botWithHome.pairs.map(({ home }, index) => [
          getFolderWorkspaceHostIdentity(home),
          homeWorkerEntries[index]!
        ])
      ),
    [botWithHome.pairs, homeWorkerEntries]
  )
  const previewFacts = useBotPreviewFacts(botWithHome.pairs, homeWorkersByHostIdentity)
  const previewByBotKey = useMemo(
    () => new Map(previewFacts.map((fact) => [botRefKey(fact.bot), fact])),
    [previewFacts]
  )

  const botMetaSnapshot = useSyncExternalStore(
    subscribeToBotChanges,
    () =>
      orderedBots
        .map((bot) => {
          const down = isBotHostDown(bot.hostId) || readBotHostState(bot.hostId) !== 'live'
          const needs = down || bot.paused ? 0 : (readBotItemsNeedingOwner(bot) ?? 0)
          return `${down ? '1' : '0'}:${needs}`
        })
        .join('|'),
    () => ''
  )

  const allWorktrees = useMemo(() => {
    const gitWorktrees = getIndexedAllWorktrees(worktreesByRepo)
    const nonHomeFolders = folderWorkspaces
      .filter((folder) => !isHome(folder, orderedBots))
      .map((folder) => getFolderWorkspaceWorktree(folder))
    return [...gitWorktrees, ...nonHomeFolders]
  }, [worktreesByRepo, folderWorkspaces, orderedBots])

  const worktreeRefs = useMemo<readonly LineageChildRef[]>(
    () =>
      allWorktrees
        .filter((worktree) => !worktree.isArchived)
        .map((worktree) => ({
          id: worktree.id,
          hostId: worktree.hostId ?? LOCAL_EXECUTION_HOST_ID
        })),
    [allWorktrees]
  )
  const statusByWorktreeIdentity = useHostScopedWorktreeActivityStatuses(worktreeRefs)
  const childWorktreeIdentities = useMinimalSidebarChildWorktreeIdentities(allWorktrees)
  const { hostLabels, offlineHostIds } = useMinimalSidebarHostMeta(
    runtimeEnvironments,
    orderedBots,
    allWorktrees
  )

  const localDeviceLabel = t('minimalSidebar.deviceLocal', 'Local')
  const allDevicesLabel = t('minimalSidebar.deviceAll', 'All')
  const allDevicesFullLabel = t('minimalSidebar.deviceAllTooltip', 'All devices')
  const homeChatLabel = t('minimalSidebar.homeChat', 'Home chat')
  const untitledChatLabel = t('minimalSidebar.untitledChat', 'New chat')
  const botHomeSummaryLabel = t('minimalSidebar.botHomeSummary', 'Bot home conversation')

  const bots = useMemo(
    () =>
      buildBotSummaries({
        orderedBots,
        botMetaSnapshot,
        previewByBotKey,
        activeSelection,
        hostLabels,
        localDeviceLabel,
        offlineHostIds
      }),
    [
      orderedBots,
      botMetaSnapshot,
      previewByBotKey,
      activeSelection,
      hostLabels,
      localDeviceLabel,
      offlineHostIds
    ]
  )

  const botByWorktreeIdentity = useMemo(
    () => indexBotsByWorktreeIdentity(bots, botWithHome.pairs, homeWorkerEntries),
    [bots, botWithHome.pairs, homeWorkerEntries]
  )
  const activityAtByWorktreeIdentity = useMemo(
    () =>
      buildWorktreeActivityMap(allWorktrees, botWithHome.pairs, {
        worktreeActivityStamps,
        folderActivityStamps
      }),
    [allWorktrees, botWithHome.pairs, worktreeActivityStamps, folderActivityStamps]
  )
  const reposById = useMemo(() => new Map(repos.map((repo) => [repo.id, repo])), [repos])

  const rows = useMemo(
    () =>
      assembleMinimalSidebarRows({
        bots,
        homeByBotKey: botWithHome.homeByBotKey,
        itemsByBotKey: liveBotData.itemsByBotKey,
        chatsByBotKey: liveBotData.chatsByBotKey,
        worktrees: allWorktrees,
        botByWorktreeIdentity,
        childWorktreeIdentities,
        statusByWorktreeIdentity,
        activityAtByWorktreeIdentity,
        reposById,
        hostLabels,
        active: activeSelection,
        labels: {
          localDevice: localDeviceLabel,
          homeChat: homeChatLabel,
          untitledChat: untitledChatLabel,
          botHomeSummary: botHomeSummaryLabel
        },
        now
      }),
    [
      bots,
      botWithHome.homeByBotKey,
      liveBotData.itemsByBotKey,
      liveBotData.chatsByBotKey,
      allWorktrees,
      botByWorktreeIdentity,
      childWorktreeIdentities,
      statusByWorktreeIdentity,
      activityAtByWorktreeIdentity,
      reposById,
      hostLabels,
      activeSelection,
      localDeviceLabel,
      homeChatLabel,
      untitledChatLabel,
      botHomeSummaryLabel,
      now
    ]
  )

  const devices = useMemo(
    () =>
      buildDevicePills(
        buildDeviceDescriptors({
          environments: runtimeEnvironments,
          bots,
          worktrees: allWorktrees,
          hostLabels,
          offlineHostIds,
          localDeviceLabel
        }),
        rows,
        allDevicesLabel,
        allDevicesFullLabel
      ),
    [
      runtimeEnvironments,
      bots,
      allWorktrees,
      hostLabels,
      offlineHostIds,
      localDeviceLabel,
      rows,
      allDevicesLabel,
      allDevicesFullLabel
    ]
  )

  return { bots, rows, devices, now }
}
