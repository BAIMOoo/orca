import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import { useOptionalShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { selectWorkspaceListOpen } from '@/components/app-rail/app-rail-layout'
import { listHiddenByRailPage } from '@/components/app-rail/app-rail-navigation'
import {
  buildBotViewGroups,
  buildStatusViewBuckets,
  filterMinimalSidebarRows,
  summarizeStatusCounts
} from './minimal-sidebar-model'
import { openMinimalSidebarTarget } from './minimal-sidebar-navigation'
import {
  selectMinimalSidebarDevice,
  setMinimalSidebarEnabled,
  setMinimalSidebarView,
  toggleMinimalSidebarBotFold,
  toggleMinimalSidebarOnlyAttention,
  toggleMinimalSidebarSectionFold,
  toggleMinimalSidebarTempWorktrees,
  useMinimalSidebarPrefs
} from './minimal-sidebar-prefs'
import {
  createMinimalSidebarLiveBotCache,
  MinimalSidebarBotSubscriptions
} from './MinimalSidebarBotSubscriptions'
import { MinimalSidebarHeader } from './MinimalSidebarHeader'
import { MinimalSidebarStatusView } from './MinimalSidebarStatusView'
import { MinimalSidebarBotsView } from './MinimalSidebarBotsView'
import { MinimalSidebarFooter } from './MinimalSidebarFooter'
import { MinimalSidebarHoverPeek } from './MinimalSidebarHoverPeek'
import { useMinimalSidebarData } from './use-minimal-sidebar-data'
import { useMinimalSidebarPeek } from './use-minimal-sidebar-peek'
import type { MinimalSidebarRow, MinimalSidebarSectionFoldKey } from './minimal-sidebar-types'
import './minimal-sidebar.css'

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false
  }
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

export function canHandleMinimalSidebarSlashShortcut(
  event: KeyboardEvent,
  root: HTMLElement | null,
  workspaceListOpen: boolean,
  hiddenByRailPage = listHiddenByRailPage()
): boolean {
  if (
    !workspaceListOpen ||
    hiddenByRailPage ||
    event.defaultPrevented ||
    event.key !== '/' ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    isEditableElement(event.target)
  ) {
    return false
  }
  return (
    root !== null &&
    root.closest('[inert]') === null &&
    root.closest('[aria-hidden="true"]') === null
  )
}

