import React, { useRef } from 'react'
import { Archive, Moon } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useOptionalShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { canHandleMinimalSidebarSlashShortcut } from './minimal-sidebar-search'
import { MinimalSidebarBotSubscriptions } from './MinimalSidebarBotSubscriptions'
import { MinimalSidebarBottomDrawer } from './MinimalSidebarBottomDrawer'
import { MinimalSidebarBotGroupList, MinimalSidebarBotsView } from './MinimalSidebarBotsView'
import { MinimalSidebarFooter } from './MinimalSidebarFooter'
import { MinimalSidebarHeader } from './MinimalSidebarHeader'
import { MinimalSidebarHoverPeek } from './MinimalSidebarHoverPeek'
import { MinimalSidebarRowItem } from './MinimalSidebarRow'
import { MinimalSidebarStatusView } from './MinimalSidebarStatusView'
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
    handlePeekMouseEnter,
    handlePeekMouseLeave
  } = ctrl.peekControls

  return (
    <div ref={rootRef} className="orca-ms-root" data-minimal-sidebar="">
      <MinimalSidebarBotSubscriptions
        bots={ctrl.botsInDeviceScope}
        itemsSubscribedBotKeys={ctrl.itemsSubscribedBotKeys}
        chatSubscribedBotKeys={ctrl.chatSubscribedBotKeys}
        cache={ctrl.liveCache}
      />

      <MinimalSidebarHeader
        view={ctrl.prefs.view}
        onlyAttention={ctrl.prefs.onlyAttention}
        urgentCount={ctrl.scopedCounts.urgent}
        botCount={ctrl.botsInDeviceScope.length}
        devices={ctrl.devices}
        activeDevice={ctrl.effectiveDevice}
        query={ctrl.query}
        searchInputRef={searchInputRef}
        onSelectView={ctrl.handleSelectView}
        onToggleOnlyAttention={ctrl.handleToggleOnlyAttention}
        onSelectDevice={ctrl.handleSelectDevice}
        onQueryChange={ctrl.handleQueryChange}
        onOpenPalette={ctrl.handleOpenPalette}
      />

      <div
        className="orca-ms-scroll scrollbar-sleek"
        onMouseLeave={handleHoverEnd}
        onScroll={hidePeekImmediate}
      >
        {ctrl.prefs.view === 'status' ? (
          <MinimalSidebarStatusView
            buckets={ctrl.statusBuckets}
            folds={ctrl.prefs.folds}
            onlyAttention={ctrl.prefs.onlyAttention}
            query={ctrl.query}
            now={ctrl.now}
            onToggleSection={ctrl.handleToggleSection}
            onSelectRow={ctrl.handleSelectRow}
            onSettleRow={ctrl.handleSettleRow}
            onHoverStart={handleHoverStart}
            onHoverEnd={handleHoverEnd}
          />
        ) : (
          <MinimalSidebarBotsView
            groups={ctrl.botView.activeGroups}
            hasInactiveBots={ctrl.botView.inactiveGroups.length > 0}
            standaloneRows={ctrl.botView.standaloneRows}
            expandedBotKeys={ctrl.expandedBotKeys}
            query={ctrl.query}
            now={ctrl.now}
            onToggleBot={ctrl.handleToggleBot}
            onSelectBot={ctrl.handleSelectBot}
            onSelectRow={ctrl.handleSelectRow}
            onHoverStart={handleHoverStart}
            onHoverEnd={handleHoverEnd}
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

      {ctrl.prefs.view === 'status' && !ctrl.prefs.onlyAttention ? (
        <MinimalSidebarBottomDrawer
          title={t('minimalSidebar.sectionRecent', 'Settled')}
          count={ctrl.statusBuckets.archive.length}
          open={ctrl.archiveDrawerOpen}
          icon={<Archive className="size-[13px]" />}
          emptyText={t('minimalSidebar.emptyRecent', 'No settled sessions')}
          onToggle={() => ctrl.handleToggleSection('archive')}
          onScroll={hidePeekImmediate}
          onMouseLeave={handleHoverEnd}
        >
          {ctrl.statusBuckets.archive.map((row) => (
            <MinimalSidebarRowItem
              key={row.id}
              row={row}
              query={ctrl.query}
              now={ctrl.now}
              action="restore"
              onSelect={ctrl.handleSelectRow}
              onRestore={ctrl.handleRestoreRow}
              onHoverStart={handleHoverStart}
              onHoverEnd={handleHoverEnd}
            />
          ))}
        </MinimalSidebarBottomDrawer>
      ) : null}

      {ctrl.prefs.view === 'bots' &&
      !ctrl.prefs.onlyAttention &&
      ctrl.botView.inactiveGroups.length > 0 ? (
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
            onHoverStart={handleHoverStart}
            onHoverEnd={handleHoverEnd}
          />
        </MinimalSidebarBottomDrawer>
      ) : null}

      <MinimalSidebarFooter
        counts={ctrl.scopedCounts}
        showTempWorktrees={ctrl.prefs.showTempWorktrees}
        onToggleTempWorktrees={ctrl.handleToggleTempWorktrees}
        onExitToClassic={ctrl.handleExitToClassic}
      />

      <MinimalSidebarHoverPeek
        peek={peek}
        onMouseEnter={handlePeekMouseEnter}
        onMouseLeave={handlePeekMouseLeave}
      />
    </div>
  )
}
