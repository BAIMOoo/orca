import { useCallback, useMemo, useState, type RefObject } from 'react'
import { activateAndRevealWorkspace } from '@/lib/workspace/activation/worktree-activation'
import {
  closeCanvas,
  readGlobalCanvasVisibility,
  requestCanvasFocusJump
} from '@/components/global-canvas/core/global-canvas-visibility-store'
import { getExecutionHostIdFromWorktreeHostIdentity as hostOfIdentity } from '../../../../shared/worktree/host-qualified-identity'
import { reorderMinimalSidebarManualOrder, useMinimalSidebarPrefs } from './minimal-sidebar-prefs'
import {
  useMinimalSidebarOpenSettlementKeys,
  useMinimalSidebarArchiveSync
} from './use-minimal-sidebar-settlement-sync'
import type { MinimalSidebarReorderRequest } from './minimal-sidebar-manual-order'
import { scopedMinimalSidebarOrderKeys } from './minimal-sidebar-dual-views'
import {
  openMinimalSidebarAttributedItem,
  openMinimalSidebarTarget
} from './minimal-sidebar-navigation'
import type { MinimalSidebarBotGroup, MinimalSidebarRow } from './minimal-sidebar-types'
import { minimalSidebarRowSettlementKey } from './minimal-sidebar-row-classification'
import type { MinimalSidebarWorkingBackground } from './minimal-sidebar-working-view'
import { createMinimalSidebarLiveBotCache } from './MinimalSidebarBotSubscriptions'
import { useMinimalSidebarActions } from './use-minimal-sidebar-actions'
import { useMinimalSidebarData } from './use-minimal-sidebar-data'
import {
  useMinimalSidebarDeletedSessionKeys,
  useMinimalSidebarFilterCollapsedBots,
  useMinimalSidebarModalState,
  useMinimalSidebarSlashShortcut
} from './use-minimal-sidebar-keyboard'
import { useMinimalSidebarMenuActions } from './use-minimal-sidebar-menu-actions'
import { useMinimalSidebarPeek } from './use-minimal-sidebar-peek'
import { observeMinimalSidebarRows } from './minimal-sidebar-read-ledger'
import { useMinimalSidebarReadEvidence } from './use-minimal-sidebar-read-ledger'
import { useMinimalSidebarProjections } from './use-minimal-sidebar-projections'

function requestCanvasJumpOnSingleClick(rowKey: string, clickCount: number): boolean {
  if (!readGlobalCanvasVisibility().canvasOpen) {
    return false
  }
  if (clickCount >= 2) {
    closeCanvas()
    return false
  }
  requestCanvasFocusJump(rowKey)
  return true
}

