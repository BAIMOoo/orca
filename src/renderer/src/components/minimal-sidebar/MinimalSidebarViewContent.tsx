import React, { useMemo } from 'react'
import { Moon } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { MinimalSidebarBottomDrawer } from './MinimalSidebarBottomDrawer'
import { MinimalSidebarBotGroupList, MinimalSidebarBotsView } from './MinimalSidebarBotsView'
import type {
  MinimalSidebarBotChatMenuHandlers,
  MinimalSidebarBotMenuHandlers
} from './MinimalSidebarBotMenus'
import type {
  MinimalSidebarProjectMenuHandlers,
  MinimalSidebarSessionMenuHandlers
} from './MinimalSidebarContextMenus'
import type { MinimalSidebarConversationProps } from './MinimalSidebarConversations'
import { MinimalSidebarProjectsView } from './MinimalSidebarProjectsView'
import { MinimalSidebarSettledDrawer } from './MinimalSidebarSettledDrawer'
import { MinimalSidebarWorkingViewList } from './MinimalSidebarWorkingView'
import type {
  MinimalSidebarBotGroup,
  MinimalSidebarDeviceScope,
  MinimalSidebarFallbackGroupKey,
  MinimalSidebarFolds,
  MinimalSidebarProject,
  MinimalSidebarRow,
  MinimalSidebarSectionFoldKey,
  MinimalSidebarSplitView,
  MinimalSidebarView
} from './minimal-sidebar-types'
import type {
  MinimalSidebarWorkingBackground,
  MinimalSidebarWorkingView
} from './minimal-sidebar-working-view'
import type { useMinimalSidebarController } from './use-minimal-sidebar-controller'

type Controller = ReturnType<typeof useMinimalSidebarController>

export type MinimalSidebarBotListSharedProps = {
  readonly expandedBotKeys: ReadonlySet<string>
  readonly query: string
  readonly now: number
  readonly onToggleBot: (botKey: string, currentlyOpen: boolean) => void
  readonly onSelectBot: (
    group: MinimalSidebarBotGroup,
    currentlyOpen: boolean,
    clickCount?: number
  ) => void
  readonly onSelectRow: (row: MinimalSidebarRow, clickCount?: number) => void
  readonly onMarkRowRead: (row: MinimalSidebarRow) => void
  readonly onSettleRow: (row: MinimalSidebarRow) => Promise<boolean>
  readonly onHoverStart: (row: MinimalSidebarRow, element: HTMLElement) => void
  readonly onHoverEnd: () => void
  readonly pinnedPeekRowId: string | null
  readonly onInspectAttributedItems: (
    row: MinimalSidebarRow,
    rowElement: HTMLElement,
    triggerElement: HTMLElement
  ) => void
  readonly botMenuHandlers: MinimalSidebarBotMenuHandlers
  readonly botChatMenuHandlers: MinimalSidebarBotChatMenuHandlers
}

export function useMinimalSidebarListProps({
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
}: {
  readonly ctrl: Controller
  readonly pinnedPeekRowId: string | null
  readonly handleHoverStart: (row: MinimalSidebarRow, element: HTMLElement) => void
  readonly handleHoverEnd: () => void
  readonly handleTogglePinnedPeek: (
    row: MinimalSidebarRow,
    rowElement: HTMLElement,
    triggerElement: HTMLElement
  ) => void
  readonly handleSettleRowWithMotion: (row: MinimalSidebarRow) => Promise<boolean>
  readonly handleRestoreRowWithMotion: (row: MinimalSidebarRow) => void
  readonly sessionMenuHandlers: MinimalSidebarSessionMenuHandlers
  readonly botMenuHandlers: MinimalSidebarBotMenuHandlers
  readonly botChatMenuHandlers: MinimalSidebarBotChatMenuHandlers
}) {
  const rowProps = useMemo<MinimalSidebarConversationProps>(
    () => ({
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
    }),
    [
      botChatMenuHandlers,
      ctrl.activateRow,
      ctrl.markRowRead,
      ctrl.now,
      ctrl.query,
      handleHoverEnd,
      handleHoverStart,
      handleRestoreRowWithMotion,
      handleSettleRowWithMotion,
      handleTogglePinnedPeek,
      pinnedPeekRowId,
      sessionMenuHandlers
    ]
  )
  const botListProps = useMemo<MinimalSidebarBotListSharedProps>(
    () => ({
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
    }),
    [
      botChatMenuHandlers,
      botMenuHandlers,
      ctrl.activateBot,
      ctrl.activateRow,
      ctrl.expandedBotKeys,
      ctrl.handleToggleBot,
      ctrl.markRowRead,
      ctrl.now,
      ctrl.query,
      handleHoverEnd,
      handleHoverStart,
      handleSettleRowWithMotion,
      handleTogglePinnedPeek,
      pinnedPeekRowId
    ]
  )
  return { rowProps, botListProps }
}

