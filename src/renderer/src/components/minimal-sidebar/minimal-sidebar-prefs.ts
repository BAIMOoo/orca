import {
  MAX_MINIMAL_SIDEBAR_CLOSED_SESSIONS,
  MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS,
  MINIMAL_SIDEBAR_PREFS_VERSION,
  normalizeMinimalSidebarSplitRatio
} from './minimal-sidebar-prefs-codec'
import { omitPrefsRecordKey, updateMinimalSidebarPrefs } from './minimal-sidebar-prefs-store'
import {
  registerMinimalSidebarOrder,
  reorderMinimalSidebarOrder,
  type MinimalSidebarOrderInventory,
  type MinimalSidebarReorderRequest
} from './minimal-sidebar-manual-order'
import type {
  MinimalSidebarDeviceScope,
  MinimalSidebarSectionFoldKey,
  MinimalSidebarSplitView,
  MinimalSidebarView
} from './minimal-sidebar-types'

export {
  MAX_MINIMAL_SIDEBAR_CLOSED_SESSIONS,
  MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS,
  MINIMAL_SIDEBAR_PREFS_VERSION
}

export {
  MINIMAL_SIDEBAR_ENABLED_KEY,
  MINIMAL_SIDEBAR_PREFS_KEY,
  MINIMAL_SIDEBAR_PREFS_PERSIST_DEBOUNCE_MS,
  flushMinimalSidebarPrefsPersist,
  readMinimalSidebarEnabled,
  readMinimalSidebarPrefs,
  resetMinimalSidebarPrefsForTest,
  setMinimalSidebarEnabled,
  toggleMinimalSidebarEnabled,
  useMinimalSidebarEnabled,
  useMinimalSidebarPrefs
} from './minimal-sidebar-prefs-store'

export {
  buildSettledBotChatMetaEntry,
  clearMinimalSidebarDeviceAlias,
  forgetMinimalSidebarSession,
  hideMinimalSidebarDevice,
  recordMinimalSidebarClosedSessions,
  recordMinimalSidebarSettledBotChats,
  removeMinimalSidebarClosedSessions,
  setMinimalSidebarDeviceAlias,
  unhideMinimalSidebarDevice
} from './minimal-sidebar-prefs-governance'

export function setMinimalSidebarView(view: MinimalSidebarView): void {
  updateMinimalSidebarPrefs((current) => (current.view === view ? current : { ...current, view }))
}

export function setMinimalSidebarSplitRatio(
  view: MinimalSidebarSplitView,
  ratio: number | null
): void {
  const nextRatio = normalizeMinimalSidebarSplitRatio(ratio)
  if (ratio !== null && nextRatio === undefined) {
    return
  }
  updateMinimalSidebarPrefs((current) => {
    if (current.splitRatio?.[view] === nextRatio) {
      return current
    }
    const { splitRatio: previous = {}, ...prefs } = current
    const splitRatio =
      nextRatio === undefined
        ? omitPrefsRecordKey(previous, view)
        : { ...previous, [view]: nextRatio }
    return Object.keys(splitRatio).length > 0 ? { ...prefs, splitRatio } : prefs
  })
}

export function registerMinimalSidebarManualOrder(inventory: MinimalSidebarOrderInventory): void {
  updateMinimalSidebarPrefs((current) => {
    const manualOrder = registerMinimalSidebarOrder(current.manualOrder, inventory)
    return manualOrder === current.manualOrder ? current : { ...current, manualOrder }
  })
}

export function reorderMinimalSidebarManualOrder(request: MinimalSidebarReorderRequest): void {
  updateMinimalSidebarPrefs((current) => {
    const manualOrder = reorderMinimalSidebarOrder(current.manualOrder, request)
    return manualOrder === current.manualOrder ? current : { ...current, manualOrder }
  })
}

export function toggleMinimalSidebarFuseProjectBots(): void {
  updateMinimalSidebarPrefs((current) => ({
    ...current,
    fuseProjectBots: !current.fuseProjectBots
  }))
}

