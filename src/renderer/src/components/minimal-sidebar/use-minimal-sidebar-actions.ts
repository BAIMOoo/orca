import { useCallback } from 'react'
import { useAppStore } from '@/store/index'
import { launchNewProjectSession, openMinimalSidebarTarget } from './minimal-sidebar-navigation'
import {
  buildSettledBotChatMetaEntry,
  markMinimalSidebarRowUnsettled,
  recordMinimalSidebarClosedSessions,
  recordMinimalSidebarSettledBotChats,
  readMinimalSidebarPrefs,
  removeMinimalSidebarClosedSessions,
  selectMinimalSidebarDevice,
  setMinimalSidebarBotOpen,
  setMinimalSidebarBotsOpen,
  setMinimalSidebarEnabled,
  setMinimalSidebarProjectCollapsed,
  setMinimalSidebarProjectsCollapsed,
  setMinimalSidebarSplitRatio,
  setMinimalSidebarView,
  toggleMinimalSidebarBotFold,
  toggleMinimalSidebarFuseProjectBots,
  toggleMinimalSidebarProjectFold,
  toggleMinimalSidebarSectionFold
} from './minimal-sidebar-prefs'
import {
  isMinimalSidebarHomeChat,
  minimalSidebarRowSettlementKey
} from './minimal-sidebar-row-classification'
import {
  captureMinimalSidebarRowReadVersions,
  markMinimalSidebarRowRead,
  markMinimalSidebarRowUnread,
  writeMinimalSidebarRowReadState
} from './minimal-sidebar-prefs-read'
import { settleMinimalSidebarConversation } from './minimal-sidebar-native-settle'
import { minimalSidebarRecoveryTarget } from './minimal-sidebar-close-recovery'
import type { MinimalSidebarLiveBotCache } from './MinimalSidebarBotSubscriptions'
import type {
  MinimalSidebarBotGroup,
  MinimalSidebarDeviceScope,
  MinimalSidebarProject,
  MinimalSidebarRow,
  MinimalSidebarSectionFoldKey,
  MinimalSidebarView
} from './minimal-sidebar-types'