type DualBotViewSlice = {
  readonly groups: readonly MinimalSidebarBotGroup[]
  readonly activeGroups: readonly MinimalSidebarBotGroup[]
  readonly inactiveGroups: readonly MinimalSidebarBotGroup[]
  readonly personalProjectSessions: readonly MinimalSidebarRow[]
}

type ProjectTreeSlice = {
  readonly projects: readonly MinimalSidebarProject[]
  readonly unboundBotSessions: readonly MinimalSidebarRow[]
}

export type MinimalSidebarStageBodyProps = {
  readonly view: MinimalSidebarView
  readonly deferFrozen: boolean
  readonly projectTree: ProjectTreeSlice
  readonly botView: DualBotViewSlice
  readonly workingView: MinimalSidebarWorkingView
  readonly folds: MinimalSidebarFolds
  readonly splitRatio: Readonly<Partial<Record<MinimalSidebarSplitView, number>>> | undefined
  readonly effectiveDevice: MinimalSidebarDeviceScope
  readonly query: string
  readonly now: number
  readonly rowProps: MinimalSidebarConversationProps
  readonly botListProps: MinimalSidebarBotListSharedProps
  readonly paletteHint: React.ReactNode
  readonly projectMenuHandlers: MinimalSidebarProjectMenuHandlers
  readonly sessionMenuHandlers: MinimalSidebarSessionMenuHandlers
  readonly botChatMenuHandlers: MinimalSidebarBotChatMenuHandlers
  readonly botMenuHandlers: MinimalSidebarBotMenuHandlers
  readonly onToggleProject: (projectKey: string) => void
  readonly onToggleSection: (section: MinimalSidebarSectionFoldKey) => void
  readonly onAutoExpandSection: (section: MinimalSidebarFallbackGroupKey) => void
  readonly onNewProjectSession: (project: MinimalSidebarProject) => void
  readonly onSetSplitRatio: (view: MinimalSidebarSplitView, ratio: number | null) => void
  readonly onSelectRow: (row: MinimalSidebarRow, clickCount?: number) => void
  readonly onSelectWorkingBackground: (item: MinimalSidebarWorkingBackground) => void
  readonly onQueryChange: (value: string) => void
  readonly onSelectDevice: (device: MinimalSidebarDeviceScope) => void
  readonly onScroll: () => void
  readonly onSplitDraggingChange: (dragging: boolean) => void
  readonly onHoverStart: (row: MinimalSidebarRow, element: HTMLElement) => void
  readonly onHoverEnd: () => void
}

export type MinimalSidebarDrawersProps = {
  readonly view: MinimalSidebarView
  readonly activeView: MinimalSidebarView
  readonly deferFrozen: boolean
  readonly settledRows: readonly MinimalSidebarRow[]
  readonly archiveDrawerOpen: boolean
  readonly settledBotChatsOpen: boolean
  readonly inactiveGroups: readonly MinimalSidebarBotGroup[]
  readonly inactiveDrawerOpen: boolean
  readonly rowProps: MinimalSidebarConversationProps
  readonly botListProps: MinimalSidebarBotListSharedProps
  readonly onToggleSection: (section: MinimalSidebarSectionFoldKey) => void
  readonly onHidePeekImmediate: () => void
  readonly onHoverEnd: () => void
}

function shallowPropsEqual<P extends object>(prev: P, next: P): boolean {
  const nextEntries = Object.entries(next)
  return (
    nextEntries.length === Object.keys(prev).length &&
    nextEntries.every(
      ([key, value]) => Object.hasOwn(prev, key) && Object.is(Reflect.get(prev, key), value)
    )
  )
}

// Why: freeze the outgoing hidden stage during Frame 0 of a deferred view switch.
function areDeferredViewPropsEqual<
  P extends { readonly view: MinimalSidebarView; readonly deferFrozen: boolean }
>(prev: P, next: P): boolean {
  return (next.deferFrozen && prev.view === next.view) || shallowPropsEqual(prev, next)
}

function areDrawerPropsEqual(
  prev: MinimalSidebarDrawersProps,
  next: MinimalSidebarDrawersProps
): boolean {
  const samePending =
    next.deferFrozen &&
    prev.deferFrozen &&
    prev.view === next.view &&
    prev.activeView === next.activeView
  return samePending || shallowPropsEqual(prev, next)
}