export function setMinimalSidebarFuseProjectBots(fuseProjectBots: boolean): void {
  updateMinimalSidebarPrefs((current) =>
    current.fuseProjectBots === fuseProjectBots ? current : { ...current, fuseProjectBots }
  )
}

export function selectMinimalSidebarDevice(device: MinimalSidebarDeviceScope): void {
  updateMinimalSidebarPrefs((current) => {
    const next: MinimalSidebarDeviceScope =
      device !== 'all' && current.activeDevice === device ? 'all' : device
    return current.activeDevice === next ? current : { ...current, activeDevice: next }
  })
}

export function toggleMinimalSidebarSectionFold(section: MinimalSidebarSectionFoldKey): void {
  updateMinimalSidebarPrefs((current) => ({
    ...current,
    folds: { ...current.folds, [section]: !current.folds[section] }
  }))
}

export function toggleMinimalSidebarProjectFold(projectKey: string): void {
  updateMinimalSidebarPrefs((current) => {
    const nextCollapsed = !current.folds.collapsedProjectKeys[projectKey]
    return {
      ...current,
      folds: {
        ...current.folds,
        collapsedProjectKeys: {
          ...current.folds.collapsedProjectKeys,
          [projectKey]: nextCollapsed
        }
      }
    }
  })
}

export function setMinimalSidebarProjectCollapsed(projectKey: string, collapsed: boolean): void {
  setMinimalSidebarProjectsCollapsed([projectKey], collapsed)
}

export function setMinimalSidebarProjectsCollapsed(
  projectKeys: readonly string[],
  collapsed: boolean
): void {
  updateMinimalSidebarPrefs((current) => {
    const previous = current.folds.collapsedProjectKeys
    const changes = projectKeys.filter((key) => (previous[key] === true) !== collapsed)
    if (changes.length === 0) {
      return current
    }
    const collapsedProjectKeys = {
      ...previous,
      ...Object.fromEntries(changes.map((key) => [key, collapsed]))
    }
    return { ...current, folds: { ...current.folds, collapsedProjectKeys } }
  })
}

export function setMinimalSidebarBotsOpen(botKeys: readonly string[], open: boolean): void {
  updateMinimalSidebarPrefs((current) => {
    const { openBotKeys, hasExplicitBotFolds } = current.folds
    if (
      botKeys.length === 0 ||
      (hasExplicitBotFolds && botKeys.every((key) => openBotKeys[key] === open))
    ) {
      return current
    }
    const nextOpen = { ...openBotKeys, ...Object.fromEntries(botKeys.map((key) => [key, open])) }
    return {
      ...current,
      folds: { ...current.folds, openBotKeys: nextOpen, hasExplicitBotFolds: true }
    }
  })
}

export function setMinimalSidebarBotOpen(
  botKey: string,
  open: boolean,
  defaultOpenBotKey: string | null
): void {
  updateMinimalSidebarPrefs((current) => {
    const baseOpen = current.folds.hasExplicitBotFolds
      ? { ...current.folds.openBotKeys }
      : defaultOpenBotKey
        ? { [defaultOpenBotKey]: true }
        : {}
    if (current.folds.hasExplicitBotFolds && baseOpen[botKey] === open) {
      return current
    }
    baseOpen[botKey] = open
    return {
      ...current,
      folds: { ...current.folds, openBotKeys: baseOpen, hasExplicitBotFolds: true }
    }
  })
}

export function toggleMinimalSidebarBotFold(
  botKey: string,
  currentlyOpen: boolean,
  defaultOpenBotKey: string | null
): void {
  setMinimalSidebarBotOpen(botKey, !currentlyOpen, defaultOpenBotKey)
}

export {
  markMinimalSidebarRowUnsettled,
  restoreMinimalSidebarRowSettlement,
  resurfaceMinimalSidebarRows,
  settleMinimalSidebarRow,
  syncMinimalSidebarOpenSettledKeys
} from './minimal-sidebar-prefs-settlement'