export function useMinimalSidebarActions(input: {
  readonly onOpenTarget: () => void
  readonly hidePeekImmediate: () => void
  readonly liveCache: MinimalSidebarLiveBotCache
  readonly openRowSettlementKeys?: ReadonlySet<string>
  readonly inactiveBotKeys: ReadonlySet<string>
  readonly inactiveBotsFoldOpen: boolean
  readonly defaultOpenBotKey: string | null
  readonly isFilterAutoExpandActive: boolean
  readonly setFilterBotCollapsed: (botKey: string, collapsed: boolean) => void
  readonly setQuery: (nextQuery: string) => void
}) {
  const openModal = useAppStore((s) => s.openModal)
  const {
    onOpenTarget,
    hidePeekImmediate,
    liveCache,
    openRowSettlementKeys,
    inactiveBotKeys,
    inactiveBotsFoldOpen,
    defaultOpenBotKey,
    isFilterAutoExpandActive,
    setFilterBotCollapsed,
    setQuery
  } = input

  const handleSelectRow = useCallback(
    (row: MinimalSidebarRow) => {
      hidePeekImmediate()
      const seen = captureMinimalSidebarRowReadVersions(row)
      if (row.settledState === 'settled') {
        const topic = buildSettledBotChatMetaEntry(seen)
        if (topic) {
          recordMinimalSidebarSettledBotChats([topic])
        }
        const { target } = row
        const key = minimalSidebarRowSettlementKey(row)
        if (target.kind === 'closed_session' && !readMinimalSidebarPrefs().closedSessions[key]) {
          const closedAt = row.settledAt ?? row.lastActivityAt
          recordMinimalSidebarClosedSessions([
            [
              key,
              {
                ...target,
                path: row.path,
                title: row.title,
                projectKey: row.projectKey ?? '',
                projectName: row.projectName ?? row.repoName,
                closedAt,
                archiveBaseline: {
                  activityEventAt: row.archiveBaseline?.activityEventAt ?? closedAt,
                  versions: seen.readVersions
                }
              }
            ]
          ])
        }
      }
      openMinimalSidebarTarget(minimalSidebarRecoveryTarget(row) ?? row.target, onOpenTarget)
    },
    [hidePeekImmediate, onOpenTarget]
  )

  const handleSettleRow = useCallback(
    async (
      row: MinimalSidebarRow,
      options?: { readonly onCommitted?: () => void }
    ): Promise<boolean> => {
      hidePeekImmediate()
      return settleMinimalSidebarConversation(
        row,
        liveCache,
        openRowSettlementKeys,
        options?.onCommitted
      )
    },
    [hidePeekImmediate, liveCache, openRowSettlementKeys]
  )

  const handleRestoreRow = useCallback(
    (row: MinimalSidebarRow, options?: { readonly onCommitted?: () => void }) => {
      hidePeekImmediate()
      if (isMinimalSidebarHomeChat(row)) {
        return
      }
      const key = minimalSidebarRowSettlementKey(row)
      const seen = captureMinimalSidebarRowReadVersions(row)
      const restore = () => {
        options?.onCommitted?.()
        writeMinimalSidebarRowReadState(seen, false)
        markMinimalSidebarRowUnsettled(
          key,
          Math.max(row.settledAt ?? 0, row.activityEventAt ?? 0, Date.now()) + 1
        )
        removeMinimalSidebarClosedSessions([key])
      }
      if (
        row.target.kind === 'closed_session' ||
        (row.target.kind === 'chat' && (row.target.chat.closed || row.target.chat.tab === false))
      ) {
        openMinimalSidebarTarget(row.target, onOpenTarget, restore)
      } else {
        restore()
      }
    },
    [hidePeekImmediate, onOpenTarget]
  )

  const handleToggleSection = useCallback(
    (section: MinimalSidebarSectionFoldKey) => {
      hidePeekImmediate()
      toggleMinimalSidebarSectionFold(section)
    },
    [hidePeekImmediate]
  )

  const handleToggleProject = useCallback(
    (projectKey: string) => {
      hidePeekImmediate()
      toggleMinimalSidebarProjectFold(projectKey)
    },
    [hidePeekImmediate]
  )

  const handleNewProjectSession = useCallback(
    (project: MinimalSidebarProject) => {
      hidePeekImmediate()
      setMinimalSidebarProjectCollapsed(project.projectKey, false)
      launchNewProjectSession(project, onOpenTarget)
    },
    [hidePeekImmediate, onOpenTarget]
  )

  const handleToggleBot = useCallback(
    (botKey: string, currentlyOpen: boolean) => {
      hidePeekImmediate()
      if (!currentlyOpen && inactiveBotKeys.has(botKey) && !inactiveBotsFoldOpen) {
        toggleMinimalSidebarSectionFold('inactiveBots')
      }
      if (isFilterAutoExpandActive) {
        setFilterBotCollapsed(botKey, currentlyOpen)
        if (!currentlyOpen) {
          setMinimalSidebarBotOpen(botKey, true, defaultOpenBotKey)
        }
        return
      }
      toggleMinimalSidebarBotFold(botKey, currentlyOpen, defaultOpenBotKey)
    },
    [
      defaultOpenBotKey,
      hidePeekImmediate,
      inactiveBotKeys,
      inactiveBotsFoldOpen,
      isFilterAutoExpandActive,
      setFilterBotCollapsed
    ]
  )

  const handleSelectBot = useCallback(
    (group: MinimalSidebarBotGroup, _currentlyOpen: boolean) => {
      hidePeekImmediate()
      const { botKey } = group.bot
      setFilterBotCollapsed(botKey, false)
      if (inactiveBotKeys.has(botKey) && !inactiveBotsFoldOpen) {
        toggleMinimalSidebarSectionFold('inactiveBots')
      }
      setMinimalSidebarBotOpen(botKey, true, defaultOpenBotKey)
      if (group.homeRow) {
        captureMinimalSidebarRowReadVersions(group.homeRow)
      }
      openMinimalSidebarTarget({ kind: 'bot_home', bot: group.bot.bot }, onOpenTarget)
    },
    [
      defaultOpenBotKey,
      hidePeekImmediate,
      inactiveBotKeys,
      inactiveBotsFoldOpen,
      onOpenTarget,
      setFilterBotCollapsed
    ]
  )

  const handleSelectView = useCallback(
    (nextView: MinimalSidebarView) => {
      hidePeekImmediate()
      setMinimalSidebarView(nextView)
    },
    [hidePeekImmediate]
  )

  const handleToggleFuseProjectBots = useCallback(() => {
    hidePeekImmediate()
    toggleMinimalSidebarFuseProjectBots()
  }, [hidePeekImmediate])

  const handleSelectDevice = useCallback(
    (device: MinimalSidebarDeviceScope) => {
      hidePeekImmediate()
      selectMinimalSidebarDevice(device)
    },
    [hidePeekImmediate]
  )

  const handleQueryChange = useCallback(
    (nextQuery: string) => {
      hidePeekImmediate()
      setQuery(nextQuery)
    },
    [hidePeekImmediate, setQuery]
  )

  const handleOpenPalette = useCallback(() => {
    hidePeekImmediate()
    openModal('worktree-palette')
  }, [hidePeekImmediate, openModal])

  const handleExitToClassic = useCallback(() => {
    hidePeekImmediate()
    setMinimalSidebarEnabled(false)
  }, [hidePeekImmediate])

  const markRowRead = useCallback(
    (row: MinimalSidebarRow): boolean => {
      hidePeekImmediate()
      return markMinimalSidebarRowRead(row)
    },
    [hidePeekImmediate]
  )

  const markRowUnread = useCallback(
    (row: MinimalSidebarRow): boolean => {
      hidePeekImmediate()
      return markMinimalSidebarRowUnread(row)
    },
    [hidePeekImmediate]
  )

  return {
    markRowRead,
    markRowUnread,
    handleSelectRow,
    handleSettleRow,
    handleRestoreRow,
    handleToggleSection,
    handleToggleProject,
    handleNewProjectSession,
    handleToggleBot,
    handleSelectBot,
    handleSelectView,
    setBotsOpen: setMinimalSidebarBotsOpen,
    setProjectsCollapsed: setMinimalSidebarProjectsCollapsed,
    onSetSplitRatio: setMinimalSidebarSplitRatio,
    handleToggleFuseProjectBots,
    handleSelectDevice,
    handleQueryChange,
    handleOpenPalette,
    handleExitToClassic
  }
}
