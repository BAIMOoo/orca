import { useSyncExternalStore } from 'react'
import {
  capSettlementMap,
  DEFAULT_MINIMAL_SIDEBAR_PREFS,
  MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS,
  MINIMAL_SIDEBAR_PREFS_VERSION,
  parseMinimalSidebarEnabled,
  parseMinimalSidebarPrefs
} from './minimal-sidebar-prefs-codec'
import type {
  MinimalSidebarDeviceScope,
  MinimalSidebarPrefs,
  MinimalSidebarSectionFoldKey,
  MinimalSidebarView
} from './minimal-sidebar-types'

export { MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS, MINIMAL_SIDEBAR_PREFS_VERSION }

export const MINIMAL_SIDEBAR_ENABLED_KEY = 'orca.minimalSidebar.enabled'
export const MINIMAL_SIDEBAR_PREFS_KEY = 'orca.minimalSidebar.prefs'

let enabledCache: boolean | null = null
let prefsCache: MinimalSidebarPrefs | null = null
let storageListenerCount = 0
const enabledListeners = new Set<() => void>()
const prefsListeners = new Set<() => void>()

function readStorageItem(key: string): string | null | undefined {
  if (typeof window === 'undefined') {
    return undefined
  }
  try {
    return window.localStorage.getItem(key)
  } catch {
    return undefined
  }
}

function writeStorageItem(key: string, value: string): void {
  if (typeof window === 'undefined') {
    return
  }
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Keep the in-memory cache authoritative when storage is blocked or full.
  }
}

const notify = (listeners: Set<() => void>): void => listeners.forEach((listener) => listener())

function onStorageEvent(event: StorageEvent): void {
  if (event.key === null || event.key === MINIMAL_SIDEBAR_ENABLED_KEY) {
    const raw = readStorageItem(MINIMAL_SIDEBAR_ENABLED_KEY)
    const next = parseMinimalSidebarEnabled(raw === undefined ? event.newValue : raw)
    if (enabledCache !== next) {
      enabledCache = next
      notify(enabledListeners)
    }
  }
  if (event.key === null || event.key === MINIMAL_SIDEBAR_PREFS_KEY) {
    const raw = readStorageItem(MINIMAL_SIDEBAR_PREFS_KEY)
    prefsCache = parseMinimalSidebarPrefs(raw === undefined ? event.newValue : raw)
    notify(prefsListeners)
  }
}

function attachStorageListener(): () => void {
  storageListenerCount += 1
  if (storageListenerCount === 1 && typeof window !== 'undefined') {
    window.addEventListener('storage', onStorageEvent)
  }
  return () => {
    storageListenerCount -= 1
    if (storageListenerCount === 0 && typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorageEvent)
    }
  }
}

function subscribeSet(listeners: Set<() => void>, listener: () => void): () => void {
  listeners.add(listener)
  const detach = attachStorageListener()
  return () => {
    listeners.delete(listener)
    detach()
  }
}

const subscribeEnabled = (listener: () => void): (() => void) =>
  subscribeSet(enabledListeners, listener)
const subscribePrefs = (listener: () => void): (() => void) =>
  subscribeSet(prefsListeners, listener)

export function readMinimalSidebarEnabled(): boolean {
  if (enabledCache === null) {
    const raw = readStorageItem(MINIMAL_SIDEBAR_ENABLED_KEY)
    enabledCache = raw === undefined ? false : parseMinimalSidebarEnabled(raw)
  }
  return enabledCache
}

export function setMinimalSidebarEnabled(enabled: boolean): void {
  if (readMinimalSidebarEnabled() === enabled) {
    return
  }
  enabledCache = enabled
  writeStorageItem(MINIMAL_SIDEBAR_ENABLED_KEY, enabled ? 'true' : 'false')
  notify(enabledListeners)
}

export const toggleMinimalSidebarEnabled = (): void =>
  setMinimalSidebarEnabled(!readMinimalSidebarEnabled())

