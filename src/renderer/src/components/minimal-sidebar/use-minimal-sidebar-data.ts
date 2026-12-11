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
import { isHome, sortBotsBySidebarOrder } from '../../../../shared/bots/bot-homes'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { getFolderWorkspaceHostId } from '../../../../shared/folder-workspaces/folder-workspace-host-id'
import { getFolderWorkspaceWorktree } from '../../../../shared/folder-workspaces/folder-workspace-worktree'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import {
  buildDeviceDescriptors,
  buildDevicePills,
  buildMinimalSidebarRepoIndex
} from './minimal-sidebar-devices'
import { buildWorktreeLineageRefs } from './minimal-sidebar-repo-index'
import {
  buildProjectCatalog,
  type MinimalSidebarBotProjectBinding,
  type MinimalSidebarProjectDescriptor
} from './minimal-sidebar-project-catalog'
import { assembleWorkspaceSessionRows } from './minimal-sidebar-rows'
import { useMinimalSidebarBotData } from './use-minimal-sidebar-bot-data'
import {
  useMinimalSidebarActiveSelection,
  useMinimalSidebarHostMeta
} from './use-minimal-sidebar-hosts'
import { useMinimalSidebarMergedClosedSessions } from './use-minimal-sidebar-closed-sessions'
import { useMinimalSidebarWorkspaceSessions } from './use-minimal-sidebar-workspace-sessions'
import type { MinimalSidebarLiveBotCache } from './MinimalSidebarBotSubscriptions'
import type {
  MinimalSidebarAttributedItem,
  MinimalSidebarBotSummary,
  MinimalSidebarClosedSession,
  MinimalSidebarDevice,
  MinimalSidebarDeviceDescriptor,
  MinimalSidebarRow,
  MinimalSidebarSettlementMaps
} from './minimal-sidebar-types'

const EMPTY_GROUPS: readonly BotGroup[] = []

export type MinimalSidebarData = {
  readonly bots: readonly MinimalSidebarBotSummary[]
  readonly botRows: readonly MinimalSidebarRow[]
  readonly unassignedItemsByBotKey: ReadonlyMap<string, readonly MinimalSidebarAttributedItem[]>
  readonly sessionRows: readonly MinimalSidebarRow[]
  readonly catalog: readonly MinimalSidebarProjectDescriptor[]
  readonly boundProjectKeysByBotKey: ReadonlyMap<string, readonly string[]>
  readonly botProjectBindingsByBotKey: ReadonlyMap<string, MinimalSidebarBotProjectBinding>
  readonly closedSessions: readonly MinimalSidebarClosedSession[]
  readonly devices: readonly MinimalSidebarDevice[]
  readonly hiddenDevices: readonly MinimalSidebarDeviceDescriptor[]
  readonly hostLabels: ReadonlyMap<ExecutionHostId, string>
  readonly localDeviceLabel: string
  readonly now: number
}

