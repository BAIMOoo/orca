import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Moon } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useOptionalShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { LazyPixelAvatarStudioHost } from '@/components/pixel-avatars/lazy-pixel-avatar-studio-host'
import type { Bot } from '../../../../shared/bot-types'
import { openMinimalSidebarAttributedItem } from './minimal-sidebar-navigation'
import { readMinimalSidebarPrefs } from './minimal-sidebar-prefs'
import { canHandleMinimalSidebarSlashShortcut } from './minimal-sidebar-search'
import {
  MinimalSidebarOwner,
  useMinimalSidebarHasOwnerProvider,
  useMinimalSidebarSharedOwner
} from './MinimalSidebarSharedOwnerProvider'
import { MinimalSidebarBottomDrawer } from './MinimalSidebarBottomDrawer'
import { MinimalSidebarBotGroupList, MinimalSidebarBotsView } from './MinimalSidebarBotsView'
import { MinimalSidebarDrag } from './MinimalSidebarDrag'
import { MinimalSidebarFooter } from './MinimalSidebarFooter'
import { MinimalSidebarHeader } from './MinimalSidebarHeader'
import { MinimalSidebarOwnerDialogs } from './MinimalSidebarOwnerDialogs'
import { MinimalSidebarHoverPeekPresence } from './MinimalSidebarHoverPeekPresence'
import { MinimalSidebarProjectsView } from './MinimalSidebarProjectsView'
import {
  MinimalSidebarRowArrivalProvider,
  useMinimalSidebarRowArrivals
} from './MinimalSidebarRowArrivalContext'
import { MinimalSidebarSettledDrawer } from './MinimalSidebarSettledDrawer'
import { MinimalSidebarViewStage } from './MinimalSidebarViewStage'
import { MinimalSidebarWorkingViewList } from './MinimalSidebarWorkingView'
import type {
  MinimalSidebarFallbackGroupKey,
  MinimalSidebarRow,
  MinimalSidebarView
} from './minimal-sidebar-types'
import { useMinimalSidebarMenuHandlers } from './use-minimal-sidebar-menu-handlers'
import { useMinimalSidebarViewScroll } from './use-minimal-sidebar-view-scroll'
import './minimal-sidebar.css'

export { canHandleMinimalSidebarSlashShortcut }

export default function MinimalSidebar(props: { onOpenTarget: () => void }): React.JSX.Element {
  const hasOwner = useMinimalSidebarHasOwnerProvider()
  return hasOwner ? (
    <OwnedMinimalSidebar {...props} />
  ) : (
    <MinimalSidebarOwner sidebarOpen onOpenTarget={props.onOpenTarget}>
      <OwnedMinimalSidebar {...props} />
    </MinimalSidebarOwner>
  )
}

function OwnedMinimalSidebar(props: { onOpenTarget: () => void }): React.JSX.Element | null {
  const owner = useMinimalSidebarSharedOwner()
  return owner ? <MinimalSidebarView owner={owner} {...props} /> : null
}

