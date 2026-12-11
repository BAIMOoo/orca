import React from 'react'
import { Bot as BotIcon, FolderPlus, GitBranch, Plus, Search, SearchCode, X } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { useShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { cn } from '@/lib/class-names'
import {
  MinimalSidebarDeviceMenu,
  type MinimalSidebarDeviceMenuHandlers
} from './MinimalSidebarDeviceMenu'
import type {
  MinimalDeviceDotTone,
  MinimalSidebarDevice,
  MinimalSidebarDeviceScope,
  MinimalSidebarView,
  MinimalUrgentTone
} from './minimal-sidebar-types'

function deviceDotToneClass(tone: MinimalDeviceDotTone): string {
  switch (tone) {
    case 'red':
      return 'is-red'
    case 'yellow':
      return 'is-yellow'
    case 'green':
      return 'is-green'
    case 'blue':
      return 'is-blue'
    case 'online':
      return 'is-online'
    case 'off':
      return 'is-off'
  }
}

function urgentToneClass(tone: MinimalUrgentTone | null): string {
  switch (tone) {
    case 'red':
      return 'is-red'
    case 'yellow':
      return 'is-yellow'
    case 'blue':
      return 'is-blue'
    case 'green':
      return 'is-green'
    case null:
      return ''
  }
}

export const MinimalSidebarHeader = React.memo(function MinimalSidebarHeader({
  view,
  fuseProjectBots,
  sessionUrgentCount,
  sessionWorkingCount = 0,
  sessionUrgentTone = null,
  botCount,
  botUrgentCount,
  botWorkingCount = 0,
  botUrgentTone,
  devices,
  activeDevice,
  query,
  searchInputRef,
  onSelectView,
  onToggleFuseProjectBots,
  onSelectDevice,
  onQueryChange,
  onOpenPalette,
  onOpenAddProject,
  onOpenNewWorkspace,
  onOpenNewBot,
  deviceMenuHandlers
}: {
  view: MinimalSidebarView
  fuseProjectBots: boolean
  sessionUrgentCount: number
  sessionWorkingCount?: number
  sessionUrgentTone?: MinimalUrgentTone | null
  botCount: number
  botUrgentCount: number
  botWorkingCount?: number
  botUrgentTone: MinimalUrgentTone | null
  devices: readonly MinimalSidebarDevice[]
  activeDevice: MinimalSidebarDeviceScope
  query: string
  searchInputRef: React.RefObject<HTMLInputElement | null>
  onSelectView: (view: MinimalSidebarView) => void
  onToggleFuseProjectBots: () => void
  onSelectDevice: (device: MinimalSidebarDeviceScope) => void
  onQueryChange: (value: string) => void
  onOpenPalette: () => void
  onOpenAddProject: () => void
  onOpenNewWorkspace: () => void
  onOpenNewBot: () => void
  deviceMenuHandlers: MinimalSidebarDeviceMenuHandlers
}): React.JSX.Element {
  const t = useTranslate()
  const paletteShortcut = useShortcutLabel('worktree.palette')
  const paletteTitle = t('minimalSidebar.openCommandPalette', 'Quick jump ({{shortcut}})', {
    shortcut: paletteShortcut
  })
  const fusionTitle = fuseProjectBots
    ? t('minimalSidebar.botFusionOnTooltip', 'Project Bots fused into Sessions (click to separate)')
    : t(
        'minimalSidebar.botFusionOffTooltip',
        'Project Bots separated to Bots tab (click to fuse into projects)'
      )

  const handleDeviceWheel = (event: React.WheelEvent<HTMLDivElement>): void => {
    if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
      event.currentTarget.scrollLeft += event.deltaY
    }
  }

  // Reflect working activity in header tab badges when urgent === 0 && working > 0 (B17).
  const sessionBadgeCount = sessionUrgentCount > 0 ? sessionUrgentCount : sessionWorkingCount
  const sessionBadgeTone =
    sessionBadgeCount > 0 ? (sessionUrgentTone ?? (sessionWorkingCount > 0 ? 'blue' : null)) : null
  const botBadgeCount =
    botUrgentCount > 0 ? botUrgentCount : botWorkingCount > 0 ? botWorkingCount : botCount
  const botBadgeTone =
    botUrgentCount > 0 || botWorkingCount > 0
      ? (botUrgentTone ?? (botWorkingCount > 0 ? 'blue' : null))
      : null

  return (
    <div className="orca-ms-top">
      <div className="orca-ms-view-bar">
        <div
          className="orca-ms-view-seg"
          role="tablist"
          aria-label={t('minimalSidebar.viewsLabel', 'Sidebar views')}
        >
          <button
            type="button"
            role="tab"
            aria-selected={view === 'status'}
            className={cn('orca-ms-view-btn', view === 'status' && 'is-active')}
            onClick={() => onSelectView('status')}
          >
            <span>{t('minimalSidebar.viewTodos', 'Sessions')}</span>
            <span className={cn('orca-ms-view-cnt', urgentToneClass(sessionBadgeTone))}>
              {sessionBadgeCount}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === 'bots'}
            className={cn('orca-ms-view-btn', view === 'bots' && 'is-active')}
            onClick={() => onSelectView('bots')}
          >
            <span>{t('minimalSidebar.viewBots', 'Bots')}</span>
            <span className={cn('orca-ms-view-cnt', urgentToneClass(botBadgeTone))}>
              {botBadgeCount}
            </span>
          </button>
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="orca-ms-add-btn"
              aria-label={t('minimalSidebar.createMenuLabel', 'Add project, workspace, or bot')}
              title={t('minimalSidebar.createMenuLabel', 'Add project, workspace, or bot')}
              data-minimal-create-btn=""
            >
              <Plus aria-hidden="true" className="size-3.5" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuItem onSelect={onOpenAddProject}>
              <FolderPlus className="size-3.5" />
              {t('minimalSidebar.createOpenProject', 'Open local / remote project folder…')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onOpenNewWorkspace}>
              <GitBranch className="size-3.5" />
              {t('minimalSidebar.createNewWorktree', 'New branch workspace (Worktree)…')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onOpenNewBot}>
              <BotIcon className="size-3.5" />
              {t('minimalSidebar.createNewBot', 'New Bot…')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div
        className="orca-ms-device-strip"
        role="group"
        aria-label={t('minimalSidebar.deviceFilterLabel', 'Filter by device')}
        onWheel={handleDeviceWheel}
      >
        {devices.map((device) => {
          const isActive = activeDevice === device.id
          return (
            <MinimalSidebarDeviceMenu key={device.id} device={device} handlers={deviceMenuHandlers}>
              <button
                type="button"
                aria-pressed={isActive}
                title={device.fullName}
                className={cn(
                  'orca-ms-dev-pill',
                  isActive && 'is-active',
                  !device.online && 'is-offline'
                )}
                onClick={() => onSelectDevice(device.id)}
              >
                {device.id !== 'all' ? (
                  <span
                    aria-hidden="true"
                    className={cn('orca-ms-dev-dot', deviceDotToneClass(device.dotTone))}
                  />
                ) : null}
                <span>{device.label}</span>
                {device.id !== 'all' && device.urgentCount > 0 ? (
                  <span className={cn('orca-ms-dev-cnt', urgentToneClass(device.countTone))}>
                    {device.urgentCount}
                  </span>
                ) : null}
              </button>
            </MinimalSidebarDeviceMenu>
          )
        })}
      </div>

      <div className="orca-ms-search-row">
        <div className="orca-ms-search-wrap">
          <Search aria-hidden="true" className="orca-ms-search-icon size-3.5" />
          <input
            ref={searchInputRef}
            type="text"
            value={query}
            className="orca-ms-search-input"
            placeholder={t('minimalSidebar.searchPlaceholder', 'Search projects, chats, bots…')}
            aria-label={t('minimalSidebar.searchLabel', 'Filter minimal sidebar')}
            autoComplete="off"
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                onQueryChange('')
                event.currentTarget.blur()
              }
            }}
          />
          {query.length > 0 ? (
            <button
              type="button"
              className="orca-ms-search-action"
              aria-label={t('minimalSidebar.clearSearch', 'Clear search')}
              onClick={() => {
                onQueryChange('')
                searchInputRef.current?.focus()
              }}
            >
              <X aria-hidden="true" className="size-3" />
            </button>
          ) : null}
          <button
            type="button"
            className="orca-ms-search-action"
            title={paletteTitle}
            aria-label={paletteTitle}
            onClick={onOpenPalette}
          >
            <SearchCode aria-hidden="true" className="size-3" />
          </button>
        </div>

        {view === 'status' ? (
          <button
            type="button"
            aria-pressed={fuseProjectBots}
            aria-label={fusionTitle}
            title={fusionTitle}
            data-bot-fusion-toggle=""
            className={cn('orca-ms-fusion-btn', fuseProjectBots && 'is-active')}
            onClick={onToggleFuseProjectBots}
          >
            <BotIcon aria-hidden="true" className="size-3.5" />
          </button>
        ) : null}
      </div>
    </div>
  )
})