export function useMinimalSidebarEnabled(): boolean {
  return useSyncExternalStore(subscribeEnabled, readMinimalSidebarEnabled, () => false)
}

export function readMinimalSidebarPrefs(): MinimalSidebarPrefs {
  if (prefsCache === null) {
    const raw = readStorageItem(MINIMAL_SIDEBAR_PREFS_KEY)
    prefsCache = raw === undefined ? DEFAULT_MINIMAL_SIDEBAR_PREFS : parseMinimalSidebarPrefs(raw)
  }
  return prefsCache
}

function updatePrefs(updater: (current: MinimalSidebarPrefs) => MinimalSidebarPrefs): void {
  const current = readMinimalSidebarPrefs()
  const next = updater(current)
  if (next === current) {
    return
  }
  const normalized: MinimalSidebarPrefs = { ...next, version: MINIMAL_SIDEBAR_PREFS_VERSION }
  prefsCache = normalized
  writeStorageItem(MINIMAL_SIDEBAR_PREFS_KEY, JSON.stringify(normalized))
  notify(prefsListeners)
}

export function useMinimalSidebarPrefs(): MinimalSidebarPrefs {
  return useSyncExternalStore(
    subscribePrefs,
    readMinimalSidebarPrefs,
    () => DEFAULT_MINIMAL_SIDEBAR_PREFS
  )
}

export function setMinimalSidebarView(view: MinimalSidebarView): void {
  updatePrefs((current) => (current.view === view ? current : { ...current, view }))
}

export function toggleMinimalSidebarOnlyAttention(): void {
  updatePrefs((current) => ({ ...current, onlyAttention: !current.onlyAttention }))
}

export function toggleMinimalSidebarTempWorktrees(): void {
  updatePrefs((current) => ({ ...current, showTempWorktrees: !current.showTempWorktrees }))
}

export function selectMinimalSidebarDevice(device: MinimalSidebarDeviceScope): void {
  updatePrefs((current) => {
    const next: MinimalSidebarDeviceScope =
      device !== 'all' && current.activeDevice === device ? 'all' : device
    return current.activeDevice === next ? current : { ...current, activeDevice: next }
  })
}

export function toggleMinimalSidebarSectionFold(section: MinimalSidebarSectionFoldKey): void {
  updatePrefs((current) => ({
    ...current,
    folds: { ...current.folds, [section]: !current.folds[section] }
  }))
}

export function setMinimalSidebarBotOpen(
  botKey: string,
  open: boolean,
  defaultOpenBotKey: string | null
): void {
  updatePrefs((current) => {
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
  updatePrefs((current) => {
    const nextUnsettled = { ...current.unsettledRows, [rowId]: stamped }
    const hadSettled = Object.hasOwn(current.settledRows, rowId)
    const nextSettled = hadSettled
      ? Object.fromEntries(Object.entries(current.settledRows).filter(([key]) => key !== rowId))
      : current.settledRows
    return {
      ...current,
      unsettledRows: capSettlementMap(Object.entries(nextUnsettled)),
      settledRows: nextSettled
    }
  })
}

export function settleMinimalSidebarRow(rowId: string, settledAt: number): void {
  const stamped = Math.max(1, settledAt)
  updatePrefs((current) => {
    const hadUnsettled = Object.hasOwn(current.unsettledRows, rowId)
    const nextUnsettled = hadUnsettled
      ? Object.fromEntries(Object.entries(current.unsettledRows).filter(([key]) => key !== rowId))
      : current.unsettledRows
    const nextSettled = { ...current.settledRows, [rowId]: stamped }
    return {
      ...current,
      unsettledRows: nextUnsettled,
      settledRows: capSettlementMap(Object.entries(nextSettled))
    }
  })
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
  updatePrefs((current) => {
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
      unsettledRows: nextUnsettled
        ? capSettlementMap(Object.entries(nextUnsettled))
        : current.unsettledRows,
      settledRows: nextSettled
    }
  })
}

export function resetMinimalSidebarPrefsForTest(): void {
  enabledCache = null
  prefsCache = null
}
