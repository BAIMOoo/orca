import { useCallback } from 'react'
import { useAppStore } from '@/store/index'
import {
  clearMinimalSidebarTargetUnread,
  launchNewProjectSession,
  openMinimalSidebarTarget
} from './minimal-sidebar-navigation'
import {
  buildSettledBotChatMetaEntry,
  markMinimalSidebarRowUnsettled,
  readMinimalSidebarPrefs,
  recordMinimalSidebarSettledBotChats,
  removeMinimalSidebarClosedSessions,
  restoreMinimalSidebarRowSettlement,
  selectMinimalSidebarDevice,
  setMinimalSidebarBotOpen,
  setMinimalSidebarEnabled,
  setMinimalSidebarProjectCollapsed,
  setMinimalSidebarView,
  settleMinimalSidebarRow,
  toggleMinimalSidebarBotFold,
  toggleMinimalSidebarFuseProjectBots,
  toggleMinimalSidebarProjectFold,
  toggleMinimalSidebarSectionFold
} from './minimal-sidebar-prefs'
import { minimalSidebarRowSettlementKey } from './minimal-sidebar-row-classification'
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
  onOpened?: () => void
): void {
  const needsProtection = row.status === 'done_unread' || row.settledState === 'viewed'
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
    openMinimalSidebarTarget(row.target, onOpenTarget, onOpened, rollback)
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

  const handleSelectRow = useCallback(
    (row: MinimalSidebarRow) => {
      hidePeekImmediate()
      const key = minimalSidebarRowSettlementKey(row)
      const onOpened =
        row.kind === 'closed_session'
          ? () => {
              removeMinimalSidebarClosedSessions([key])
            }
          : undefined
      openWithSyncSettlementProtection(row, onOpenTarget, onOpened)
    },
    [hidePeekImmediate, onOpenTarget]
  )

  const handleSettleRow = useCallback(
    (row: MinimalSidebarRow) => {
      hidePeekImmediate()
      // Allow settling terminated `failed` sessions/Topics; block only live active states (`needs_you`, `working`) (B20).
      if (row.status === 'needs_you' || row.status === 'working') {
        return
      }
      if (row.isHomeChat || row.kind === 'bot_home') {
        return
      }
      const key = minimalSidebarRowSettlementKey(row)
      const stamped = Math.max(row.lastActivityAt, Date.now())
      settleMinimalSidebarRow(key, stamped, openRowSettlementKeys)
      const settledBotEntry = buildSettledBotChatMetaEntry(row, stamped)
      if (settledBotEntry) {
        recordMinimalSidebarSettledBotChats([settledBotEntry])
      }
      clearMinimalSidebarTargetUnread(row.target, {
        status: row.status,
        unread: row.unread,
        attributedItems: row.attributedItems,
        liveCache
      })
    },
    [hidePeekImmediate, liveCache, openRowSettlementKeys]
  )

  const handleRestoreRow = useCallback(
    (row: MinimalSidebarRow) => {
      hidePeekImmediate()
      const key = minimalSidebarRowSettlementKey(row)
      if (row.kind === 'closed_session') {
        openMinimalSidebarTarget(row.target, onOpenTarget, () => {
          removeMinimalSidebarClosedSessions([key])
          markMinimalSidebarRowUnsettled(key, Math.max(row.lastActivityAt, Date.now()))
        })
        return
      }
      if (row.target.kind === 'chat' && row.target.chat.closed) {
        // Reopen closed Bot Topic as an actual chat tab and record restore timestamp > closedAt (B19).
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
        scopedBotRows.find(
          (row) =>
            row.botKey === botKey &&
            (row.isHomeChat || row.kind === 'bot_home') &&
            (row.status === 'done_unread' || row.settledState === 'viewed')
        )
      if (homeRow && (homeRow.status === 'done_unread' || homeRow.settledState === 'viewed')) {
        openWithSyncSettlementProtection(
          { ...homeRow, target: { kind: 'bot_home', bot: group.bot.bot } },
          onOpenTarget
        )
        return
      }
      openMinimalSidebarTarget({ kind: 'bot_home', bot: group.bot.bot }, onOpenTarget)
    },
    [
      defaultOpenBotKey,
      hidePeekImmediate,
      inactiveBotKeys,
      inactiveBotsFoldOpen,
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
    handleToggleFuseProjectBots,
    handleSelectDevice,
    handleQueryChange,
    handleOpenPalette,
    handleExitToClassic
  }
}
