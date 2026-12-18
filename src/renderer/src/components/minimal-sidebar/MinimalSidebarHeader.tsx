import React, { useRef, useState } from 'react'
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
import {
  readPrefersReducedMotion,
  usePrefersReducedMotion
} from '@/hooks/theme/usePrefersReducedMotion'
import { useTranslate } from '@/i18n/use-translate'
import { useShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { cn } from '@/lib/class-names'
import {
  MinimalSidebarDeviceMenu,
  type MinimalSidebarDeviceMenuHandlers
} from './MinimalSidebarDeviceMenu'
import { MinimalSidebarWalnutDeck } from './MinimalSidebarWalnutDeck'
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

function DeviceCountSlot({
  urgentCount,
  countTone
}: {
  urgentCount: number
  countTone: MinimalUrgentTone | null
}): React.JSX.Element {
  const prefersReduced = usePrefersReducedMotion()
  const reduced = prefersReduced || readPrefersReducedMotion()
  const isOpen = urgentCount > 0
  const [display, setDisplay] = useState<{
    readonly count: number
    readonly tone: MinimalUrgentTone | null
  }>(() => ({ count: urgentCount, tone: countTone }))

  if (isOpen && (display.count !== urgentCount || display.tone !== countTone)) {
    setDisplay({ count: urgentCount, tone: countTone })
  } else if (!isOpen && reduced && display.count !== 0) {
    setDisplay({ count: 0, tone: null })
  }

  return (
    <span
      className={cn('orca-ms-dev-cnt-slot', isOpen && 'is-open')}
      data-dev-count-open={isOpen ? 'true' : 'false'}
      aria-hidden={!isOpen || undefined}
      onTransitionEnd={(event) => {
        if (
          event.target === event.currentTarget &&
          event.propertyName === 'grid-template-columns' &&
          !isOpen
        ) {
          setDisplay({ count: 0, tone: null })
        }
      }}
    >
      <span className="orca-ms-dev-cnt-inner">
        <span className="orca-ms-dev-cnt-pad">
          {display.count > 0 ? (
            <span className={cn('orca-ms-dev-cnt', urgentToneClass(display.tone))}>
              {display.count}
            </span>
          ) : null}
        </span>
      </span>
    </span>
  )
}

type MinimalSidebarHeaderProps = {
  view: MinimalSidebarView
  sessionDoneUnreadCount: number
  sessionUrgentCount: number
  sessionWorkingCount?: number
  botDoneUnreadCount: number
  botUrgentCount: number
  botWorkingCount?: number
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
    sessionDoneUnreadCount,
    sessionUrgentCount,
    sessionWorkingCount = 0,
    botDoneUnreadCount,
    botUrgentCount,
    botWorkingCount = 0,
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
        <MinimalSidebarWalnutDeck
          view={view}
          sessionDoneUnreadCount={sessionDoneUnreadCount}
          sessionUrgentCount={sessionUrgentCount}
          sessionWorkingCount={sessionWorkingCount}
          botDoneUnreadCount={botDoneUnreadCount}
          botUrgentCount={botUrgentCount}
          botWorkingCount={botWorkingCount}
          workingCount={workingCount}
          workingBadgeStatus={workingBadgeStatus}
          isUltraNarrow={isUltraNarrow}
          onSelectView={props.onSelectView}
        />
      </div>

      <div className="orca-ms-device-row">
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
                  {device.id !== 'all' ? (
                    <DeviceCountSlot
                      urgentCount={device.urgentCount}
                      countTone={device.countTone}
                    />
                  ) : null}
                </button>
              </MinimalSidebarDeviceMenu>
            )
          })}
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
              className="orca-ms-search-action orca-ms-search-clear"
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
