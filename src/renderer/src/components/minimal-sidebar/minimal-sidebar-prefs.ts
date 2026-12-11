import {
  capSettlementMap,
  MAX_MINIMAL_SIDEBAR_CLOSED_SESSIONS,
  MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS,
  MINIMAL_SIDEBAR_PREFS_VERSION
} from './minimal-sidebar-prefs-codec'
import { omitPrefsRecordKey, updateMinimalSidebarPrefs } from './minimal-sidebar-prefs-store'
import type {
  MinimalSidebarDeviceScope,
  MinimalSidebarSectionFoldKey,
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
  readMinimalSidebarEnabled,
  readMinimalSidebarPrefs,
  resetMinimalSidebarPrefsForTest,
  setMinimalSidebarEnabled,
  toggleMinimalSidebarEnabled,
  useMinimalSidebarEnabled,
  useMinimalSidebarPrefs
} from './minimal-sidebar-prefs-store'

export {
  clearMinimalSidebarDeviceAlias,
  forgetMinimalSidebarSession,
  hideMinimalSidebarDevice,
  recordMinimalSidebarClosedSessions,
  removeMinimalSidebarClosedSessions,
  setMinimalSidebarDeviceAlias,
  unhideMinimalSidebarDevice
} from './minimal-sidebar-prefs-governance'

export function setMinimalSidebarView(view: MinimalSidebarView): void {
  updateMinimalSidebarPrefs((current) => (current.view === view ? current : { ...current, view }))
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
  updateMinimalSidebarPrefs((current) => {
    if (Boolean(current.folds.collapsedProjectKeys[projectKey]) === collapsed) {
      return current
    }
    return {
      ...current,
      folds: {
        ...current.folds,
        collapsedProjectKeys: {
          ...current.folds.collapsedProjectKeys,
          [projectKey]: collapsed
        }
      }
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

export function markMinimalSidebarRowUnsettled(rowId: string, timestamp = Date.now()): void {
  const stamped = Math.max(1, timestamp)
  updateMinimalSidebarPrefs((current) => ({
    ...current,
    // Exempt active unsettledRows from 200-entry LRU eviction so ready-to-settle items never vanish (A5).
    unsettledRows: { ...current.unsettledRows, [rowId]: stamped },
    settledRows: omitPrefsRecordKey(current.settledRows, rowId)
  }))
}

export function restoreMinimalSidebarRowSettlement(
  rowId: string,
  previous: { readonly unsettledAt?: number; readonly settledAt?: number }
): void {
  updateMinimalSidebarPrefs((current) => {
    const nextUnsettled =
      previous.unsettledAt !== undefined
        ? { ...current.unsettledRows, [rowId]: previous.unsettledAt }
        : omitPrefsRecordKey(current.unsettledRows, rowId)
    const nextSettled =
      previous.settledAt !== undefined
        ? capSettlementMap(Object.entries({ ...current.settledRows, [rowId]: previous.settledAt }))
        : omitPrefsRecordKey(current.settledRows, rowId)
    return { ...current, unsettledRows: nextUnsettled, settledRows: nextSettled }
  })
}

export function settleMinimalSidebarRow(
  rowId: string,
  settledAt: number,
  protectedOpenKeys?: ReadonlySet<string>
): void {
  const stamped = Math.max(1, settledAt)
  updateMinimalSidebarPrefs((current) => ({
    ...current,
    unsettledRows: omitPrefsRecordKey(current.unsettledRows, rowId),
    settledRows: capSettlementMap(
      Object.entries({ ...current.settledRows, [rowId]: stamped }),
      protectedOpenKeys
    )
  }))
}

export function resurfaceMinimalSidebarRows(
  entries: readonly {
    readonly key: string
    readonly timestamp: number
    readonly promoteToUnsettled?: boolean
  }[],
  now = Date.now()
): void {
  if (entries.length === 0) {
    return
  }
  updateMinimalSidebarPrefs((current) => {
    const evictKeys = new Set(entries.map((entry) => entry.key))
    const nextSettled = Object.fromEntries(
      Object.entries(current.settledRows).filter(([key]) => !evictKeys.has(key))
    )
    let nextUnsettled: Record<string, number> | null = null
    for (const entry of entries) {
      if (entry.promoteToUnsettled === false) {
        continue
      }
      nextUnsettled ??= { ...current.unsettledRows }
      const prev = nextUnsettled[entry.key]
      const stamped = Math.max(1, entry.timestamp, now)
      nextUnsettled[entry.key] = prev !== undefined ? Math.max(prev, stamped) : stamped
    }
    return {
      ...current,
      unsettledRows: nextUnsettled ?? current.unsettledRows,
      settledRows: nextSettled
    }
  })
}