export function useMinimalSidebarController(
  onOpenTarget: () => void,
  rootRef: RefObject<HTMLDivElement | null>,
  searchInputRef: RefObject<HTMLInputElement | null>,
  sidebarVisible = true
) {
  const prefs = useMinimalSidebarPrefs()
  const [query, setQuery] = useState('')
  const [liveCache] = useState(createMinimalSidebarLiveBotCache)
  const modals = useMinimalSidebarModalState()
  const { deletedSessionKeysRef, deletedSessionKeys, handleMarkSessionDeleted } =
    useMinimalSidebarDeletedSessionKeys()
  const filterCollapseKey = query.trim()
  const hasSearchQuery = filterCollapseKey.length > 0

  useMinimalSidebarSlashShortcut(rootRef, searchInputRef)
  const { activeFilterCollapsedKeys, setFilterBotCollapsed } =
    useMinimalSidebarFilterCollapsedBots(filterCollapseKey)

  const settlement = useMemo(
    () => ({
      resurfacedBotTopicKeys: prefs.resurfacedBotTopicKeys,
      unsettledRows: prefs.unsettledRows,
      settledRows: prefs.settledRows,
      settledRowBaselines: prefs.settledRowBaselines,
      settledBotChats: prefs.settledBotChats,
      closedSessions: prefs.closedSessions,
      readLedger: prefs.readLedger
    }),
    [
      prefs.resurfacedBotTopicKeys,
      prefs.unsettledRows,
      prefs.settledRows,
      prefs.settledRowBaselines,
      prefs.settledBotChats,
      prefs.closedSessions,
      prefs.readLedger
    ]
  )
  const data = useMinimalSidebarData({
    liveCache,
    activeDevice: prefs.activeDevice,
    deviceAliases: prefs.deviceAliases,
    hiddenHostIds: prefs.hiddenHostIds,
    unhiddenHostIds: prefs.unhiddenHostIds,
    storedClosedSessions: prefs.closedSessions,
    loadAiVaultClosed:
      sidebarVisible &&
      (prefs.folds.archive || Boolean(prefs.folds.settledBotChats) || hasSearchQuery),
    deletedSessionKeysRef,
    deletedSessionKeys
  })

  const allLiveRows = useMemo(
    () => [...data.sessionRows, ...data.botRows],
    [data.sessionRows, data.botRows]
  )
  useMinimalSidebarReadEvidence(allLiveRows)
  const projectedSettlement = useMemo(
    () => ({
      ...settlement,
      readLedger: observeMinimalSidebarRows(
        settlement.readLedger ?? {},
        allLiveRows,
        prefs.legacyViewedRows
      )
    }),
    [settlement, allLiveRows, prefs.legacyViewedRows]
  )
  const openRowSettlementKeys = useMinimalSidebarOpenSettlementKeys(
    data,
    allLiveRows,
    prefs.openSettledKeys
  )
  const view = useMinimalSidebarProjections({
    data,
    prefs,
    settlement: projectedSettlement,
    query,
    hasSearchQuery,
    activeFilterCollapsedKeys
  })

  useMinimalSidebarArchiveSync(data, prefs, view.allActiveRows, view.allSettledTopicChats)

  const { openBotKeys: open, hasExplicitBotFolds: exp } = prefs.folds
  const { botView: bv, defaultOpenBotKey: def, expandedBotKeys: eb, visibleRowIds: vr } = view
  const list = prefs.view === 'bots' && !hasSearchQuery ? bv.activeGroups : []
  const off = list.filter(({ bot: b }) => b.offline && (exp ? open[b.botKey] : b.botKey === def))
  const expandedBotKeys = off.length ? new Set([...eb, ...off.map((g) => g.bot.botKey)]) : eb
  const rowIds = off.length ? new Set([...vr, ...off.flatMap((g) => g.rows.map((r) => r.id))]) : vr
  const peekControls = useMinimalSidebarPeek(rootRef, {
    contextKey: `${prefs.view}\u0000${view.effectiveDevice}\u0000${query}`,
    visibleRowIds: rowIds
  })
  const { hidePeekImmediate } = peekControls

  const { setBotsOpen, setProjectsCollapsed, ...actions } = useMinimalSidebarActions({
    onOpenTarget,
    hidePeekImmediate,
    liveCache,
    openRowSettlementKeys,

    inactiveBotKeys: view.inactiveBotKeys,
    inactiveBotsFoldOpen: prefs.folds.inactiveBots,
    defaultOpenBotKey: view.defaultOpenBotKey,
    isFilterAutoExpandActive: view.isFilterAutoExpandActive,
    setFilterBotCollapsed,
    setQuery
  })

  const menuActions = useMinimalSidebarMenuActions({
    liveCache,
    hidePeekImmediate: peekControls.hidePeekImmediate,
    onMarkSessionDeleted: handleMarkSessionDeleted,
    onOpenNewBotDialog: () => modals.setNewBotOpen(true),
    onOpenHiddenDevicesDialog: () => modals.setHiddenDevicesOpen(true),
    onShareBot: (bot) => modals.setSharingBot(bot),
    onOpenSshRemoveDialog: (request) => modals.setSshRemoveTarget(request),
    onOpenManagedSshRemoveDialog: (label) => modals.setManagedSshRemoveLabel(label)
  })
  const {
    scopedBotRows: _scopedBotRows,
    allActiveRows: _allActiveRows,
    allSettledTopicChats: _allSettledTopicChats,
    inactiveBotKeys: _inactiveBotKeys,
    defaultOpenBotKey: _defaultOpenBotKey,
    isFilterAutoExpandActive: _isFilterAutoExpandActive,
    ...publicView
  } = view
  const { projectTree, botView, effectiveDevice } = publicView
  const isBotsView = prefs.view === 'bots'
  const collapseKeys = useMemo(() => {
    if (prefs.view === 'working' || hasSearchQuery) {
      return []
    }
    return prefs.view === 'bots'
      ? botView.activeGroups.map(({ bot }) => bot.botKey)
      : projectTree.projects
          .filter(
            (project) =>
              project.sessions.length > 0 &&
              (effectiveDevice === 'all' || project.hostId === effectiveDevice)
          )
          .map(({ projectKey }) => projectKey)
  }, [botView.activeGroups, effectiveDevice, hasSearchQuery, prefs.view, projectTree.projects])
  const canCollapseAll = collapseKeys.length > 0
  const allCollapsed =
    canCollapseAll &&
    collapseKeys.every((key) =>
      isBotsView ? !expandedBotKeys.has(key) : prefs.folds.collapsedProjectKeys[key] === true
    )
  const setAllFolds = isBotsView ? setBotsOpen : setProjectsCollapsed
  const onToggleCollapseAll = useCallback(() => {
    if (canCollapseAll) {
      hidePeekImmediate()
      setAllFolds(collapseKeys, isBotsView ? allCollapsed : !allCollapsed)
    }
  }, [allCollapsed, canCollapseAll, collapseKeys, hidePeekImmediate, isBotsView, setAllFolds])

  const { handleSelectRow, handleSelectBot, handleSettleRow } = actions
  const activateRow = useCallback(
    (row: MinimalSidebarRow, clickCount = 1) => {
      if (requestCanvasJumpOnSingleClick(minimalSidebarRowSettlementKey(row), clickCount)) {
        hidePeekImmediate()
        return
      }
      handleSelectRow(row)
    },
    [handleSelectRow, hidePeekImmediate]
  )
  const activateBot = useCallback(
    (group: MinimalSidebarBotGroup, isOpen: boolean, clickCount = 1) => {
      if (requestCanvasJumpOnSingleClick(`bot-home:${group.bot.botKey}`, clickCount)) {
        hidePeekImmediate()
        return
      }
      handleSelectBot(group, isOpen)
    },
    [handleSelectBot, hidePeekImmediate]
  )
  const handleSelectWorkingBackground = useCallback(
    ({ bot, source }: MinimalSidebarWorkingBackground) => {
      hidePeekImmediate()
      if (source.kind === 'unassigned_item') {
        openMinimalSidebarAttributedItem(bot.bot, source.item.uid, onOpenTarget)
        return
      }
      const w = source.kind === 'failed_worker' ? source.worker : null
      const wt = w?.worktreeId.trim()
      const host = (w && hostOfIdentity(w.worktreeIdentity)) ?? bot.hostId
      if (wt && activateAndRevealWorkspace(wt, { executionHostId: host, revealInSidebar: false })) {
        onOpenTarget()
      } else {
        openMinimalSidebarTarget({ kind: 'bot_home', bot: bot.bot }, onOpenTarget)
      }
    },
    [hidePeekImmediate, onOpenTarget]
  )

  const handleReorderManualOrder = useCallback(
    (request: Omit<MinimalSidebarReorderRequest, 'query'>) => {
      if (prefs.view === 'working') {
        return
      }
      const scoped = new Set(scopedMinimalSidebarOrderKeys(request.group, projectTree, botView))
      reorderMinimalSidebarManualOrder({
        ...request,
        query,
        visibleKeys: request.visibleKeys.filter((key) => scoped.has(key))
      })
    },
    [botView, prefs.view, projectTree, query]
  )
  const handleDragSettleRow = useCallback(
    (row: MinimalSidebarRow) =>
      hasSearchQuery || prefs.view === 'working' ? Promise.resolve(false) : handleSettleRow(row),
    [handleSettleRow, hasSearchQuery, prefs.view]
  )

  return {
    ...publicView,
    allActiveRows: view.allActiveRows,
    settledRows: view.allProjectTree.settledRows,
    sessionTabBindingsBySettlementKey: view.allProjectTree.sessionTabBindingsBySettlementKey,
    canvasHosts: data.canvasHosts,
    liveCache,
    prefs,
    query,
    hasSearchQuery,
    devices: publicView.devices,
    hiddenDevices: data.hiddenDevices,
    now: data.now,
    splitRatio: prefs.splitRatio,
    canCollapseAll,
    allCollapsed,
    onToggleCollapseAll,
    handleSelectWorkingBackground,
    expandedBotKeys,
    visibleRowIds: rowIds,
    peekControls,
    ...modals,
    ...actions,
    activateRow,
    activateBot,
    handleReorderManualOrder,
    handleDragSettleRow,
    menuActions
  }
}
