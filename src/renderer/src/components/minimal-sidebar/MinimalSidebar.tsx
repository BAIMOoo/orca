import React, { useMemo, useRef } from 'react'
import { Archive, Moon } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useOptionalShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { LazyNewBotDialog } from '@/components/bots/lazy-bot-dialogs'
import { BotTeamShareDialogHost } from '@/components/bots/team-share/BotTeamShareDialogHost'
import { HostRemoveDialog } from '@/components/sidebar/host-lifecycle/HostRemoveDialog'
import { SshManagedHostRemoveDialog } from '@/components/settings/ssh/targets/SshManagedHostRemoveDialog'
import { toSshExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { urgentToneFromCounts } from './minimal-sidebar-model'
import { openMinimalSidebarAttributedItem } from './minimal-sidebar-navigation'
import { canHandleMinimalSidebarSlashShortcut } from './minimal-sidebar-search'
import {
  MinimalSidebarBotChatContextMenu,
  type MinimalSidebarBotChatMenuHandlers,
  type MinimalSidebarBotMenuHandlers
} from './MinimalSidebarBotMenus'
import { MinimalSidebarBotSubscriptions } from './MinimalSidebarBotSubscriptions'
import { MinimalSidebarBottomDrawer } from './MinimalSidebarBottomDrawer'
import { MinimalSidebarBotGroupList, MinimalSidebarBotsView } from './MinimalSidebarBotsView'
import {
  MinimalSidebarSessionContextMenu,
  type MinimalSidebarProjectMenuHandlers,
  type MinimalSidebarSessionMenuHandlers
} from './MinimalSidebarContextMenus'
import type { MinimalSidebarDeviceMenuHandlers } from './MinimalSidebarDeviceMenu'
import { MinimalSidebarFooter } from './MinimalSidebarFooter'
import { MinimalSidebarHeader } from './MinimalSidebarHeader'
import { MinimalSidebarHiddenDevicesDialog } from './MinimalSidebarHiddenDevicesDialog'
import { MinimalSidebarHoverPeek } from './MinimalSidebarHoverPeek'
import { MinimalSidebarProjectsView } from './MinimalSidebarProjectsView'
import { MinimalSidebarRowItem } from './MinimalSidebarRow'
import { useMinimalSidebarController } from './use-minimal-sidebar-controller'
import './minimal-sidebar.css'

export { canHandleMinimalSidebarSlashShortcut }

export default function MinimalSidebar({
  onOpenTarget
}: {
  onOpenTarget: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const paletteShortcut = useOptionalShortcutLabel('worktree.palette')
  const rootRef = useRef<HTMLDivElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const ctrl = useMinimalSidebarController(onOpenTarget, rootRef, searchInputRef)
  const {
    peek,
    hidePeekImmediate,
    handleHoverStart,
    handleHoverEnd,
    handleTogglePinnedPeek,
    handlePeekMouseEnter,
    handlePeekMouseLeave,
    handlePeekFocusIn,
    handlePeekFocusOut
  } = ctrl.peekControls
  const pinnedPeekRowId = peek?.pinned ? peek.row.id : null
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
      onSettleRow: ctrl.handleSettleRow,
      onRestoreRow: ctrl.handleRestoreRow,
      onTogglePinSession: menuActions.handleTogglePinSession,
      onCopyText: menuActions.handleCopyText,
      onCloseSessionTab: menuActions.handleCloseSessionTab,
      onDeleteSession: menuActions.handleDeleteSession,
      onDeleteSessionBranch: menuActions.handleDeleteSessionBranch
    }),
    [ctrl.handleRestoreRow, ctrl.handleSettleRow, menuActions]
  )

  const botMenuHandlers = useMemo<MinimalSidebarBotMenuHandlers>(
    () => ({
      onRenameBot: menuActions.handleRenameBot,
      onToggleBotPaused: menuActions.handleToggleBotPaused,
      onMarkBotRead: menuActions.handleMarkBotRead,
      onCopyText: menuActions.handleCopyText,
      onShareBot: menuActions.handleShareBot,
      onOpenBotSettings: menuActions.handleOpenBotSettings
    }),
    [menuActions]
  )

  const botChatMenuHandlers = useMemo<MinimalSidebarBotChatMenuHandlers>(
    () => ({
      onRenameSession: menuActions.handleRenameSession,
      onSettleRow: ctrl.handleSettleRow,
      onRestoreRow: ctrl.handleRestoreRow,
      onDeleteSession: menuActions.handleDeleteSession,
      onMarkHomeChatRead: menuActions.handleMarkHomeChatRead
    }),
    [ctrl.handleRestoreRow, ctrl.handleSettleRow, menuActions]
  )

  const sessionUrgentTone = urgentToneFromCounts(ctrl.scopedSessionCounts)
  const botUrgentTone = urgentToneFromCounts(ctrl.scopedBotCounts)

  return (
    <div ref={rootRef} className="orca-ms-root" data-minimal-sidebar="">
      <MinimalSidebarBotSubscriptions
        bots={ctrl.subscriptionBots}
        itemsSubscribedBotKeys={ctrl.itemsSubscribedBotKeys}
        chatSubscribedBotKeys={ctrl.chatSubscribedBotKeys}
        cache={ctrl.liveCache}
      />

      <MinimalSidebarHeader
        view={ctrl.prefs.view}
        fuseProjectBots={ctrl.prefs.fuseProjectBots}
        sessionUrgentCount={ctrl.scopedSessionCounts.urgent}
        sessionWorkingCount={ctrl.scopedSessionCounts.working}
        sessionUrgentTone={sessionUrgentTone}
        botCount={ctrl.botsInDeviceScope.length}
        botUrgentCount={ctrl.scopedBotCounts.urgent}
        botWorkingCount={ctrl.scopedBotCounts.working}
        botUrgentTone={botUrgentTone}
        devices={ctrl.devices}
        activeDevice={ctrl.effectiveDevice}
        query={ctrl.query}
        searchInputRef={searchInputRef}
        onSelectView={ctrl.handleSelectView}
        onToggleFuseProjectBots={ctrl.handleToggleFuseProjectBots}
        onSelectDevice={ctrl.handleSelectDevice}
        onQueryChange={ctrl.handleQueryChange}
        onOpenPalette={ctrl.handleOpenPalette}
        onOpenAddProject={menuActions.handleOpenAddProject}
        onOpenNewWorkspace={menuActions.handleOpenNewWorkspace}
        onOpenNewBot={menuActions.handleOpenNewBot}
        deviceMenuHandlers={deviceMenuHandlers}
      />

      <div
        className="orca-ms-scroll scrollbar-sleek"
        onMouseLeave={handleHoverEnd}
        onScroll={hidePeekImmediate}
      >
        {ctrl.prefs.view === 'status' ? (
          <MinimalSidebarProjectsView
            projects={ctrl.projectTree.projects}
            showMachineBadge={ctrl.effectiveDevice === 'all'}
            collapsedProjectKeys={ctrl.prefs.folds.collapsedProjectKeys}
            query={ctrl.query}
            now={ctrl.now}
            onToggleProject={ctrl.handleToggleProject}
            onNewProjectSession={ctrl.handleNewProjectSession}
            onSelectRow={ctrl.handleSelectRow}
            onSettleRow={ctrl.handleSettleRow}
            onHoverStart={handleHoverStart}
            onHoverEnd={handleHoverEnd}
            pinnedPeekRowId={pinnedPeekRowId}
            onInspectAttributedItems={handleTogglePinnedPeek}
            projectMenuHandlers={projectMenuHandlers}
            sessionMenuHandlers={sessionMenuHandlers}
            botChatMenuHandlers={botChatMenuHandlers}
          />
        ) : (
          <MinimalSidebarBotsView
            groups={ctrl.botView.activeGroups}
            hasInactiveBots={ctrl.botView.inactiveGroups.length > 0}
            expandedBotKeys={ctrl.expandedBotKeys}
            query={ctrl.query}
            now={ctrl.now}
            onToggleBot={ctrl.handleToggleBot}
            onSelectBot={ctrl.handleSelectBot}
            onSelectRow={ctrl.handleSelectRow}
            onSettleRow={ctrl.handleSettleRow}
            onHoverStart={handleHoverStart}
            onHoverEnd={handleHoverEnd}
            pinnedPeekRowId={pinnedPeekRowId}
            onInspectAttributedItems={handleTogglePinnedPeek}
            botMenuHandlers={botMenuHandlers}
            botChatMenuHandlers={botChatMenuHandlers}
          />
        )}
        {ctrl.hasSearchQuery ? (
          <button type="button" className="orca-ms-palette-hint" onClick={ctrl.handleOpenPalette}>
            {paletteShortcut
              ? t(
                  'minimalSidebar.searchAllInPalette',
                  'Open Orca quick jump for more ({{shortcut}})…',
                  { shortcut: paletteShortcut }
                )
              : t('minimalSidebar.searchAllInPaletteNoShortcut', 'Open Orca quick jump for more…')}
          </button>
        ) : null}
      </div>

      {ctrl.prefs.view === 'status' ? (
        <MinimalSidebarBottomDrawer
          title={t('minimalSidebar.sectionRecent', 'Settled')}
          count={ctrl.projectTree.settledRows.length}
          open={ctrl.archiveDrawerOpen}
          icon={<Archive className="size-[13px]" />}
          emptyText={t('minimalSidebar.emptyRecent', 'No settled sessions')}
          onToggle={() => ctrl.handleToggleSection('archive')}
          onScroll={hidePeekImmediate}
          onMouseLeave={handleHoverEnd}
        >
          {ctrl.projectTree.settledRows.map((row) =>
            row.target.kind === 'chat' ? (
              <MinimalSidebarBotChatContextMenu
                key={row.id}
                row={row}
                settled
                handlers={botChatMenuHandlers}
              >
                <div className="orca-ms-ctx-target">
                  <MinimalSidebarRowItem
                    row={row}
                    query={ctrl.query}
                    now={ctrl.now}
                    trailingTag={row.projectName || row.botName || undefined}
                    action="restore"
                    pinnedPeekRowId={pinnedPeekRowId}
                    onSelect={ctrl.handleSelectRow}
                    onRestore={ctrl.handleRestoreRow}
                    onHoverStart={handleHoverStart}
                    onHoverEnd={handleHoverEnd}
                    onInspectAttributedItems={handleTogglePinnedPeek}
                  />
                </div>
              </MinimalSidebarBotChatContextMenu>
            ) : (
              <MinimalSidebarSessionContextMenu
                key={row.id}
                row={row}
                settled
                handlers={sessionMenuHandlers}
              >
                <div className="orca-ms-ctx-target">
                  <MinimalSidebarRowItem
                    row={row}
                    query={ctrl.query}
                    now={ctrl.now}
                    trailingTag={row.projectName}
                    action="restore"
                    pinnedPeekRowId={pinnedPeekRowId}
                    onSelect={ctrl.handleSelectRow}
                    onRestore={ctrl.handleRestoreRow}
                    onHoverStart={handleHoverStart}
                    onHoverEnd={handleHoverEnd}
                    onInspectAttributedItems={handleTogglePinnedPeek}
                  />
                </div>
              </MinimalSidebarSessionContextMenu>
            )
          )}
        </MinimalSidebarBottomDrawer>
      ) : null}

      {ctrl.prefs.view === 'bots' ? (
        <>
          <MinimalSidebarBottomDrawer
            title={t('minimalSidebar.sectionSettledBotChats', 'Settled chats')}
            count={ctrl.botView.settledTopicChats.length}
            open={ctrl.settledBotChatsOpen}
            icon={<Archive className="size-[13px]" />}
            emptyText={t('minimalSidebar.emptySettledBotChats', 'No settled bot chats')}
            onToggle={() => ctrl.handleToggleSection('settledBotChats')}
            onScroll={hidePeekImmediate}
            onMouseLeave={handleHoverEnd}
          >
            {ctrl.botView.settledTopicChats.map((row) => (
              <MinimalSidebarBotChatContextMenu
                key={row.id}
                row={row}
                settled
                handlers={botChatMenuHandlers}
              >
                <div className="orca-ms-ctx-target">
                  <MinimalSidebarRowItem
                    row={row}
                    query={ctrl.query}
                    now={ctrl.now}
                    trailingTag={row.botName ?? undefined}
                    action="restore"
                    pinnedPeekRowId={pinnedPeekRowId}
                    onSelect={ctrl.handleSelectRow}
                    onRestore={ctrl.handleRestoreRow}
                    onHoverStart={handleHoverStart}
                    onHoverEnd={handleHoverEnd}
                    onInspectAttributedItems={handleTogglePinnedPeek}
                  />
                </div>
              </MinimalSidebarBotChatContextMenu>
            ))}
          </MinimalSidebarBottomDrawer>

          <MinimalSidebarBottomDrawer
            title={t('minimalSidebar.sectionInactiveBots', 'Inactive bots')}
            count={ctrl.botView.inactiveGroups.length}
            open={ctrl.inactiveDrawerOpen}
            icon={<Moon className="size-[13px]" />}
            emptyText={t('minimalSidebar.emptyInactiveBots', 'No inactive bots')}
            onToggle={() => ctrl.handleToggleSection('inactiveBots')}
            onScroll={hidePeekImmediate}
            onMouseLeave={handleHoverEnd}
          >
            <MinimalSidebarBotGroupList
              groups={ctrl.botView.inactiveGroups}
              variant="inactive"
              expandedBotKeys={ctrl.expandedBotKeys}
              query={ctrl.query}
              now={ctrl.now}
              onToggleBot={ctrl.handleToggleBot}
              onSelectBot={ctrl.handleSelectBot}
              onSelectRow={ctrl.handleSelectRow}
              onSettleRow={ctrl.handleSettleRow}
              onHoverStart={handleHoverStart}
              onHoverEnd={handleHoverEnd}
              pinnedPeekRowId={pinnedPeekRowId}
              onInspectAttributedItems={handleTogglePinnedPeek}
              botMenuHandlers={botMenuHandlers}
              botChatMenuHandlers={botChatMenuHandlers}
            />
          </MinimalSidebarBottomDrawer>
        </>
      ) : null}

      <MinimalSidebarFooter counts={ctrl.scopedCounts} onExitToClassic={ctrl.handleExitToClassic} />

      <MinimalSidebarHoverPeek
        peek={peek}
        onOpenAttributedItem={(bot, uid) => {
          hidePeekImmediate()
          openMinimalSidebarAttributedItem(bot, uid, onOpenTarget)
        }}
        onMouseEnter={handlePeekMouseEnter}
        onMouseLeave={handlePeekMouseLeave}
        onFocusIn={handlePeekFocusIn}
        onFocusOut={handlePeekFocusOut}
      />

      {ctrl.newBotOpen ? (
        <LazyNewBotDialog open onOpenChange={(next) => ctrl.setNewBotOpen(next)} />
      ) : null}

      <MinimalSidebarHiddenDevicesDialog
        open={ctrl.hiddenDevicesOpen}
        hiddenDevices={ctrl.hiddenDevices}
        onOpenChange={ctrl.setHiddenDevicesOpen}
        onUnhideDevice={menuActions.handleUnhideDevice}
        onOpenRemoteSettings={menuActions.handleOpenRemoteSettings}
      />

      {ctrl.sharingBot ? (
        <BotTeamShareDialogHost bot={ctrl.sharingBot} onClose={() => ctrl.setSharingBot(null)} />
      ) : null}

      <SshManagedHostRemoveDialog
        label={ctrl.managedSshRemoveLabel}
        onClose={() => ctrl.setManagedSshRemoveLabel(null)}
      />

      {ctrl.sshRemoveTarget ? (
        <HostRemoveDialog
          open
          onOpenChange={(open) => {
            if (!open) {
              ctrl.setSshRemoveTarget(null)
            }
          }}
          hostId={toSshExecutionHostId(ctrl.sshRemoveTarget.targetId)}
          label={ctrl.sshRemoveTarget.label}
          target={{ kind: 'ssh', targetId: ctrl.sshRemoveTarget.targetId }}
        />
      ) : null}
    </div>
  )
}