export default function MinimalSidebar({
  onOpenTarget
}: {
  onOpenTarget: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const paletteShortcut = useOptionalShortcutLabel('worktree.palette')
  const openModal = useAppStore((s) => s.openModal)
  const workspaceListOpen = useAppStore(selectWorkspaceListOpen)
  const prefs = useMinimalSidebarPrefs()
  const [query, setQuery] = useState('')
  const [liveCache] = useState(createMinimalSidebarLiveBotCache)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)

  const { bots, rows, devices, now } = useMinimalSidebarData(liveCache)

  const effectiveDevice = useMemo(() => {
    if (prefs.activeDevice === 'all') {
      return 'all' as const
    }
    return devices.some((device) => device.id === prefs.activeDevice) ? prefs.activeDevice : 'all'
  }, [devices, prefs.activeDevice])

  const botsInDeviceScope = useMemo(
    () => (effectiveDevice === 'all' ? bots : bots.filter((bot) => bot.hostId === effectiveDevice)),
    [bots, effectiveDevice]
  )

  const scopedAllRows = useMemo(
    () => (effectiveDevice === 'all' ? rows : rows.filter((row) => row.hostId === effectiveDevice)),
    [rows, effectiveDevice]
  )
  const scopedCounts = useMemo(() => summarizeStatusCounts(scopedAllRows), [scopedAllRows])

  const filteredRows = useMemo(
    () =>
      filterMinimalSidebarRows(rows, {
        activeDevice: effectiveDevice,
        onlyAttention: prefs.onlyAttention,
        query
      }),
    [rows, effectiveDevice, prefs.onlyAttention, query]
  )

  const statusBuckets = useMemo(
    () =>
      buildStatusViewBuckets(filteredRows, {
        query,
        showTempWorktrees: prefs.showTempWorktrees
      }),
    [filteredRows, query, prefs.showTempWorktrees]
  )

  const botView = useMemo(
    () =>
      buildBotViewGroups(bots, scopedAllRows, filteredRows, {
        activeDevice: effectiveDevice,
        onlyAttention: prefs.onlyAttention,
        query,
        showTempWorktrees: prefs.showTempWorktrees
      }),
    [
      bots,
      scopedAllRows,
      filteredRows,
      effectiveDevice,
      prefs.onlyAttention,
      query,
      prefs.showTempWorktrees
    ]
  )

  // Stable across search & onlyAttention toggles so typing never churns RPC subscriptions.
  const defaultOpenBotKey = useMemo(
    () =>
      botsInDeviceScope.find((bot) => bot.active)?.botKey ?? botsInDeviceScope[0]?.botKey ?? null,
    [botsInDeviceScope]
  )

  const subscribedBotKeys = useMemo<ReadonlySet<string>>(() => {
    const keys = new Set<string>()
    for (const bot of botsInDeviceScope) {
      const explicitOpen = prefs.folds.hasExplicitBotFolds
        ? prefs.folds.openBotKeys[bot.botKey] === true
        : bot.botKey === defaultOpenBotKey
      if (explicitOpen) {
        keys.add(bot.botKey)
      }
    }
    return keys
  }, [botsInDeviceScope, prefs.folds, defaultOpenBotKey])

  const expandedBotKeys = useMemo<ReadonlySet<string>>(() => {
    const keys = new Set(subscribedBotKeys)
    const autoExpandMatches =
      prefs.view === 'bots' && (query.trim().length > 0 || prefs.onlyAttention)
    if (autoExpandMatches) {
      for (const group of botView.groups) {
        if (group.rows.length > 0) {
          keys.add(group.bot.botKey)
        }
      }
    }
    return keys
  }, [subscribedBotKeys, botView.groups, prefs.view, query, prefs.onlyAttention])

  const visibleRowIds = useMemo<ReadonlySet<string>>(() => {
    const ids = new Set<string>()
    if (prefs.view === 'status') {
      if (prefs.folds.needs) {
        statusBuckets.attention.forEach((row) => ids.add(row.id))
      }
      if (prefs.folds.done) {
        statusBuckets.doneUnread.forEach((row) => ids.add(row.id))
      }
      if (!prefs.onlyAttention && (prefs.folds.working || query.trim().length > 0)) {
        statusBuckets.working.forEach((row) => ids.add(row.id))
      }
      if (!prefs.onlyAttention && prefs.folds.archive) {
        statusBuckets.archive.forEach((row) => ids.add(row.id))
      }
    } else {
      for (const group of botView.groups) {
        if (expandedBotKeys.has(group.bot.botKey)) {
          group.rows.forEach((row) => ids.add(row.id))
        }
      }
      botView.standaloneRows.forEach((row) => ids.add(row.id))
    }
    return ids
  }, [prefs.view, prefs.folds, prefs.onlyAttention, query, statusBuckets, botView, expandedBotKeys])

  const peekContextKey = `${prefs.view}\u0000${effectiveDevice}\u0000${query}\u0000${prefs.onlyAttention ? '1' : '0'}\u0000${prefs.showTempWorktrees ? '1' : '0'}`
  const {
    peek,
    hidePeekImmediate,
    handleHoverStart,
    handleHoverEnd,
    handlePeekMouseEnter,
    handlePeekMouseLeave
  } = useMinimalSidebarPeek(rootRef, { contextKey: peekContextKey, visibleRowIds })

  useEffect(() => {
    if (!workspaceListOpen) {
      return
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (canHandleMinimalSidebarSlashShortcut(event, rootRef.current, workspaceListOpen)) {
        event.preventDefault()
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [workspaceListOpen])

  const handleSelectRow = useCallback(
    (row: MinimalSidebarRow) => {
      hidePeekImmediate()
      openMinimalSidebarTarget(row.target, onOpenTarget)
    },
    [hidePeekImmediate, onOpenTarget]
  )

  const handleToggleSection = useCallback(
    (section: MinimalSidebarSectionFoldKey) => {
      hidePeekImmediate()
      toggleMinimalSidebarSectionFold(section)
    },
    [hidePeekImmediate]
  )

  const handleToggleBot = useCallback(
    (botKey: string, currentlyOpen: boolean) => {
      hidePeekImmediate()
      toggleMinimalSidebarBotFold(botKey, currentlyOpen, defaultOpenBotKey)
    },
    [defaultOpenBotKey, hidePeekImmediate]
  )

  const handleQueryChange = useCallback(
    (nextQuery: string) => {
      hidePeekImmediate()
      setQuery(nextQuery)
    },
    [hidePeekImmediate]
  )

  const handleOpenPalette = useCallback(() => {
    hidePeekImmediate()
    openModal('worktree-palette')
  }, [hidePeekImmediate, openModal])

  const hasSearchQuery = query.trim().length > 0

  return (
    <div ref={rootRef} className="orca-ms-root" data-minimal-sidebar="">
      <MinimalSidebarBotSubscriptions
        bots={bots}
        subscribedBotKeys={subscribedBotKeys}
        cache={liveCache}
      />

      <MinimalSidebarHeader
        view={prefs.view}
        onlyAttention={prefs.onlyAttention}
        urgentCount={scopedCounts.urgent}
        botCount={botsInDeviceScope.length}
        devices={devices}
        activeDevice={effectiveDevice}
        query={query}
        searchInputRef={searchInputRef}
        onSelectView={(nextView) => {
          hidePeekImmediate()
          setMinimalSidebarView(nextView)
        }}
        onToggleOnlyAttention={() => {
          hidePeekImmediate()
          toggleMinimalSidebarOnlyAttention()
        }}
        onSelectDevice={(device) => {
          hidePeekImmediate()
          selectMinimalSidebarDevice(device)
        }}
        onQueryChange={handleQueryChange}
        onOpenPalette={handleOpenPalette}
      />

      <div className="orca-ms-scroll" onMouseLeave={handleHoverEnd} onScroll={hidePeekImmediate}>
        {prefs.view === 'status' ? (
          <MinimalSidebarStatusView
            buckets={statusBuckets}
            folds={prefs.folds}
            onlyAttention={prefs.onlyAttention}
            query={query}
            now={now}
            onToggleSection={handleToggleSection}
            onSelectRow={handleSelectRow}
            onHoverStart={handleHoverStart}
            onHoverEnd={handleHoverEnd}
          />
        ) : (
          <MinimalSidebarBotsView
            groups={botView.groups}
            standaloneRows={botView.standaloneRows}
            expandedBotKeys={expandedBotKeys}
            query={query}
            now={now}
            onToggleBot={handleToggleBot}
            onSelectRow={handleSelectRow}
            onHoverStart={handleHoverStart}
            onHoverEnd={handleHoverEnd}
          />
        )}
        {hasSearchQuery ? (
          <button type="button" className="orca-ms-palette-hint" onClick={handleOpenPalette}>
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

      <MinimalSidebarFooter
        counts={scopedCounts}
        showTempWorktrees={prefs.showTempWorktrees}
        onToggleTempWorktrees={() => {
          hidePeekImmediate()
          toggleMinimalSidebarTempWorktrees()
        }}
        onExitToClassic={() => {
          hidePeekImmediate()
          setMinimalSidebarEnabled(false)
        }}
      />

      <MinimalSidebarHoverPeek
        peek={peek}
        onMouseEnter={handlePeekMouseEnter}
        onMouseLeave={handlePeekMouseLeave}
      />
    </div>
  )
}
