import { useSyncExternalStore } from 'react'
import {
  DEFAULT_MINIMAL_SIDEBAR_PREFS,
  MINIMAL_SIDEBAR_PREFS_VERSION,
  parseMinimalSidebarEnabled,
  parseMinimalSidebarPrefs
} from './minimal-sidebar-prefs-codec'
import type { MinimalSidebarPrefs, MinimalSidebarView } from './minimal-sidebar-types'

export const MINIMAL_SIDEBAR_ENABLED_KEY = 'orca.minimalSidebar.enabled'
export const MINIMAL_SIDEBAR_PREFS_KEY = 'orca.minimalSidebar.prefs'
export const MINIMAL_SIDEBAR_VIEW_KEY = 'orca.minimalSidebar.view'
export const MINIMAL_SIDEBAR_PREFS_PERSIST_DEBOUNCE_MS = 120

type PrefsUpdater = (current: MinimalSidebarPrefs) => MinimalSidebarPrefs

let enabledCache: boolean | null = null
let prefsCache: MinimalSidebarPrefs | null = null
let pendingView: MinimalSidebarView | null = null
let viewPersistDirty = false
let viewPersistTimer: number | null = null
let persistLifecycleAttached = false
let storageListenerCount = 0
const enabledListeners = new Set<() => void>()
const prefsListeners = new Set<() => void>()

function parseStoredView(raw: string | null | undefined): MinimalSidebarView | null {
  return raw === 'status' || raw === 'bots' || raw === 'working' ? raw : null
}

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

function cancelPendingViewPersistTimer(): void {
  if (typeof window === 'undefined') {
    viewPersistTimer = null
    return
  }
  if (viewPersistTimer !== null) {
    window.clearTimeout(viewPersistTimer)
    viewPersistTimer = null
  }
}

export function flushMinimalSidebarPrefsPersist(): void {
  cancelPendingViewPersistTimer()
  if (!viewPersistDirty || pendingView === null) {
    return
  }
  if (writeStorageItem(MINIMAL_SIDEBAR_VIEW_KEY, pendingView)) {
    viewPersistDirty = false
    pendingView = null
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

function scheduleViewPersist(): void {
  viewPersistDirty = true
  if (typeof window === 'undefined') {
    return
  }
  attachPersistLifecycleListeners()
  cancelPendingViewPersistTimer()
  viewPersistTimer = window.setTimeout(() => {
    viewPersistTimer = null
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
    const resolvedView =
      (viewPersistDirty ? pendingView : null) ??
      parseStoredView(readStorageItem(MINIMAL_SIDEBAR_VIEW_KEY)) ??
      remote.view
    prefsCache = resolvedView === remote.view ? remote : { ...remote, view: resolvedView }
    notify(prefsListeners)
  }
  if (event.key === MINIMAL_SIDEBAR_VIEW_KEY && !viewPersistDirty) {
    const storedView =
      parseStoredView(readStorageItem(MINIMAL_SIDEBAR_VIEW_KEY)) ?? parseStoredView(event.newValue)
    if (storedView !== null) {
      const current = readMinimalSidebarPrefs()
      if (current.view !== storedView) {
        prefsCache = { ...current, view: storedView, version: MINIMAL_SIDEBAR_PREFS_VERSION }
        notify(prefsListeners)
      }
    }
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
    const base = raw === undefined ? DEFAULT_MINIMAL_SIDEBAR_PREFS : parseMinimalSidebarPrefs(raw)
    const storedView = parseStoredView(readStorageItem(MINIMAL_SIDEBAR_VIEW_KEY))
    prefsCache =
      storedView !== null && storedView !== base.view ? { ...base, view: storedView } : base
  }
  return prefsCache
}

export function setMinimalSidebarViewPref(view: MinimalSidebarView): void {
  const current = readMinimalSidebarPrefs()
  if (current.view === view) {
    return
  }
  prefsCache = { ...current, view, version: MINIMAL_SIDEBAR_PREFS_VERSION }
  pendingView = view
  scheduleViewPersist()
  notify(prefsListeners)
}

export function updateMinimalSidebarPrefs(updater: PrefsUpdater): void {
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
  cancelPendingViewPersistTimer()
  viewPersistDirty = false
  pendingView = null
  detachPersistLifecycleListeners()
  enabledCache = null
  prefsCache = null
}