export const MinimalSidebarStageBody = React.memo(function MinimalSidebarStageBody({
  view,
  projectTree,
  botView,
  workingView,
  folds,
  splitRatio,
  effectiveDevice,
  query,
  now,
  rowProps,
  botListProps,
  paletteHint,
  projectMenuHandlers,
  sessionMenuHandlers,
  botChatMenuHandlers,
  botMenuHandlers,
  onToggleProject,
  onToggleSection,
  onAutoExpandSection,
  onNewProjectSession,
  onSetSplitRatio,
  onSelectRow,
  onSelectWorkingBackground,
  onQueryChange,
  onSelectDevice,
  onScroll,
  onSplitDraggingChange,
  onHoverStart,
  onHoverEnd
}: MinimalSidebarStageBodyProps): React.JSX.Element {
  if (view === 'status') {
    return (
      <MinimalSidebarProjectsView
        projects={projectTree.projects}
        unboundBotSessions={projectTree.unboundBotSessions}
        unboundBotsOpen={Boolean(folds.unboundBotSessions)}
        showMachineBadge={effectiveDevice === 'all'}
        collapsedProjectKeys={folds.collapsedProjectKeys}
        onToggleProject={onToggleProject}
        onToggleUnboundBots={() => onToggleSection('unboundBotSessions')}
        onAutoExpandUnboundBots={() => onAutoExpandSection('unboundBotSessions')}
        onNewProjectSession={onNewProjectSession}
        splitRatio={splitRatio?.status}
        onSplitRatioChange={(ratio) => onSetSplitRatio('status', ratio)}
        onSplitRatioReset={() => onSetSplitRatio('status', null)}
        onScroll={onScroll}
        onDragStateChange={onSplitDraggingChange}
        onMouseLeave={onHoverEnd}
        footerSlot={paletteHint}
        projectMenuHandlers={projectMenuHandlers}
        rowProps={rowProps}
      />
    )
  }

  if (view === 'bots') {
    return (
      <MinimalSidebarBotsView
        {...botListProps}
        groups={botView.activeGroups}
        hasInactiveBots={botView.inactiveGroups.length > 0}
        personalProjectSessions={botView.personalProjectSessions}
        personalSessionsOpen={Boolean(folds.personalProjectSessions)}
        onTogglePersonalSessions={() => onToggleSection('personalProjectSessions')}
        onAutoExpandPersonalSessions={() => onAutoExpandSection('personalProjectSessions')}
        splitRatio={splitRatio?.bots}
        onSplitRatioChange={(ratio) => onSetSplitRatio('bots', ratio)}
        onSplitRatioReset={() => onSetSplitRatio('bots', null)}
        onScroll={onScroll}
        onDragStateChange={onSplitDraggingChange}
        onMouseLeave={onHoverEnd}
        footerSlot={paletteHint}
        sessionMenuHandlers={sessionMenuHandlers}
      />
    )
  }

  return (
    <MinimalSidebarWorkingViewList
      workingView={workingView}
      query={query}
      now={now}
      showMachineBadge={effectiveDevice === 'all'}
      activeDevice={effectiveDevice}
      botGroups={botView.groups}
      onSelectRow={onSelectRow}
      onSelectBackground={onSelectWorkingBackground}
      onClearQuery={() => onQueryChange('')}
      onResetDevice={() => onSelectDevice('all')}
      onHoverStart={onHoverStart}
      onHoverEnd={onHoverEnd}
      onScroll={onScroll}
      onMouseLeave={onHoverEnd}
      footerSlot={paletteHint}
      sessionMenuHandlers={sessionMenuHandlers}
      botChatMenuHandlers={botChatMenuHandlers}
      botMenuHandlers={botMenuHandlers}
    />
  )
}, areDeferredViewPropsEqual)

export const MinimalSidebarDrawers = React.memo(function MinimalSidebarDrawers({
  view,
  activeView,
  deferFrozen,
  settledRows,
  archiveDrawerOpen,
  settledBotChatsOpen,
  inactiveGroups,
  inactiveDrawerOpen,
  rowProps,
  botListProps,
  onToggleSection,
  onHidePeekImmediate,
  onHoverEnd
}: MinimalSidebarDrawersProps): React.JSX.Element | null {
  const t = useTranslate()
  const sessionsView = activeView === 'status'
  const showSettled = activeView !== 'working' && (!deferFrozen || view !== 'working')
  const showInactive = activeView === 'bots' && (!deferFrozen || view === 'bots')
  if (!showSettled && !showInactive) {
    return null
  }

  return (
    <>
      {showSettled ? (
        <MinimalSidebarSettledDrawer
          {...rowProps}
          rows={settledRows}
          open={deferFrozen ? false : sessionsView ? archiveDrawerOpen : settledBotChatsOpen}
          inert={deferFrozen}
          onToggle={() => onToggleSection(sessionsView ? 'archive' : 'settledBotChats')}
          onScroll={onHidePeekImmediate}
        />
      ) : null}
      {showInactive ? (
        <MinimalSidebarBottomDrawer
          title={t('minimalSidebar.sectionInactiveBots', 'Inactive bots')}
          count={inactiveGroups.length}
          open={deferFrozen ? false : inactiveDrawerOpen}
          inert={deferFrozen}
          icon={<Moon className="size-3.5" />}
          emptyText={t('minimalSidebar.emptyInactiveBots', 'No inactive bots')}
          onToggle={() => onToggleSection('inactiveBots')}
          onScroll={onHidePeekImmediate}
          onMouseLeave={onHoverEnd}
        >
          <MinimalSidebarBotGroupList
            {...botListProps}
            groups={inactiveGroups}
            variant="inactive"
          />
        </MinimalSidebarBottomDrawer>
      ) : null}
    </>
  )
}, areDrawerPropsEqual)
