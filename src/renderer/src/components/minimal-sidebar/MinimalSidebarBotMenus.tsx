import React from 'react'
import {
  Archive,
  Check,
  CheckCheck,
  Grid2x2,
  MessageSquarePlus,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  Settings,
  Trash2,
  UserPlus
} from 'lucide-react'
import { MarkUnreadIcon } from '@/components/icons/MarkUnreadIcon'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { CopyTabIdMenuItem } from '@/components/tab-bar/pane-actions/CopyTabIdMenuItem'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { selectFolderWorkspaceOnHost } from '@/store/folder-workspaces/folder-workspace-record-index'
import { useBotNewChatLaunch } from '@/components/bots/use-bot-new-chat-launch'
import { useDeleteBot } from '@/components/bots/use-delete-bot'
import {
  useSharedBotHostOf,
  useTeamSharingOffered
} from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import type { Bot } from '../../../../shared/bot-types'
import { botChatOffersDelete } from '../../../../shared/bots/bot-chat-tree'
import {
  MinimalSidebarContextMenuRoot,
  MinimalSidebarCopyMenuItem
} from './MinimalSidebarCopyMenuItem'
import {
  minimalSidebarRowToRegenerateSource,
  useStructuredChatRegenerateTitle
} from './minimal-sidebar-regenerate-title'
import { resolveMinimalSidebarCopyIds } from './minimal-sidebar-tab-reference'
import type { MinimalSidebarBotGroup, MinimalSidebarRow } from './minimal-sidebar-types'
import { openBotSettingsForEntity } from './use-minimal-sidebar-bot-actions'

const getAppStoreState = () => useAppStore.getState()

export type MinimalSidebarBotMenuHandlers = {
  readonly onRenameBot: (bot: Bot) => void
  readonly onToggleBotPaused: (bot: Bot) => void
  readonly onMarkBotRead: (group: MinimalSidebarBotGroup) => void
  readonly onCopyText: (value: string) => void
  readonly onShareBot: (bot: Bot) => void
  readonly onOpenBotSettings: (bot: Bot) => void
  readonly onOpenPixelAvatarStudio?: (bot: Bot) => void
}

export type MinimalSidebarBotChatMenuHandlers = {
  readonly onRenameSession: (row: MinimalSidebarRow) => void
  readonly onRegenerateSessionTitle?: (row: MinimalSidebarRow) => void | Promise<unknown>
  readonly onMarkRowRead: (row: MinimalSidebarRow) => void
  readonly onMarkRowUnread: (row: MinimalSidebarRow) => void
  readonly onSettleRow: (row: MinimalSidebarRow) => void
  readonly onRestoreRow: (row: MinimalSidebarRow) => void
  readonly onCopyText: (value: string) => void
  readonly onDeleteSession: (row: MinimalSidebarRow) => void
}

