import { useSyncExternalStore } from 'react'
import {
  DEFAULT_MINIMAL_SIDEBAR_PREFS,
  MINIMAL_SIDEBAR_PREFS_VERSION,
  parseMinimalSidebarEnabled,
  parseMinimalSidebarPrefs
} from './minimal-sidebar-prefs-codec'
import type { MinimalSidebarPrefs } from './minimal-sidebar-types'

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

export function updateMinimalSidebarPrefs(
  updater: (current: MinimalSidebarPrefs) => MinimalSidebarPrefs
): void {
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

export function omitPrefsRecordKey<T>(
  map: Readonly<Record<string, T>>,
  key: string
): Readonly<Record<string, T>> {
  if (!Object.hasOwn(map, key)) {
    return map
  }
  return Object.fromEntries(Object.entries(map).filter(([entryKey]) => entryKey !== key))
}

export function resetMinimalSidebarPrefsForTest(): void {
  enabledCache = null
  prefsCache = null
}
