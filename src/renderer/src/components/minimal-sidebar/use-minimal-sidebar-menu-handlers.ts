import { useMemo } from 'react'
import type { Bot } from '../../../../shared/bot-types'
import type {
  MinimalSidebarBotChatMenuHandlers,
  MinimalSidebarBotMenuHandlers
} from './MinimalSidebarBotMenus'
import type {
  MinimalSidebarProjectMenuHandlers,
  MinimalSidebarSessionMenuHandlers
} from './MinimalSidebarContextMenus'
import type { MinimalSidebarDeviceMenuHandlers } from './MinimalSidebarDeviceMenu'
import type { MinimalSidebarRowArrivalKind } from './MinimalSidebarRowArrivalContext'
import type { MinimalSidebarRow } from './minimal-sidebar-types'
import type { useMinimalSidebarController } from './use-minimal-sidebar-controller'

type Controller = ReturnType<typeof useMinimalSidebarController>

export function useMinimalSidebarMenuHandlers(
  ctrl: Controller,
  onOpenPixelAvatarStudio: (bot: Bot) => void,
  onRowArrival?: (row: MinimalSidebarRow, kind: MinimalSidebarRowArrivalKind) => void
) {
  const {
    menuActions,
    handleNewProjectSession,
    handleSettleRow,
    handleRestoreRow,
    markRowRead,
    markRowUnread
  } = ctrl

  const deviceMenuHandlers = useMemo<MinimalSidebarDeviceMenuHandlers>(
    () => ({
      hiddenDeviceCount: ctrl.hiddenDevices.length,
      onRenameDevice: menuActions.handleRenameDevice,
      onResetDeviceAlias: menuActions.handleResetDeviceAlias,
      onToggleDeviceConnection: menuActions.handleToggleDeviceConnection,
      onHideDevice: menuActions.handleHideDevice,
      onRemoveDevice: menuActions.handleRemoveDevice,
      onOpenHiddenDevices: menuActions.handleOpenHiddenDevices,
      onOpenRemoteSettings: menuActions.handleOpenRemoteSettings
    }),
    [ctrl.hiddenDevices.length, menuActions]
  )

  const projectMenuHandlers = useMemo<MinimalSidebarProjectMenuHandlers>(
    () => ({
      onNewProjectSession: handleNewProjectSession,
      onNewProjectWorktree: menuActions.handleNewProjectWorktree,
      onOpenProjectDir: menuActions.handleOpenProjectDir,
      onCopyText: menuActions.handleCopyText,
      onCleanupEmptyBranch: menuActions.handleCleanupEmptyBranch,
      onRemoveProject: menuActions.handleRemoveProject
    }),
    [handleNewProjectSession, menuActions]
  )

  const sessionMenuHandlers = useMemo<MinimalSidebarSessionMenuHandlers>(
    () => ({
      onRenameSession: menuActions.handleRenameSession,
      onRegenerateSessionTitle: menuActions.handleRegenerateSessionTitle,
      onMarkRowRead: markRowRead,
      onMarkRowUnread: markRowUnread,
      onSettleRow: (row) => {
        onRowArrival?.(row, 'settle')
        void handleSettleRow(row)
      },
      onRestoreRow: (row) => {
        onRowArrival?.(row, 'restore')
        handleRestoreRow(row)
      },
      onTogglePinSession: (row) => {
        if (!row.isPinned) {
          onRowArrival?.(row, 'pin')
        }
        menuActions.handleTogglePinSession(row)
      },
      onCopyText: menuActions.handleCopyText,
      onCloseSessionTab: menuActions.handleCloseSessionTab,
      onDeleteSession: menuActions.handleDeleteSession,
      onDeleteSessionBranch: menuActions.handleDeleteSessionBranch
    }),
    [handleRestoreRow, handleSettleRow, markRowRead, markRowUnread, menuActions, onRowArrival]
  )

  const botMenuHandlers = useMemo<MinimalSidebarBotMenuHandlers>(
    () => ({
      onRenameBot: menuActions.handleRenameBot,
      onToggleBotPaused: menuActions.handleToggleBotPaused,
      onMarkBotRead: menuActions.handleMarkBotRead,
      onCopyText: menuActions.handleCopyText,
      onShareBot: menuActions.handleShareBot,
      onOpenBotSettings: menuActions.handleOpenBotSettings,
      onOpenPixelAvatarStudio
    }),
    [menuActions, onOpenPixelAvatarStudio]
  )

  const botChatMenuHandlers = useMemo<MinimalSidebarBotChatMenuHandlers>(
    () => ({
      onRenameSession: menuActions.handleRenameSession,
      onRegenerateSessionTitle: menuActions.handleRegenerateSessionTitle,
      onMarkRowRead: markRowRead,
      onMarkRowUnread: markRowUnread,
      onSettleRow: (row) => {
        onRowArrival?.(row, 'settle')
        void handleSettleRow(row)
      },
      onRestoreRow: (row) => {
        onRowArrival?.(row, 'restore')
        handleRestoreRow(row)
      },
      onCopyText: menuActions.handleCopyText,
      onDeleteSession: menuActions.handleDeleteSession
    }),
    [handleRestoreRow, handleSettleRow, markRowRead, markRowUnread, menuActions, onRowArrival]
  )

  return {
    deviceMenuHandlers,
    projectMenuHandlers,
    sessionMenuHandlers,
    botMenuHandlers,
    botChatMenuHandlers
  }
}
