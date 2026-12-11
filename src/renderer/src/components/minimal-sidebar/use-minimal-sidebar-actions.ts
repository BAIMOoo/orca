import { useCallback } from 'react'
import { useAppStore } from '@/store/index'
import {
  clearMinimalSidebarTargetUnread,
  openMinimalSidebarTarget
} from './minimal-sidebar-navigation'
import {
  markMinimalSidebarRowUnsettled,
  selectMinimalSidebarDevice,
  setMinimalSidebarBotOpen,
  setMinimalSidebarEnabled,
  setMinimalSidebarView,
  settleMinimalSidebarRow,
  toggleMinimalSidebarBotFold,
  toggleMinimalSidebarOnlyAttention,
  toggleMinimalSidebarSectionFold,
  toggleMinimalSidebarTempWorktrees
} from './minimal-sidebar-prefs'
import { minimalSidebarRowSettlementKey } from './minimal-sidebar-row-classification'
import type { MinimalSidebarLiveBotCache } from './MinimalSidebarBotSubscriptions'
import type {
  MinimalSidebarBotGroup,
  MinimalSidebarDeviceScope,
  MinimalSidebarRow,
  MinimalSidebarSectionFoldKey,
  MinimalSidebarView
} from './minimal-sidebar-types'

export function useMinimalSidebarActions(input: {
  readonly onOpenTarget: () => void
  readonly hidePeekImmediate: () => void
  readonly liveCache: MinimalSidebarLiveBotCache
  readonly scopedAllRows: readonly MinimalSidebarRow[]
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
    scopedAllRows,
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
      const onOpened =
        row.status !== 'idle' || row.settledState === 'viewed'
          ? () => {
              markMinimalSidebarRowUnsettled(
                minimalSidebarRowSettlementKey(row),
                Math.max(row.lastActivityAt, Date.now())
              )
            }
          : undefined
      openMinimalSidebarTarget(row.target, onOpenTarget, onOpened)
    },
    [hidePeekImmediate, onOpenTarget]
  )

  const handleSettleRow = useCallback(
    (row: MinimalSidebarRow) => {
      hidePeekImmediate()
      if (row.status === 'failed' || row.status === 'needs_you' || row.status === 'working') {
        return
      }
      settleMinimalSidebarRow(
        minimalSidebarRowSettlementKey(row),
        Math.max(row.lastActivityAt, Date.now())
      )
      clearMinimalSidebarTargetUnread(row.target, {
        status: row.status,
        unread: row.unread,
        liveCache
      })
    },
    [hidePeekImmediate, liveCache]
  )

  const handleRestoreRow = useCallback(
    (row: MinimalSidebarRow) => {
      hidePeekImmediate()
      markMinimalSidebarRowUnsettled(
        minimalSidebarRowSettlementKey(row),
        Math.max(row.lastActivityAt, Date.now())
      )
    },
    [hidePeekImmediate]
  )

  const handleToggleSection = useCallback(
    (section: MinimalSidebarSectionFoldKey) => {
      hidePeekImmediate()
      toggleMinimalSidebarSectionFold(section)
    },
    [hidePeekImmediate]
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
      // Persist open even when currently expanded only by search/filter auto-expand.
      setMinimalSidebarBotOpen(botKey, true, defaultOpenBotKey)
      const homeRow = scopedAllRows.find(
        (row) =>
          row.botKey === botKey &&
          (row.kind === 'bot_home' ||
            (row.kind === 'chat' &&
              row.origin === 'home' &&
              row.target.kind === 'chat' &&
              !row.target.chat.closed)) &&
          (row.status !== 'idle' || row.settledState === 'viewed')
      )
      const onOpened = homeRow
        ? () => {
            markMinimalSidebarRowUnsettled(
              minimalSidebarRowSettlementKey(homeRow),
              Math.max(homeRow.lastActivityAt, Date.now())
            )
          }
        : undefined
      openMinimalSidebarTarget({ kind: 'bot_home', bot: group.bot.bot }, onOpenTarget, onOpened)
    },
    [
      defaultOpenBotKey,
      hidePeekImmediate,
      inactiveBotKeys,
      inactiveBotsFoldOpen,
      onOpenTarget,
      scopedAllRows,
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

  const handleToggleOnlyAttention = useCallback(() => {
    hidePeekImmediate()
    toggleMinimalSidebarOnlyAttention()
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

  const handleToggleTempWorktrees = useCallback(() => {
    hidePeekImmediate()
    toggleMinimalSidebarTempWorktrees()
  }, [hidePeekImmediate])

  const handleExitToClassic = useCallback(() => {
    hidePeekImmediate()
    setMinimalSidebarEnabled(false)
  }, [hidePeekImmediate])

  return {
    handleSelectRow,
    handleSettleRow,
    handleRestoreRow,
    handleToggleSection,
    handleToggleBot,
    handleSelectBot,
    handleSelectView,
    handleToggleOnlyAttention,
    handleSelectDevice,
    handleQueryChange,
    handleOpenPalette,
    handleToggleTempWorktrees,
    handleExitToClassic
  }
}
