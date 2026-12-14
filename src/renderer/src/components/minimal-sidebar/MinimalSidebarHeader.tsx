import React, { useRef } from 'react'
import {
  Bot as BotIcon,
  ChevronsDownUp,
  ChevronsUpDown,
  FolderPlus,
  GitBranch,
  Plus,
  Search,
  SearchCode,
  X
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate, type Translate } from '@/i18n/use-translate'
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
import type { MinimalSidebarWorkingStatus } from './minimal-sidebar-working-view'
import { useMinimalSidebarElementWidth } from './use-minimal-sidebar-view-scroll'

function deviceDotToneClass(tone: MinimalDeviceDotTone): string {
  return `is-${tone}`
}

function urgentToneClass(tone: MinimalUrgentTone | null): string {
  return tone ? `is-${tone}` : ''
}

function workingStatusTone(status: MinimalSidebarWorkingStatus | null): MinimalUrgentTone | null {
  return status === 'needs_you'
    ? 'yellow'
    : status === 'failed'
      ? 'red'
      : status === 'working'
        ? 'blue'
        : null
}

function formatTabBadgeCount(count: number, ultraNarrow: boolean): string {
  const cap = ultraNarrow ? 9 : 99
  return count > cap ? `${cap}+` : String(count)
}

function directoryTabAriaLabel(
  label: string,
  urgentCount: number,
  workingCount: number,
  fallbackCount: number | null,
  t: Translate
): string {
  if (urgentCount > 0) {
    return t('minimalSidebar.viewTabNeedsAttentionAria', '{{label}}, {{count}} needing attention', {
      label,
      count: urgentCount
    })
  }
  if (workingCount > 0) {
    return t('minimalSidebar.viewTabWorkingAria', '{{label}}, {{count}} working', {
      label,
      count: workingCount
    })
  }
  return fallbackCount !== null
    ? t('minimalSidebar.viewTabBotsCountAria', '{{label}}, {{count}} bots', {
        label,
        count: fallbackCount
      })
    : t('minimalSidebar.viewTabIdleAria', '{{label}}, 0 active', { label })
}

type MinimalSidebarHeaderProps = {
  view: MinimalSidebarView
  sessionUrgentCount: number
  sessionWorkingCount?: number
  sessionUrgentTone?: MinimalUrgentTone | null
  botCount: number
  botUrgentCount: number
  botWorkingCount?: number
  botUrgentTone: MinimalUrgentTone | null
  workingCount?: number
  workingBadgeStatus?: MinimalSidebarWorkingStatus | null
  canCollapseAll?: boolean
  allCollapsed?: boolean
  onToggleCollapseAll?: () => void
  devices: readonly MinimalSidebarDevice[]
  activeDevice: MinimalSidebarDeviceScope
  query: string
  searchInputRef: React.RefObject<HTMLInputElement | null>
  onSelectView: (view: MinimalSidebarView) => void
  onSelectDevice: (device: MinimalSidebarDeviceScope) => void
  onQueryChange: (value: string) => void
  onOpenPalette: () => void
  onOpenAddProject: () => void
  onOpenNewWorkspace: () => void
  onOpenNewBot: () => void
  deviceMenuHandlers: MinimalSidebarDeviceMenuHandlers
}

