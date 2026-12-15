import React, { useCallback, useMemo, useRef, useState } from 'react'
import { Moon } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useOptionalShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { LazyNewBotDialog } from '@/components/bots/lazy-bot-dialogs'
import { BotTeamShareDialogHost } from '@/components/bots/team-share/BotTeamShareDialogHost'
import { LazyPixelAvatarStudioHost } from '@/components/pixel-avatars/lazy-pixel-avatar-studio-host'
import { HostRemoveDialog } from '@/components/sidebar/host-lifecycle/HostRemoveDialog'
import { SshManagedHostRemoveDialog } from '@/components/settings/ssh/targets/SshManagedHostRemoveDialog'
import { toSshExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { Bot } from '../../../../shared/bot-types'
import { openMinimalSidebarAttributedItem } from './minimal-sidebar-navigation'
import { readMinimalSidebarPrefs } from './minimal-sidebar-prefs'
import { canHandleMinimalSidebarSlashShortcut } from './minimal-sidebar-search'
import type {
  MinimalSidebarBotChatMenuHandlers,
  MinimalSidebarBotMenuHandlers
} from './MinimalSidebarBotMenus'
import { MinimalSidebarBotSubscriptions } from './MinimalSidebarBotSubscriptions'
import { MinimalSidebarBottomDrawer } from './MinimalSidebarBottomDrawer'
import { MinimalSidebarBotGroupList, MinimalSidebarBotsView } from './MinimalSidebarBotsView'
import type {
  MinimalSidebarProjectMenuHandlers,
  MinimalSidebarSessionMenuHandlers
} from './MinimalSidebarContextMenus'
import type { MinimalSidebarDeviceMenuHandlers } from './MinimalSidebarDeviceMenu'
import { MinimalSidebarDrag } from './MinimalSidebarDrag'
import { MinimalSidebarFooter } from './MinimalSidebarFooter'
import { MinimalSidebarHeader } from './MinimalSidebarHeader'
import { MinimalSidebarHiddenDevicesDialog } from './MinimalSidebarHiddenDevicesDialog'
import { MinimalSidebarHoverPeek } from './MinimalSidebarHoverPeek'
import { MinimalSidebarProjectsView } from './MinimalSidebarProjectsView'
import { MinimalSidebarSettledDrawer } from './MinimalSidebarSettledDrawer'
import { MinimalSidebarWorkingViewList } from './MinimalSidebarWorkingView'
import type {
  MinimalSidebarFallbackGroupKey,
  MinimalSidebarRow,
  MinimalSidebarView
} from './minimal-sidebar-types'
import { useMinimalSidebarController } from './use-minimal-sidebar-controller'
import { useMinimalSidebarViewScroll } from './use-minimal-sidebar-view-scroll'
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
  const [pixelAvatarBot, setPixelAvatarBot] = useState<Bot | null>(null)
  const {
    peek,
    hidePeekImmediate,
    handleHoverStart: showPeek,
    handleHoverEnd,
    handleTogglePinnedPeek
  } = ctrl.peekControls
  const pinnedPeekRowId = peek?.pinned ? peek.row.id : null
  const { menuActions, handleSelectView: selectView, handleToggleSection, onSetSplitRatio } = ctrl
  const activeView = ctrl.prefs.view
  const draggingRef = useRef(false)
  const draggingSourcesRef = useRef({ row: false, split: false })
  const { captureScroll } = useMinimalSidebarViewScroll(rootRef, activeView)

  const handleHoverStart = useCallback(
    (row: MinimalSidebarRow, element: HTMLElement) => {
      if (!draggingRef.current) {
        showPeek(row, element)
      }
    },
    [showPeek]
  )

  const setDragSource = useCallback(
    (source: 'row' | 'split', dragging: boolean) => {
      draggingSourcesRef.current[source] = dragging
      draggingRef.current = draggingSourcesRef.current.row || draggingSourcesRef.current.split
      if (dragging) {
        hidePeekImmediate()
      }
    },
    [hidePeekImmediate]
  )
  const handleRowDraggingChange = useCallback(
    (dragging: boolean) => setDragSource('row', dragging),
    [setDragSource]
  )
  const handleSplitDraggingChange = useCallback(
    (dragging: boolean) => setDragSource('split', dragging),
    [setDragSource]
  )

  const handleSelectView = useCallback(
    (nextView: MinimalSidebarView) => {
      if (nextView === activeView) {
        return
      }
      captureScroll(activeView)
      selectView(nextView)
    },
    [activeView, captureScroll, selectView]
  )

  const handleActiveScroll = useCallback(() => {
    hidePeekImmediate()
    captureScroll(activeView)
  }, [activeView, captureScroll, hidePeekImmediate])

  const handleAutoExpandSection = useCallback(
    (section: MinimalSidebarFallbackGroupKey) => {
      if (!readMinimalSidebarPrefs().folds[section]) {
        handleToggleSection(section)
      }
    },
    [handleToggleSection]
  )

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
      onOpenPixelAvatarStudio: setPixelAvatarBot
    }),
    [menuActions]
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

  const sessionsView = activeView === 'status'
  const botsView = activeView === 'bots'
  const workingViewActive = activeView === 'working'
  const rowProps = {
    query: ctrl.query,
    now: ctrl.now,
    onSelect: ctrl.handleSelectRow,
    onMarkRead: ctrl.markRowRead,
    onSettle: ctrl.handleSettleRow,
    onRestore: ctrl.handleRestoreRow,
    onHoverStart: handleHoverStart,
    onHoverEnd: handleHoverEnd,
    pinnedPeekRowId,
    onInspectAttributedItems: handleTogglePinnedPeek,
    sessionMenuHandlers,
    botChatMenuHandlers
  }
  const botListProps = {
    expandedBotKeys: ctrl.expandedBotKeys,
    query: ctrl.query,
    now: ctrl.now,
    onToggleBot: ctrl.handleToggleBot,
    onSelectBot: ctrl.handleSelectBot,
    onSelectRow: ctrl.handleSelectRow,
    onMarkRowRead: ctrl.markRowRead,
    onSettleRow: ctrl.handleSettleRow,
    onHoverStart: handleHoverStart,
    onHoverEnd: handleHoverEnd,
    pinnedPeekRowId,
    onInspectAttributedItems: handleTogglePinnedPeek,
    botMenuHandlers,
    botChatMenuHandlers
  }
  const paletteHint = ctrl.hasSearchQuery ? (
    <button type="button" className="orca-ms-palette-hint" onClick={ctrl.handleOpenPalette}>
      {paletteShortcut
        ? t('minimalSidebar.searchAllInPalette', 'Open Orca quick jump for more ({{shortcut}})…', {
            shortcut: paletteShortcut
          })
        : t('minimalSidebar.searchAllInPaletteNoShortcut', 'Open Orca quick jump for more…')}
    </button>
  ) : null

  return (
    <div ref={rootRef} className="orca-ms-root" data-minimal-sidebar="">
      <MinimalSidebarBotSubscriptions
        bots={ctrl.subscriptionBots}
        itemsSubscribedBotKeys={ctrl.itemsSubscribedBotKeys}
        chatSubscribedBotKeys={ctrl.chatSubscribedBotKeys}
        cache={ctrl.liveCache}
      />

      <MinimalSidebarHeader
        view={activeView}
        sessionDoneUnreadCount={ctrl.scopedSessionCounts.doneUnread}
        sessionUrgentCount={ctrl.scopedSessionCounts.urgent}
        sessionWorkingCount={ctrl.scopedSessionCounts.working}
        botDoneUnreadCount={ctrl.scopedBotCounts.doneUnread}
        botUrgentCount={ctrl.scopedBotCounts.urgent}
        botWorkingCount={ctrl.scopedBotCounts.working}
        workingCount={ctrl.workingView.totalCount}
        workingBadgeStatus={ctrl.workingView.badgeStatus}
        canCollapseAll={ctrl.canCollapseAll}
        allCollapsed={ctrl.allCollapsed}
        onToggleCollapseAll={ctrl.onToggleCollapseAll}
        devices={ctrl.devices}
        activeDevice={ctrl.effectiveDevice}
        query={ctrl.query}
        searchInputRef={searchInputRef}
        onSelectView={handleSelectView}
        onSelectDevice={ctrl.handleSelectDevice}
        onQueryChange={ctrl.handleQueryChange}
        onOpenPalette={ctrl.handleOpenPalette}
        onOpenAddProject={menuActions.handleOpenAddProject}
        onOpenNewWorkspace={menuActions.handleOpenNewWorkspace}
        onOpenNewBot={menuActions.handleOpenNewBot}
        deviceMenuHandlers={deviceMenuHandlers}
      />

      <MinimalSidebarDrag
        disabled={ctrl.hasSearchQuery || workingViewActive}
        onReorder={ctrl.handleReorderManualOrder}
        onSettle={ctrl.handleDragSettleRow}
        onRestore={ctrl.handleRestoreRow}
        onDraggingChange={handleRowDraggingChange}
      >
        {sessionsView ? (
          <MinimalSidebarProjectsView
            projects={ctrl.projectTree.projects}
            unboundBotSessions={ctrl.projectTree.unboundBotSessions}
            unboundBotsOpen={Boolean(ctrl.prefs.folds.unboundBotSessions)}
            showMachineBadge={ctrl.effectiveDevice === 'all'}
            collapsedProjectKeys={ctrl.prefs.folds.collapsedProjectKeys}
            onToggleProject={ctrl.handleToggleProject}
            onToggleUnboundBots={() => handleToggleSection('unboundBotSessions')}
            onAutoExpandUnboundBots={() => handleAutoExpandSection('unboundBotSessions')}
            onNewProjectSession={ctrl.handleNewProjectSession}
            splitRatio={ctrl.splitRatio?.status}
            onSplitRatioChange={(ratio) => onSetSplitRatio('status', ratio)}
            onSplitRatioReset={() => onSetSplitRatio('status', null)}
            onScroll={handleActiveScroll}
            onDragStateChange={handleSplitDraggingChange}
            onMouseLeave={handleHoverEnd}
            footerSlot={paletteHint}
            projectMenuHandlers={projectMenuHandlers}
            rowProps={rowProps}
          />
        ) : botsView ? (
          <MinimalSidebarBotsView
            {...botListProps}
            groups={ctrl.botView.activeGroups}
            hasInactiveBots={ctrl.botView.inactiveGroups.length > 0}
            personalProjectSessions={ctrl.botView.personalProjectSessions}
            personalSessionsOpen={Boolean(ctrl.prefs.folds.personalProjectSessions)}
            onTogglePersonalSessions={() => handleToggleSection('personalProjectSessions')}
            onAutoExpandPersonalSessions={() => handleAutoExpandSection('personalProjectSessions')}
            splitRatio={ctrl.splitRatio?.bots}
            onSplitRatioChange={(ratio) => onSetSplitRatio('bots', ratio)}
            onSplitRatioReset={() => onSetSplitRatio('bots', null)}
            onScroll={handleActiveScroll}
            onDragStateChange={handleSplitDraggingChange}
            onMouseLeave={handleHoverEnd}
            footerSlot={paletteHint}
            sessionMenuHandlers={sessionMenuHandlers}
          />
        ) : (
          <MinimalSidebarWorkingViewList
            workingView={ctrl.workingView}
            query={ctrl.query}
            now={ctrl.now}
            showMachineBadge={ctrl.effectiveDevice === 'all'}
            activeDevice={ctrl.effectiveDevice}
            botGroups={ctrl.botView.groups}
            onSelectRow={ctrl.handleSelectRow}
            onSelectBackground={ctrl.handleSelectWorkingBackground}
            onClearQuery={() => ctrl.handleQueryChange('')}
            onResetDevice={() => ctrl.handleSelectDevice('all')}
            onHoverStart={handleHoverStart}
            onHoverEnd={handleHoverEnd}
            onScroll={handleActiveScroll}
            onMouseLeave={handleHoverEnd}
            footerSlot={paletteHint}
            sessionMenuHandlers={sessionMenuHandlers}
            botChatMenuHandlers={botChatMenuHandlers}
            botMenuHandlers={botMenuHandlers}
          />
        )}

        {!workingViewActive ? (
          <MinimalSidebarSettledDrawer
            {...rowProps}
            rows={ctrl.projectTree.settledRows}
            open={sessionsView ? ctrl.archiveDrawerOpen : ctrl.settledBotChatsOpen}
            onToggle={() => handleToggleSection(sessionsView ? 'archive' : 'settledBotChats')}
            onScroll={hidePeekImmediate}
          />
        ) : null}
        {botsView ? (
          <MinimalSidebarBottomDrawer
            title={t('minimalSidebar.sectionInactiveBots', 'Inactive bots')}
            count={ctrl.botView.inactiveGroups.length}
            open={ctrl.inactiveDrawerOpen}
            icon={<Moon className="size-3.5" />}
            emptyText={t('minimalSidebar.emptyInactiveBots', 'No inactive bots')}
            onToggle={() => handleToggleSection('inactiveBots')}
            onScroll={hidePeekImmediate}
            onMouseLeave={handleHoverEnd}
          >
            <MinimalSidebarBotGroupList
              {...botListProps}
              groups={ctrl.botView.inactiveGroups}
              variant="inactive"
            />
          </MinimalSidebarBottomDrawer>
        ) : null}
      </MinimalSidebarDrag>

      <MinimalSidebarFooter counts={ctrl.scopedCounts} onExitToClassic={ctrl.handleExitToClassic} />

      <MinimalSidebarHoverPeek
        peek={peek}
        onOpenAttributedItem={(bot, uid) => {
          hidePeekImmediate()
          openMinimalSidebarAttributedItem(bot, uid, onOpenTarget)
        }}
        onMouseEnter={ctrl.peekControls.handlePeekMouseEnter}
        onMouseLeave={ctrl.peekControls.handlePeekMouseLeave}
        onFocusIn={ctrl.peekControls.handlePeekFocusIn}
        onFocusOut={ctrl.peekControls.handlePeekFocusOut}
      />

      {ctrl.newBotOpen ? (
        <LazyNewBotDialog open onOpenChange={(next) => ctrl.setNewBotOpen(next)} />
      ) : null}

      <LazyPixelAvatarStudioHost bot={pixelAvatarBot} onClose={() => setPixelAvatarBot(null)} />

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
