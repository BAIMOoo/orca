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
export const MINIMAL_SIDEBAR_PREFS_PERSIST_DEBOUNCE_MS = 120

type PrefsUpdater = (current: MinimalSidebarPrefs) => MinimalSidebarPrefs

let enabledCache: boolean | null = null
let prefsCache: MinimalSidebarPrefs | null = null
let prefsPersistDirty = false
let prefsPersistTimer: number | null = null
let persistLifecycleAttached = false
let storageListenerCount = 0
const pendingUpdaters: PrefsUpdater[] = []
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

function writeStorageItem(key: string, value: string): boolean {
  if (typeof window === 'undefined') {
    return false
  }
  try {
    window.localStorage.setItem(key, value)
    return true
  } catch {
    // Keep the in-memory cache authoritative when storage is blocked or full.
    return false
  }
}

const notify = (listeners: Set<() => void>): void => listeners.forEach((listener) => listener())

function cancelPendingPrefsPersistTimers(): void {
  if (typeof window === 'undefined') {
    prefsPersistTimer = null
    return
  }
  if (prefsPersistTimer !== null) {
    window.clearTimeout(prefsPersistTimer)
    prefsPersistTimer = null
  }
}

export function flushMinimalSidebarPrefsPersist(): void {
  cancelPendingPrefsPersistTimers()
  if (!prefsPersistDirty || prefsCache === null) {
    return
  }
  if (writeStorageItem(MINIMAL_SIDEBAR_PREFS_KEY, JSON.stringify(prefsCache))) {
    prefsPersistDirty = false
    pendingUpdaters.length = 0
  }
}

function onVisibilityChangeFlush(): void {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    flushMinimalSidebarPrefsPersist()
  }
}

function attachPersistLifecycleListeners(): void {
  if (persistLifecycleAttached || typeof window === 'undefined') {
    return
  }
  persistLifecycleAttached = true
  window.addEventListener('beforeunload', flushMinimalSidebarPrefsPersist)
  window.addEventListener('pagehide', flushMinimalSidebarPrefsPersist)
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChangeFlush)
  }
}

function detachPersistLifecycleListeners(): void {
  if (!persistLifecycleAttached || typeof window === 'undefined') {
    return
  }
  persistLifecycleAttached = false
  window.removeEventListener('beforeunload', flushMinimalSidebarPrefsPersist)
  window.removeEventListener('pagehide', flushMinimalSidebarPrefsPersist)
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', onVisibilityChangeFlush)
  }
}

function schedulePrefsPersist(): void {
  prefsPersistDirty = true
  if (typeof window === 'undefined') {
    return
  }
  attachPersistLifecycleListeners()
  cancelPendingPrefsPersistTimers()
  prefsPersistTimer = window.setTimeout(() => {
    prefsPersistTimer = null
    flushMinimalSidebarPrefsPersist()
  }, MINIMAL_SIDEBAR_PREFS_PERSIST_DEBOUNCE_MS)
}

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
    const remote = parseMinimalSidebarPrefs(raw === undefined ? event.newValue : raw)
    if (pendingUpdaters.length === 0) {
      cancelPendingPrefsPersistTimers()
      prefsPersistDirty = false
      prefsCache = remote
    } else {
      const rebased = pendingUpdaters.reduce((acc, updater) => updater(acc), remote)
      prefsCache = { ...rebased, version: MINIMAL_SIDEBAR_PREFS_VERSION }
      prefsPersistDirty = true
      if (prefsPersistTimer === null) {
        schedulePrefsPersist()
      }
    }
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

export function updateMinimalSidebarPrefs(updater: PrefsUpdater): void {
  const current = readMinimalSidebarPrefs()
  const next = updater(current)
  if (next === current) {
    return
  }
  pendingUpdaters.push(updater)
  prefsCache = { ...next, version: MINIMAL_SIDEBAR_PREFS_VERSION }
  schedulePrefsPersist()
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
  cancelPendingPrefsPersistTimers()
  prefsPersistDirty = false
  pendingUpdaters.length = 0
  detachPersistLifecycleListeners()
  enabledCache = null
  prefsCache = null
}