function MinimalSidebarView({
  onOpenTarget,
  owner
}: {
  onOpenTarget: () => void
  owner: NonNullable<ReturnType<typeof useMinimalSidebarSharedOwner>>
}): React.JSX.Element {
  const t = useTranslate()
  const paletteShortcut = useOptionalShortcutLabel('worktree.palette')
  const { rootRef, searchInputRef, controller: ctrl, bindOpenTarget } = owner
  useEffect(() => bindOpenTarget(onOpenTarget), [bindOpenTarget, onOpenTarget])
  const [pixelAvatarBot, setPixelAvatarBot] = useState<Bot | null>(null)
  const {
    peek,
    dismissImmediate,
    hidePeekImmediate,
    handleHoverStart: showPeek,
    handleHoverEnd,
    handleTogglePinnedPeek
  } = ctrl.peekControls
  const pinnedPeekRowId = peek?.pinned ? peek.row.id : null
  const {
    menuActions,
    handleSelectView: selectView,
    handleToggleSection,
    handleSettleRow,
    handleRestoreRow,
    onSetSplitRatio
  } = ctrl
  const activeView = ctrl.prefs.view
  const draggingRef = useRef(false)
  const draggingSourcesRef = useRef({ row: false, split: false })
  const [isDragging, setIsDragging] = useState(false)
  const { arrivals, markRowArrival, clearArrivals } = useMinimalSidebarRowArrivals()
  const { captureScroll, isScrolled, scrollToTop } = useMinimalSidebarViewScroll(
    rootRef,
    activeView
  )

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
      const nextDragging = draggingSourcesRef.current.row || draggingSourcesRef.current.split
      draggingRef.current = nextDragging
      setIsDragging((prev) => (prev === nextDragging ? prev : nextDragging))
      if (dragging) {
        clearArrivals()
        hidePeekImmediate()
      }
    },
    [clearArrivals, hidePeekImmediate]
  )
  const handleRowDraggingChange = useCallback(
    (dragging: boolean) => setDragSource('row', dragging),
    [setDragSource]
  )
  const handleSplitDraggingChange = useCallback(
    (dragging: boolean) => setDragSource('split', dragging),
    [setDragSource]
  )

  const handleSettleRowWithMotion = useCallback(
    (row: MinimalSidebarRow) =>
      handleSettleRow(row, {
        onCommitted: () => {
          if (!draggingRef.current) {
            markRowArrival(row, 'settle')
          }
        }
      }),
    [handleSettleRow, markRowArrival]
  )

  const handleRestoreRowWithMotion = useCallback(
    (row: MinimalSidebarRow) => {
      handleRestoreRow(row, {
        onCommitted: () => {
          if (!draggingRef.current) {
            markRowArrival(row, 'restore')
          }
        }
      })
    },
    [handleRestoreRow, markRowArrival]
  )

  const handlePinRowArrival = useCallback(
    (row: MinimalSidebarRow) => {
      if (!draggingRef.current) {
        markRowArrival(row, 'pin')
      }
    },
    [markRowArrival]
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

  const {
    deviceMenuHandlers,
    projectMenuHandlers,
    sessionMenuHandlers,
    botMenuHandlers,
    botChatMenuHandlers
  } = useMinimalSidebarMenuHandlers(ctrl, setPixelAvatarBot, {
    onSettleRow: handleSettleRowWithMotion,
    onRestoreRow: handleRestoreRowWithMotion,
    onPinRowArrival: handlePinRowArrival
  })

  const sessionsView = activeView === 'status'
  const botsView = activeView === 'bots'
  const workingViewActive = activeView === 'working'
  const rowProps = {
    query: ctrl.query,
    now: ctrl.now,
    onSelect: ctrl.activateRow,
    onMarkRead: ctrl.markRowRead,
    onSettle: handleSettleRowWithMotion,
    onRestore: handleRestoreRowWithMotion,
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
    onSelectBot: ctrl.activateBot,
    onSelectRow: ctrl.activateRow,
    onMarkRowRead: ctrl.markRowRead,
    onSettleRow: handleSettleRowWithMotion,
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
    <div
      ref={rootRef}
      className="orca-ms-root"
      data-minimal-sidebar=""
      data-ms-dragging={isDragging ? 'true' : undefined}
    >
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

      <MinimalSidebarRowArrivalProvider value={arrivals}>
        <MinimalSidebarDrag
          disabled={ctrl.hasSearchQuery || workingViewActive}
          onReorder={ctrl.handleReorderManualOrder}
          onSettle={ctrl.handleDragSettleRow}
          onRestore={ctrl.handleRestoreRow}
          onDraggingChange={handleRowDraggingChange}
        >
          <MinimalSidebarViewStage
            activeView={activeView}
            isScrolled={isScrolled}
            isDragging={isDragging}
            query={ctrl.query}
            onQueryChange={ctrl.handleQueryChange}
            onScrollToTop={scrollToTop}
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
                onAutoExpandPersonalSessions={() =>
                  handleAutoExpandSection('personalProjectSessions')
                }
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
                onSelectRow={ctrl.activateRow}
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
          </MinimalSidebarViewStage>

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
      </MinimalSidebarRowArrivalProvider>

      <MinimalSidebarFooter counts={ctrl.scopedCounts} onExitToClassic={ctrl.handleExitToClassic} />

      <MinimalSidebarHoverPeekPresence
        peek={peek}
        immediateDismiss={dismissImmediate}
        onOpenAttributedItem={(bot, uid) => {
          hidePeekImmediate()
          openMinimalSidebarAttributedItem(bot, uid, onOpenTarget)
        }}
        onMouseEnter={ctrl.peekControls.handlePeekMouseEnter}
        onMouseLeave={ctrl.peekControls.handlePeekMouseLeave}
        onFocusIn={ctrl.peekControls.handlePeekFocusIn}
        onFocusOut={ctrl.peekControls.handlePeekFocusOut}
      />

      <MinimalSidebarOwnerDialogs controller={ctrl} />
      <LazyPixelAvatarStudioHost bot={pixelAvatarBot} onClose={() => setPixelAvatarBot(null)} />
    </div>
  )
}
