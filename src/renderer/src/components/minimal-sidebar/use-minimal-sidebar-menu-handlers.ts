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
import type { MinimalSidebarRow } from './minimal-sidebar-types'
import type { useMinimalSidebarController } from './use-minimal-sidebar-controller'

type Controller = ReturnType<typeof useMinimalSidebarController>

export type MinimalSidebarMenuMotionActions = {
  readonly onSettleRow: (row: MinimalSidebarRow) => Promise<boolean>
  readonly onRestoreRow: (row: MinimalSidebarRow) => void
  readonly onPinRowArrival: (row: MinimalSidebarRow) => void
}

export function useMinimalSidebarMenuHandlers(
  ctrl: Controller,
  onOpenPixelAvatarStudio: (bot: Bot) => void,
  motionActions?: MinimalSidebarMenuMotionActions
) {
  const {
    menuActions,
    handleNewProjectSession,
    handleSettleRow,
    handleRestoreRow,
    markRowRead,
    markRowUnread
  } = ctrl
  const settleRow = motionActions?.onSettleRow ?? handleSettleRow
  const restoreRow = motionActions?.onRestoreRow ?? handleRestoreRow
  const onPinRowArrival = motionActions?.onPinRowArrival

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
        void settleRow(row)
      },
      onRestoreRow: (row) => {
        restoreRow(row)
      },
      onTogglePinSession: (row) => {
        const shouldMarkPin = row.target.kind === 'session' && !row.isPinned
        menuActions.handleTogglePinSession(row)
        if (shouldMarkPin) {
          onPinRowArrival?.(row)
        }
      },
      onCopyText: menuActions.handleCopyText,
      onCloseSessionTab: menuActions.handleCloseSessionTab,
      onDeleteSession: menuActions.handleDeleteSession,
      onDeleteSessionBranch: menuActions.handleDeleteSessionBranch
    }),
    [markRowRead, markRowUnread, menuActions, onPinRowArrival, restoreRow, settleRow]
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
        void settleRow(row)
      },
      onRestoreRow: (row) => {
        restoreRow(row)
      },
      onCopyText: menuActions.handleCopyText,
      onDeleteSession: menuActions.handleDeleteSession
    }),
    [markRowRead, markRowUnread, menuActions, restoreRow, settleRow]
  )

  return {
    deviceMenuHandlers,
    projectMenuHandlers,
    sessionMenuHandlers,
    botMenuHandlers,
    botChatMenuHandlers
  }
}
