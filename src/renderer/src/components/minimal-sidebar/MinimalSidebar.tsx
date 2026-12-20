import React, {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from 'react'
import {
  readPrefersReducedMotion,
  usePrefersReducedMotion
} from '@/hooks/theme/usePrefersReducedMotion'
import { useTranslate } from '@/i18n/use-translate'
import { useOptionalShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { LazyPixelAvatarStudioHost } from '@/components/pixel-avatars/lazy-pixel-avatar-studio-host'
import type { Bot } from '../../../../shared/bot-types'
import { openMinimalSidebarAttributedItem } from './minimal-sidebar-navigation'
import { readMinimalSidebarPrefs } from './minimal-sidebar-prefs'
import { canHandleMinimalSidebarSlashShortcut } from './minimal-sidebar-search'
import {
  readThemeTransitionDisabled,
  subscribeThemeTransitionDisabled
} from './minimal-sidebar-walnut-deck'
import {
  MinimalSidebarOwner,
  useMinimalSidebarHasOwnerProvider,
  useMinimalSidebarSharedOwner
} from './MinimalSidebarSharedOwnerProvider'
import { MinimalSidebarDrag } from './MinimalSidebarDrag'
import { MinimalSidebarFooter } from './MinimalSidebarFooter'
import { MinimalSidebarHeader } from './MinimalSidebarHeader'
import { MinimalSidebarOwnerDialogs } from './MinimalSidebarOwnerDialogs'
import { MinimalSidebarHoverPeekPresence } from './MinimalSidebarHoverPeekPresence'
import {
  MinimalSidebarRowArrivalProvider,
  useMinimalSidebarRowArrivals
} from './MinimalSidebarRowArrivalContext'
import {
  MinimalSidebarDrawers,
  MinimalSidebarStageBody,
  useMinimalSidebarListProps
} from './MinimalSidebarViewContent'
import { MinimalSidebarViewStage } from './MinimalSidebarViewStage'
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
  const prefersReduced = usePrefersReducedMotion()
  const themeTransitionDisabled = useSyncExternalStore(
    subscribeThemeTransitionDisabled,
    readThemeTransitionDisabled,
    () => false
  )
  const draggingRef = useRef(false)
  const draggingSourcesRef = useRef({ row: false, split: false })
  const [isDragging, setIsDragging] = useState(false)
  const [trackedView, setTrackedView] = useState<MinimalSidebarView>(activeView)
  const [instantSwitch, setInstantSwitch] = useState(false)
  if (trackedView !== activeView) {
    setTrackedView(activeView)
    if (instantSwitch) {
      setInstantSwitch(false)
    }
  }
  const deferredView = useDeferredValue(activeView)
  const immediateSwitch =
    prefersReduced ||
    readPrefersReducedMotion() ||
    themeTransitionDisabled ||
    isDragging ||
    ctrl.hasSearchQuery ||
    instantSwitch
  const renderedView = immediateSwitch ? activeView : deferredView
  const deferFrozen = renderedView !== activeView

  const { arrivals, markRowArrival, clearArrivals } = useMinimalSidebarRowArrivals()
  const { captureScroll, isScrolled, scrollToTop } = useMinimalSidebarViewScroll(
    rootRef,
    renderedView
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
      captureScroll(renderedView)
      selectView(nextView)
    },
    [activeView, captureScroll, renderedView, selectView]
  )

  const handleCancelStageMotion = useCallback(() => {
    setInstantSwitch(true)
  }, [])

  const handleActiveScroll = useCallback(() => {
    hidePeekImmediate()
    captureScroll(renderedView)
  }, [captureScroll, hidePeekImmediate, renderedView])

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

  const { rowProps, botListProps } = useMinimalSidebarListProps({
    ctrl,
    pinnedPeekRowId,
    handleHoverStart,
    handleHoverEnd,
    handleTogglePinnedPeek,
    handleSettleRowWithMotion,
    handleRestoreRowWithMotion,
    sessionMenuHandlers,
    botMenuHandlers,
    botChatMenuHandlers
  })
  const paletteHint = useMemo(
    () =>
      ctrl.hasSearchQuery ? (
        <button type="button" className="orca-ms-palette-hint" onClick={ctrl.handleOpenPalette}>
          {paletteShortcut
            ? t(
                'minimalSidebar.searchAllInPalette',
                'Open Orca quick jump for more ({{shortcut}})…',
                {
                  shortcut: paletteShortcut
                }
              )
            : t('minimalSidebar.searchAllInPaletteNoShortcut', 'Open Orca quick jump for more…')}
        </button>
      ) : null,
    [ctrl.handleOpenPalette, ctrl.hasSearchQuery, paletteShortcut, t]
  )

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
          disabled={ctrl.hasSearchQuery || renderedView === 'working' || activeView === 'working'}
          onReorder={ctrl.handleReorderManualOrder}
          onSettle={ctrl.handleDragSettleRow}
          onRestore={ctrl.handleRestoreRow}
          onDraggingChange={handleRowDraggingChange}
        >
          <MinimalSidebarViewStage
            activeView={activeView}
            renderedView={renderedView}
            isScrolled={isScrolled}
            isDragging={isDragging}
            hasSearchQuery={ctrl.hasSearchQuery}
            query={ctrl.query}
            onQueryChange={ctrl.handleQueryChange}
            onScrollToTop={scrollToTop}
            onCancelMotion={handleCancelStageMotion}
          >
            <MinimalSidebarStageBody
              view={renderedView}
              deferFrozen={deferFrozen}
              projectTree={ctrl.projectTree}
              botView={ctrl.botView}
              workingView={ctrl.workingView}
              folds={ctrl.prefs.folds}
              splitRatio={ctrl.splitRatio}
              effectiveDevice={ctrl.effectiveDevice}
              query={ctrl.query}
              now={ctrl.now}
              rowProps={rowProps}
              botListProps={botListProps}
              paletteHint={paletteHint}
              projectMenuHandlers={projectMenuHandlers}
              sessionMenuHandlers={sessionMenuHandlers}
              botChatMenuHandlers={botChatMenuHandlers}
              botMenuHandlers={botMenuHandlers}
              onToggleProject={ctrl.handleToggleProject}
              onToggleSection={handleToggleSection}
              onAutoExpandSection={handleAutoExpandSection}
              onNewProjectSession={ctrl.handleNewProjectSession}
              onSetSplitRatio={onSetSplitRatio}
              onSelectRow={ctrl.activateRow}
              onSelectWorkingBackground={ctrl.handleSelectWorkingBackground}
              onQueryChange={ctrl.handleQueryChange}
              onSelectDevice={ctrl.handleSelectDevice}
              onScroll={handleActiveScroll}
              onSplitDraggingChange={handleSplitDraggingChange}
              onHoverStart={handleHoverStart}
              onHoverEnd={handleHoverEnd}
            />
          </MinimalSidebarViewStage>

          <MinimalSidebarDrawers
            view={renderedView}
            activeView={activeView}
            deferFrozen={deferFrozen}
            settledRows={ctrl.projectTree.settledRows}
            archiveDrawerOpen={ctrl.archiveDrawerOpen}
            settledBotChatsOpen={ctrl.settledBotChatsOpen}
            inactiveGroups={ctrl.botView.inactiveGroups}
            inactiveDrawerOpen={ctrl.inactiveDrawerOpen}
            rowProps={rowProps}
            botListProps={botListProps}
            onToggleSection={handleToggleSection}
            onHidePeekImmediate={hidePeekImmediate}
            onHoverEnd={handleHoverEnd}
          />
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
