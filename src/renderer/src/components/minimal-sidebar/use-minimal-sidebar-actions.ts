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
    setQuery
  } = input

  const handleSelectRow = useCallback(
    (row: MinimalSidebarRow) => {
      hidePeekImmediate()
      if (row.status !== 'idle' || row.settledState === 'viewed') {
        markMinimalSidebarRowUnsettled(row.id, Math.max(row.lastActivityAt, Date.now()))
      }
      openMinimalSidebarTarget(row.target, onOpenTarget)
    },
    [hidePeekImmediate, onOpenTarget]
  )

  const handleSettleRow = useCallback(
    (row: MinimalSidebarRow) => {
      hidePeekImmediate()
      if (row.status === 'failed' || row.status === 'needs_you' || row.status === 'working') {
        return
      }
      settleMinimalSidebarRow(row.id, Math.max(row.lastActivityAt, Date.now()))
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
      markMinimalSidebarRowUnsettled(row.id, Math.max(row.lastActivityAt, Date.now()))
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
      toggleMinimalSidebarBotFold(botKey, currentlyOpen, defaultOpenBotKey)
    },
    [defaultOpenBotKey, hidePeekImmediate, inactiveBotKeys, inactiveBotsFoldOpen]
  )

  const handleSelectBot = useCallback(
    (group: MinimalSidebarBotGroup, currentlyOpen: boolean) => {
      hidePeekImmediate()
      if (!currentlyOpen) {
        if (inactiveBotKeys.has(group.bot.botKey) && !inactiveBotsFoldOpen) {
          toggleMinimalSidebarSectionFold('inactiveBots')
        }
        setMinimalSidebarBotOpen(group.bot.botKey, true, defaultOpenBotKey)
      }
      const homeRow = scopedAllRows.find(
        (row) =>
          row.botKey === group.bot.botKey &&
          (row.kind === 'bot_home' || (row.kind === 'chat' && row.origin === 'home')) &&
          row.status !== 'idle'
      )
      if (homeRow) {
        markMinimalSidebarRowUnsettled(homeRow.id, Math.max(homeRow.lastActivityAt, Date.now()))
      }
      openMinimalSidebarTarget(
        { kind: 'bot_home', bot: group.bot.bot, preferLastActiveTab: true },
        onOpenTarget
      )
    },
    [
      defaultOpenBotKey,
      hidePeekImmediate,
      inactiveBotKeys,
      inactiveBotsFoldOpen,
      onOpenTarget,
      scopedAllRows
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
