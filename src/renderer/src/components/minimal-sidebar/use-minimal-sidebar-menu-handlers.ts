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
import type { useMinimalSidebarController } from './use-minimal-sidebar-controller'

type Controller = ReturnType<typeof useMinimalSidebarController>

export function useMinimalSidebarMenuHandlers(
  ctrl: Controller,
  onOpenPixelAvatarStudio: (bot: Bot) => void
) {
  const { menuActions } = ctrl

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
      onNewProjectSession: ctrl.handleNewProjectSession,
      onNewProjectWorktree: menuActions.handleNewProjectWorktree,
      onOpenProjectDir: menuActions.handleOpenProjectDir,
      onCopyText: menuActions.handleCopyText,
      onCleanupEmptyBranch: menuActions.handleCleanupEmptyBranch,
      onRemoveProject: menuActions.handleRemoveProject
    }),
    [ctrl.handleNewProjectSession, menuActions]
  )

  const sessionMenuHandlers = useMemo<MinimalSidebarSessionMenuHandlers>(
    () => ({
      onRenameSession: menuActions.handleRenameSession,
      onRegenerateSessionTitle: menuActions.handleRegenerateSessionTitle,
      onMarkRowRead: ctrl.markRowRead,
      onMarkRowUnread: ctrl.markRowUnread,
      onSettleRow: ctrl.handleSettleRow,
      onRestoreRow: ctrl.handleRestoreRow,
      onTogglePinSession: menuActions.handleTogglePinSession,
      onCopyText: menuActions.handleCopyText,
      onCloseSessionTab: menuActions.handleCloseSessionTab,
      onDeleteSession: menuActions.handleDeleteSession,
      onDeleteSessionBranch: menuActions.handleDeleteSessionBranch
    }),
    [ctrl.handleRestoreRow, ctrl.handleSettleRow, ctrl.markRowRead, ctrl.markRowUnread, menuActions]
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
      onMarkRowRead: ctrl.markRowRead,
      onMarkRowUnread: ctrl.markRowUnread,
      onSettleRow: ctrl.handleSettleRow,
      onRestoreRow: ctrl.handleRestoreRow,
      onCopyText: menuActions.handleCopyText,
      onDeleteSession: menuActions.handleDeleteSession
    }),
    [ctrl.handleRestoreRow, ctrl.handleSettleRow, ctrl.markRowRead, ctrl.markRowUnread, menuActions]
  )

  return {
    deviceMenuHandlers,
    projectMenuHandlers,
    sessionMenuHandlers,
    botMenuHandlers,
    botChatMenuHandlers
  }
}