/** Mounted only while the Bot context menu is open so closed rows never subscribe to per-bot hooks. */
function BotMenuBody({
  group,
  handlers
}: {
  group: MinimalSidebarBotGroup
  handlers: MinimalSidebarBotMenuHandlers
}): React.JSX.Element {
  const t = useTranslate()
  const { bot } = group.bot
  const offline = group.bot.offline
  const shared = useSharedBotHostOf(bot.hostId)
  const paused = Boolean(group.bot.paused ?? bot.paused)
  const launch = useBotNewChatLaunch(bot)
  const handleDeleteBot = useDeleteBot(bot)
  const sharingOffered = useTeamSharingOffered()

  const storeFolderPath = useAppStore(
    (s) => selectFolderWorkspaceOnHost(s, bot.folderWorkspaceId, bot.hostId)?.folderPath ?? ''
  )
  const resolvedFolderPath = group.bot.homePath || group.homeRow?.path || storeFolderPath

  const handleCopyPath = (): void => {
    if (!resolvedFolderPath) {
      return
    }
    handlers.onCopyText(resolvedFolderPath)
  }

  return (
    <>
      <ContextMenuItem disabled={offline} onSelect={() => launch.startSideChat(bot.agent)}>
        <MessageSquarePlus className="size-3.5" />
        {t('minimalSidebar.botNewTopicChat', 'New topic chat')}
      </ContextMenuItem>
      <ContextMenuItem disabled={offline} onSelect={() => handlers.onRenameBot(bot)}>
        <Pencil className="size-3.5" />
        {t('minimalSidebar.rename', 'Rename…')}
      </ContextMenuItem>
      {handlers.onOpenPixelAvatarStudio ? (
        <ContextMenuItem
          disabled={offline || shared !== null}
          onSelect={() => handlers.onOpenPixelAvatarStudio?.(bot)}
        >
          <Grid2x2 className="size-3.5" />
          {t('minimalSidebar.botPixelAvatarStudio', 'Change pixel avatar…')}
        </ContextMenuItem>
      ) : null}
      <ContextMenuItem disabled={offline} onSelect={() => handlers.onToggleBotPaused(bot)}>
        {paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
        {paused
          ? t('minimalSidebar.resumeBot', 'Resume bot')
          : t('minimalSidebar.pauseBot', 'Pause bot')}
      </ContextMenuItem>
      <ContextMenuItem onSelect={() => handlers.onMarkBotRead(group)}>
        <CheckCheck className="size-3.5" />
        {t('minimalSidebar.markRead', 'Mark as read')}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <MinimalSidebarCopyMenuItem
        disabled={!resolvedFolderPath}
        label={t('minimalSidebar.copyFolderPath', 'Copy folder path')}
        onCopy={handleCopyPath}
      />
      <ContextMenuItem
        disabled={offline}
        onSelect={() => {
          if (sharingOffered) {
            handlers.onShareBot(bot)
          } else {
            void openBotSettingsForEntity(bot, 'sharing')
          }
        }}
      >
        <UserPlus className="size-3.5" />
        {t('minimalSidebar.shareBot', 'Share…')}
      </ContextMenuItem>
      <ContextMenuItem onSelect={() => handlers.onOpenBotSettings(bot)}>
        <Settings className="size-3.5" />
        {t('minimalSidebar.botSettings', 'Bot settings…')}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem
        variant="destructive"
        disabled={offline}
        onSelect={() => void handleDeleteBot()}
      >
        <Trash2 className="size-3.5" />
        {t('minimalSidebar.deleteBot', 'Delete bot…')}
      </ContextMenuItem>
    </>
  )
}

export const MinimalSidebarBotContextMenu = React.memo(function MinimalSidebarBotContextMenu({
  group,
  handlers,
  children
}: {
  group: MinimalSidebarBotGroup
  handlers: MinimalSidebarBotMenuHandlers
  children: React.ReactElement
}): React.JSX.Element {
  return (
    <MinimalSidebarContextMenuRoot>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="w-52">
        <BotMenuBody group={group} handlers={handlers} />
      </ContextMenuContent>
    </MinimalSidebarContextMenuRoot>
  )
})

/** Mounted only while the bot chat context menu is open so closed rows never resolve live store tabs. */
function BotChatMenuBody({
  row,
  settled,
  handlers
}: {
  row: MinimalSidebarRow
  settled: boolean
  handlers: MinimalSidebarBotChatMenuHandlers
}): React.JSX.Element {
  const t = useTranslate()
  const isLiveHome = Boolean(row.isHomeChat || row.kind === 'bot_home')
  const isSettled = settled || row.settledState === 'settled'
  const canMarkRead = !isSettled && Boolean(row.canMarkRead)
  const canMarkUnread = !isSettled && Boolean(row.canMarkUnread)
  const canSettle =
    !isLiveHome && !isSettled && row.status !== 'needs_you' && row.status !== 'working'
  const canDelete =
    !isLiveHome && row.target.kind === 'chat' && botChatOffersDelete(row.target.chat)
  const botEntity =
    row.target.kind === 'chat' || row.target.kind === 'bot_home' ? row.target.bot : null
  const { tabReference, sessionId } = resolveMinimalSidebarCopyIds(row, getAppStoreState())
  const regenerateTitle = useStructuredChatRegenerateTitle(
    isLiveHome ? null : minimalSidebarRowToRegenerateSource(row)
  )
  const copyItems =
    tabReference || sessionId ? (
      <>
        {tabReference ? <CopyTabIdMenuItem menuKind="context" reference={tabReference} /> : null}
        {sessionId ? (
          <MinimalSidebarCopyMenuItem
            label={t('minimalSidebar.copySessionId', 'Copy session ID')}
            onCopy={() => handlers.onCopyText(sessionId)}
          />
        ) : null}
      </>
    ) : null

  return isLiveHome ? (
    <>
      {canMarkRead ? (
        <ContextMenuItem onSelect={() => handlers.onMarkRowRead(row)}>
          <Check className="size-3.5" />
          {t('minimalSidebar.markRead', 'Mark as read')}
        </ContextMenuItem>
      ) : null}
      {canMarkUnread ? (
        <ContextMenuItem onSelect={() => handlers.onMarkRowUnread(row)}>
          <MarkUnreadIcon className="size-3.5" />
          {t('minimalSidebar.markUnread', 'Mark as unread')}
        </ContextMenuItem>
      ) : null}
      {copyItems ? (
        <>
          {canMarkRead || canMarkUnread ? <ContextMenuSeparator /> : null}
          {copyItems}
        </>
      ) : null}
      {botEntity ? (
        <>
          {canMarkRead || canMarkUnread || copyItems ? <ContextMenuSeparator /> : null}
          <ContextMenuItem onSelect={() => void openBotSettingsForEntity(botEntity)}>
            <Settings className="size-3.5" />
            {t('minimalSidebar.botSettings', 'Bot settings…')}
          </ContextMenuItem>
        </>
      ) : null}
    </>
  ) : (
    <>
      <ContextMenuItem onSelect={() => handlers.onRenameSession(row)}>
        <Pencil className="size-3.5" />
        {t('minimalSidebar.rename', 'Rename…')}
      </ContextMenuItem>
      {regenerateTitle.visible ? (
        <ContextMenuItem
          disabled={regenerateTitle.disabled}
          onSelect={() =>
            void (handlers.onRegenerateSessionTitle
              ? handlers.onRegenerateSessionTitle(row)
              : regenerateTitle.regenerate())
          }
        >
          <RefreshCw className="size-3.5" />
          {regenerateTitle.regenerating
            ? t('minimalSidebar.regeneratingTitle', 'Regenerating title…')
            : t('minimalSidebar.regenerateTitle', 'Regenerate title')}
        </ContextMenuItem>
      ) : null}
      {canMarkRead ? (
        <ContextMenuItem onSelect={() => handlers.onMarkRowRead(row)}>
          <Check className="size-3.5" />
          {t('minimalSidebar.markRead', 'Mark as read')}
        </ContextMenuItem>
      ) : null}
      {canMarkUnread ? (
        <ContextMenuItem onSelect={() => handlers.onMarkRowUnread(row)}>
          <MarkUnreadIcon className="size-3.5" />
          {t('minimalSidebar.markUnread', 'Mark as unread')}
        </ContextMenuItem>
      ) : null}
      {isSettled ? (
        <ContextMenuItem onSelect={() => handlers.onRestoreRow(row)}>
          <RotateCcw className="size-3.5" />
          {t('minimalSidebar.moveBackToMainList', 'Move back to main list')}
        </ContextMenuItem>
      ) : canSettle ? (
        <ContextMenuItem onSelect={() => handlers.onSettleRow(row)}>
          <Archive className="size-3.5" />
          {t('minimalSidebar.settleRow', 'Settle')}
        </ContextMenuItem>
      ) : null}
      {copyItems}
      {canDelete ? (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem variant="destructive" onSelect={() => handlers.onDeleteSession(row)}>
            <Trash2 className="size-3.5" />
            {t('minimalSidebar.deleteConversation', 'Delete conversation…')}
          </ContextMenuItem>
        </>
      ) : null}
    </>
  )
}

export const MinimalSidebarBotChatContextMenu = React.memo(
  function MinimalSidebarBotChatContextMenu({
    row,
    settled = false,
    handlers,
    children
  }: {
    row: MinimalSidebarRow
    settled?: boolean
    handlers: MinimalSidebarBotChatMenuHandlers
    children: React.ReactElement
  }): React.JSX.Element {
    return (
      <MinimalSidebarContextMenuRoot>
        <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
        <ContextMenuContent className="w-52">
          <BotChatMenuBody row={row} settled={settled} handlers={handlers} />
        </ContextMenuContent>
      </MinimalSidebarContextMenuRoot>
    )
  }
)