export function useMinimalSidebarData(input: {
  readonly liveCache: MinimalSidebarLiveBotCache
  readonly settlement: MinimalSidebarSettlementMaps
  readonly deviceAliases: Readonly<Record<string, string>>
  readonly hiddenHostIds: readonly ExecutionHostId[]
  readonly unhiddenHostIds: readonly ExecutionHostId[]
  readonly storedClosedSessions: Readonly<Record<string, MinimalSidebarClosedSession>>
  readonly loadAiVaultClosed: boolean
  readonly deletedSessionKeysRef: React.RefObject<Set<string>>
  readonly deletedSessionKeys: ReadonlySet<string>
}): MinimalSidebarData {
  const t = useTranslate()
  const now = useNow(60_000)
  const botsEnabled = useBotsEnabled()
  const rawBots = useBots(botsEnabled)
  const orderedBots = useMemo(() => sortBotsBySidebarOrder(rawBots), [rawBots])
  const botHomes = useBotHomeWorkspaces(orderedBots, EMPTY_GROUPS)

  const worktreesByRepo = useAppStore(selectWorktreesByRepo)
  const folderWorkspaces = useAppStore(selectFolderWorkspaces)
  const repos = useAppStore((s) => s.repos)
  const projectGroups = useAppStore((s) => s.projectGroups)
  const runtimeEnvironments = useAppStore((s) => s.runtimeEnvironments)
  const activeSelection = useMinimalSidebarActiveSelection()
  const liveBotData = useSyncExternalStore(
    input.liveCache.subscribe,
    input.liveCache.getSnapshot,
    input.liveCache.getSnapshot
  )

  const repoIndex = useMemo(() => buildMinimalSidebarRepoIndex(repos), [repos])
  const nonHomeFolders = useMemo(
    () => folderWorkspaces.filter((folder) => !isHome(folder, orderedBots)),
    [folderWorkspaces, orderedBots]
  )
  const allWorktrees = useMemo(() => {
    const gitWorktrees = getIndexedAllWorktrees(worktreesByRepo)
    // Propagate project-group-resolved hostId onto synthetic FolderWorkspace worktrees (B12).
    const folderWorktrees = nonHomeFolders.map((folder) =>
      getFolderWorkspaceWorktree(folder, {
        hostId: getFolderWorkspaceHostId(folder, projectGroups),
        connectionId: folder.connectionId ?? null
      })
    )
    return [...gitWorktrees, ...folderWorktrees]
  }, [worktreesByRepo, nonHomeFolders, projectGroups])

  const workspaceRefs = useMemo(
    () => buildWorktreeLineageRefs(allWorktrees, repoIndex),
    [allWorktrees, repoIndex]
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

  const workspaceTabsByIdentity = useMinimalSidebarWorkspaceSessions(
    workspaceRefs,
    labels.untitledChat
  )
  const { hostLabels, offlineHostIds, sshTargetLabels, sshConfigTargetIds } =
    useMinimalSidebarHostMeta({
      runtimeEnvironments,
      repos,
      folderWorkspaces: nonHomeFolders,
      projectGroups,
      orderedBots,
      allWorktrees,
      repoIndex
    })

  const activeTabWorktreeIdentities = useMemo<ReadonlySet<string>>(
    () => new Set(workspaceTabsByIdentity.keys()),
    [workspaceTabsByIdentity]
  )
  const liveWorktreeIdentities = useMemo<ReadonlySet<string>>(
    () => new Set(workspaceRefs.map((ref) => composeWorktreeHostIdentity(ref.hostId, ref.id))),
    [workspaceRefs]
  )

  const { projects: catalog, projectInfoByWorktreeIdentity } = useMemo(
    () =>
      buildProjectCatalog({
        repos,
        folders: nonHomeFolders,
        projectGroups,
        worktrees: allWorktrees,
        activeWorktreeIdentities: activeTabWorktreeIdentities,
        repoIndex,
        hostLabels,
        deviceAliases: input.deviceAliases,
        localDeviceLabel: labels.localDevice
      }),
    [
      repos,
      nonHomeFolders,
      projectGroups,
      allWorktrees,
      activeTabWorktreeIdentities,
      repoIndex,
      hostLabels,
      input.deviceAliases,
      labels.localDevice
    ]
  )

  const {
    bots,
    botRows,
    unassignedItemsByBotKey,
    boundProjectKeysByBotKey,
    botProjectBindingsByBotKey,
    botWorkerWorktreeIdentities
  } = useMinimalSidebarBotData({
    orderedBots,
    botHomes,
    allWorktrees,
    catalog,
    projectInfoByWorktreeIdentity,
    liveBotData,
    repoIndex,
    hostLabels,
    offlineHostIds,
    deviceAliases: input.deviceAliases,
    activeSelection,
    labels,
    now
  })

  const sessionRows = useMemo(
    () =>
      assembleWorkspaceSessionRows({
        worktrees: allWorktrees,
        excludedWorktreeIdentities: botWorkerWorktreeIdentities,
        workspaceTabsByIdentity,
        projectInfoByWorktreeIdentity,
        repoIndex,
        hostLabels,
        deviceAliases: input.deviceAliases,
        active: activeSelection,
        localDeviceLabel: labels.localDevice
      }),
    [
      allWorktrees,
      botWorkerWorktreeIdentities,
      workspaceTabsByIdentity,
      projectInfoByWorktreeIdentity,
      repoIndex,
      hostLabels,
      input.deviceAliases,
      activeSelection,
      labels.localDevice
    ]
  )

  const closedSessions = useMinimalSidebarMergedClosedSessions({
    sessionRows,
    activeWorktreeIdentities: liveWorktreeIdentities,
    deletedSessionKeysRef: input.deletedSessionKeysRef,
    deletedSessionKeys: input.deletedSessionKeys,
    storedClosedSessions: input.storedClosedSessions,
    loadAiVaultClosed: input.loadAiVaultClosed,
    catalog,
    worktrees: allWorktrees,
    repoIndex
  })

  const allLiveRows = useMemo(() => [...sessionRows, ...botRows], [sessionRows, botRows])
  const sessionHostIds = useMemo(
    () => new Set<ExecutionHostId>(sessionRows.map((row) => row.hostId)),
    [sessionRows]
  )

  const { devices, hiddenDevices } = useMemo(() => {
    const { visible, hidden } = buildDeviceDescriptors({
      environments: runtimeEnvironments,
      sshTargetLabels,
      sshConfigTargetIds,
      repos,
      folders: nonHomeFolders,
      projectGroups,
      bots,
      worktrees: allWorktrees,
      sessionHostIds,
      repoIndex,
      hostLabels,
      offlineHostIds,
      localDeviceLabel: labels.localDevice,
      deviceAliases: input.deviceAliases,
      hiddenHostIds: input.hiddenHostIds,
      unhiddenHostIds: input.unhiddenHostIds
    })
    return {
      devices: buildDevicePills(
        visible,
        allLiveRows,
        labels.allDevices,
        labels.allDevicesFull,
        input.settlement
      ),
      hiddenDevices: hidden
    }
  }, [
    runtimeEnvironments,
    sshTargetLabels,
    sshConfigTargetIds,
    repos,
    nonHomeFolders,
    projectGroups,
    bots,
    allWorktrees,
    sessionHostIds,
    repoIndex,
    hostLabels,
    offlineHostIds,
    labels,
    input.deviceAliases,
    input.hiddenHostIds,
    input.unhiddenHostIds,
    allLiveRows,
    input.settlement
  ])

  return {
    bots,
    botRows,
    unassignedItemsByBotKey,
    sessionRows,
    catalog,
    boundProjectKeysByBotKey,
    botProjectBindingsByBotKey,
    closedSessions,
    devices,
    hiddenDevices,
    hostLabels,
    localDeviceLabel: labels.localDevice,
    now
  }
}
