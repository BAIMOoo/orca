import React from 'react'
import { Search, SearchCode, X } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { cn } from '@/lib/class-names'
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
    case 'green':
      return 'is-green'
    case null:
      return ''
  }
}

export const MinimalSidebarHeader = React.memo(function MinimalSidebarHeader({
  view,
  onlyAttention,
  urgentCount,
  botCount,
  devices,
  activeDevice,
  query,
  searchInputRef,
  onSelectView,
  onToggleOnlyAttention,
  onSelectDevice,
  onQueryChange,
  onOpenPalette
}: {
  view: MinimalSidebarView
  onlyAttention: boolean
  urgentCount: number
  botCount: number
  devices: readonly MinimalSidebarDevice[]
  activeDevice: MinimalSidebarDeviceScope
  query: string
  searchInputRef: React.RefObject<HTMLInputElement | null>
  onSelectView: (view: MinimalSidebarView) => void
  onToggleOnlyAttention: () => void
  onSelectDevice: (device: MinimalSidebarDeviceScope) => void
  onQueryChange: (value: string) => void
  onOpenPalette: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const paletteShortcut = useShortcutLabel('worktree.palette')
  const paletteTitle = t('minimalSidebar.openCommandPalette', 'Quick jump ({{shortcut}})', {
    shortcut: paletteShortcut
  })

  const handleDeviceWheel = (event: React.WheelEvent<HTMLDivElement>): void => {
    if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
      event.currentTarget.scrollLeft += event.deltaY
    }
  }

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
            <span className={cn('orca-ms-view-cnt', urgentCount > 0 && 'is-alert')}>
              {urgentCount}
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
            <span className="orca-ms-view-cnt">{botCount}</span>
          </button>
        </div>

        <button
          type="button"
          aria-pressed={onlyAttention}
          className={cn('orca-ms-attn-btn', onlyAttention && 'is-active')}
          onClick={onToggleOnlyAttention}
        >
          {t('minimalSidebar.onlyAttention', 'Needs you')}
        </button>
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
            <button
              key={device.id}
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
          )
        })}
      </div>

      <div className="orca-ms-search-wrap">
        <Search aria-hidden="true" className="orca-ms-search-icon size-3.5" />
        <input
          ref={searchInputRef}
          type="text"
          value={query}
          className="orca-ms-search-input"
          placeholder={t('minimalSidebar.searchPlaceholder', 'Search chats, bots, branches…')}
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
    </div>
  )
})