export const MinimalSidebarHeader = React.memo(function MinimalSidebarHeader({
  searchInputRef,
  ...props
}: MinimalSidebarHeaderProps): React.JSX.Element {
  const {
    view,
    sessionUrgentCount,
    sessionWorkingCount = 0,
    sessionUrgentTone = null,
    botCount,
    botUrgentCount,
    botWorkingCount = 0,
    botUrgentTone,
    workingCount = 0,
    workingBadgeStatus = null,
    canCollapseAll = false,
    allCollapsed = false,
    query
  } = props
  const t = useTranslate()
  const headerRef = useRef<HTMLDivElement | null>(null)
  const headerWidth = useMinimalSidebarElementWidth(headerRef)

  const isUltraNarrow = headerWidth !== null && headerWidth < 252
  const isCompactSearch = headerWidth !== null && headerWidth < 280
  const hasQuery = query.trim().length > 0
  const paletteShortcut = useShortcutLabel('worktree.palette')
  const paletteTitle = t('minimalSidebar.openCommandPalette', 'Quick jump ({{shortcut}})', {
    shortcut: paletteShortcut
  })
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
  const workingBadgeTone = workingCount > 0 ? workingStatusTone(workingBadgeStatus) : null

  const sessionsLabel = t('minimalSidebar.viewTodos', 'Sessions')
  const botsLabel = t('minimalSidebar.viewBots', 'Bots')
  const workingLabel = t('minimalSidebar.viewWorking', 'Working')
  const viewTabs: readonly {
    readonly id: MinimalSidebarView
    readonly label: string
    readonly ariaLabel: string
    readonly count: number
    readonly tone: MinimalUrgentTone | null
  }[] = [
    {
      id: 'status',
      label: sessionsLabel,
      ariaLabel: directoryTabAriaLabel(
        sessionsLabel,
        sessionUrgentCount,
        sessionWorkingCount,
        null,
        t
      ),
      count: sessionBadgeCount,
      tone: sessionBadgeTone
    },
    {
      id: 'bots',
      label: botsLabel,
      ariaLabel: directoryTabAriaLabel(botsLabel, botUrgentCount, botWorkingCount, botCount, t),
      count: botBadgeCount,
      tone: botBadgeTone
    },
    {
      id: 'working',
      label: workingLabel,
      ariaLabel: t(
        'minimalSidebar.viewTabWorkingFollowUpAria',
        '{{label}}, {{count}} active to follow up',
        { label: workingLabel, count: workingCount }
      ),
      count: workingCount,
      tone: workingBadgeTone
    }
  ]

  const collapseDisabled = hasQuery || !canCollapseAll
  const collapseActionLabel = allCollapsed
    ? t('minimalSidebar.expandAllGroups', 'Expand all')
    : t('minimalSidebar.collapseAllGroups', 'Collapse all')
  const collapseTooltipLabel = hasQuery
    ? t('minimalSidebar.collapseAllDisabledSearch', 'Clear search to collapse or expand all')
    : !canCollapseAll
      ? t('minimalSidebar.collapseAllDisabledEmpty', 'No collapsible groups')
      : collapseActionLabel

  return (
    <div ref={headerRef} className="orca-ms-top">
      <div className="orca-ms-view-bar">
        <div
          className="orca-ms-view-seg"
          role="tablist"
          aria-label={t('minimalSidebar.viewsLabel', 'Sidebar views')}
        >
          {viewTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={view === tab.id}
              aria-label={tab.ariaLabel}
              className={cn('orca-ms-view-btn', view === tab.id && 'is-active')}
              onClick={() => props.onSelectView(tab.id)}
            >
              <span className="orca-ms-view-label">{tab.label}</span>
              <span
                aria-hidden="true"
                className={cn('orca-ms-view-cnt', urgentToneClass(tab.tone))}
              >
                {formatTabBadgeCount(tab.count, isUltraNarrow)}
              </span>
            </button>
          ))}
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
            <DropdownMenuItem onSelect={props.onOpenAddProject}>
              <FolderPlus className="size-3.5" />
              {t('minimalSidebar.createOpenProject', 'Open local / remote project folder…')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={props.onOpenNewWorkspace}>
              <GitBranch className="size-3.5" />
              {t('minimalSidebar.createNewWorktree', 'New branch workspace (Worktree)…')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={props.onOpenNewBot}>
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
        {props.devices.map((device) => {
          const isActive = props.activeDevice === device.id
          return (
            <MinimalSidebarDeviceMenu
              key={device.id}
              device={device}
              handlers={props.deviceMenuHandlers}
            >
              <button
                type="button"
                aria-pressed={isActive}
                title={device.fullName}
                className={cn(
                  'orca-ms-dev-pill',
                  isActive && 'is-active',
                  !device.online && 'is-offline'
                )}
                onClick={() => props.onSelectDevice(device.id)}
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
            placeholder={
              isCompactSearch
                ? t('minimalSidebar.searchPlaceholderCompact', 'Search…')
                : t('minimalSidebar.searchPlaceholder', 'Search projects, chats, bots…')
            }
            aria-label={t('minimalSidebar.searchLabel', 'Filter minimal sidebar')}
            autoComplete="off"
            onChange={(event) => props.onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                props.onQueryChange('')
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
                props.onQueryChange('')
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
            onClick={props.onOpenPalette}
          >
            <SearchCode aria-hidden="true" className="size-3" />
          </button>
        </div>

        {view !== 'working' ? (
          <TooltipProvider delayDuration={600} skipDelayDuration={0}>
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="inline-flex shrink-0">
                  <Button
                    variant="ghost"
                    size="icon-toolbar"
                    type="button"
                    className="shrink-0"
                    disabled={collapseDisabled}
                    aria-label={collapseActionLabel}
                    data-collapse-all-btn=""
                    onClick={props.onToggleCollapseAll}
                  >
                    {allCollapsed ? (
                      <ChevronsUpDown aria-hidden="true" className="size-3.5" />
                    ) : (
                      <ChevronsDownUp aria-hidden="true" className="size-3.5" />
                    )}
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={4}>
                {collapseTooltipLabel}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        ) : null}
      </div>
    </div>
  )
})
