import { useCallback } from 'react'
import { useAppStore } from '@/store/index'
import {
  clearMinimalSidebarTargetUnread,
  launchNewProjectSession,
  openMinimalSidebarTarget
} from './minimal-sidebar-navigation'
import {
  markMinimalSidebarRowUnsettled,
  readMinimalSidebarPrefs,
  removeMinimalSidebarClosedSessions,
  restoreMinimalSidebarRowSettlement,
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

function openWithSyncSettlementProtection(
  row: MinimalSidebarRow,
  onOpenTarget: () => void,
  onOpened?: () => void,
  target = row.target
): void {
  const needsProtection =
    !isMinimalSidebarHomeChat(row) &&
    (row.status === 'done_unread' || row.settledState === 'viewed')
  const key = minimalSidebarRowSettlementKey(row)
  let previous: { readonly unsettledAt?: number; readonly settledAt?: number } | null = null

  if (needsProtection) {
    const current = readMinimalSidebarPrefs()
    previous = {
      unsettledAt: current.unsettledRows[key],
      settledAt: current.settledRows[key]
    }
    // Synchronously protect ready_to_settle rows BEFORE navigation may synchronously clear native isUnread (Invariant 2).
    markMinimalSidebarRowUnsettled(key, Math.max(row.lastActivityAt, Date.now()))
  }

  const rollback = (): void => {
    if (previous) {
      restoreMinimalSidebarRowSettlement(key, previous)
    }
  }

  try {
    openMinimalSidebarTarget(target, onOpenTarget, onOpened, rollback)
  } catch (error) {
    rollback()
    throw error
  }
}

export function useMinimalSidebarActions(input: {
  readonly onOpenTarget: () => void
  readonly hidePeekImmediate: () => void
  readonly liveCache: MinimalSidebarLiveBotCache
  readonly openRowSettlementKeys?: ReadonlySet<string>
  readonly scopedBotRows: readonly MinimalSidebarRow[]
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
    scopedBotRows,
    inactiveBotKeys,
    inactiveBotsFoldOpen,
    defaultOpenBotKey,
    isFilterAutoExpandActive,
    setFilterBotCollapsed,
    setQuery
  } = input

  const markHomeRead = useCallback(
    (row: MinimalSidebarRow) => {
      clearMinimalSidebarTargetUnread(row.target, {
        status: row.status === 'done_unread' ? 'done_unread' : 'idle',
        unread: row.unread,
        attributedItems: row.attributedItems,
        liveCache
      })
    },
    [liveCache]
  )

  const handleSelectRow = useCallback(
    (row: MinimalSidebarRow) => {
      hidePeekImmediate()
      const key = minimalSidebarRowSettlementKey(row)
      const onOpened = isMinimalSidebarHomeChat(row)
        ? () => markHomeRead(row)
        : row.kind === 'closed_session'
          ? () => {
              removeMinimalSidebarClosedSessions([key])
            }
          : undefined
      openWithSyncSettlementProtection(
        row,
        onOpenTarget,
        onOpened,
        minimalSidebarRecoveryTarget(row)
      )
    },
    [hidePeekImmediate, markHomeRead, onOpenTarget]
  )

  const handleSettleRow = useCallback(
    async (row: MinimalSidebarRow): Promise<boolean> => {
      hidePeekImmediate()
      return settleMinimalSidebarConversation(row, liveCache, openRowSettlementKeys)
    },
    [hidePeekImmediate, liveCache, openRowSettlementKeys]
  )

  const handleRestoreRow = useCallback(
    (row: MinimalSidebarRow) => {
      hidePeekImmediate()
      if (isMinimalSidebarHomeChat(row)) {
        return
      }
      const key = minimalSidebarRowSettlementKey(row)
      if (row.kind === 'closed_session') {
        openMinimalSidebarTarget(row.target, onOpenTarget, () => {
          removeMinimalSidebarClosedSessions([key])
          markMinimalSidebarRowUnsettled(key, Math.max(row.lastActivityAt, Date.now()))
        })
        return
      }
      if (row.target.kind === 'chat' && (row.target.chat.closed || row.target.chat.tab === false)) {
        const closedAt = row.target.chat.closedAt ?? row.lastActivityAt
        const restoreStamp = Math.max(closedAt + 1, row.lastActivityAt + 1, Date.now())
        const current = readMinimalSidebarPrefs()
        const previous = {
          unsettledAt: current.unsettledRows[key],
          settledAt: current.settledRows[key]
        }
        markMinimalSidebarRowUnsettled(key, restoreStamp)
        openMinimalSidebarTarget(row.target, onOpenTarget, undefined, () => {
          restoreMinimalSidebarRowSettlement(key, previous)
        })
        return
      }
      markMinimalSidebarRowUnsettled(key, Math.max(row.lastActivityAt, Date.now()))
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
      const homeRow =
        group.homeRow ??
        scopedBotRows.find((row) => row.botKey === botKey && isMinimalSidebarHomeChat(row))
      openMinimalSidebarTarget(
        { kind: 'bot_home', bot: group.bot.bot },
        onOpenTarget,
        homeRow ? () => markHomeRead(homeRow) : undefined
      )
    },
    [
      defaultOpenBotKey,
      hidePeekImmediate,
      inactiveBotKeys,
      inactiveBotsFoldOpen,
      markHomeRead,
      onOpenTarget,
      scopedBotRows,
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

  return {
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
