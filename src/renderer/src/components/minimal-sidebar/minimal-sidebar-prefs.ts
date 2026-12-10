import { useSyncExternalStore } from 'react'
import { parseExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type {
  MinimalSidebarDeviceScope,
  MinimalSidebarFolds,
  MinimalSidebarPrefs,
  MinimalSidebarSectionFoldKey,
  MinimalSidebarView
} from './minimal-sidebar-types'

export const MINIMAL_SIDEBAR_ENABLED_KEY = 'orca.minimalSidebar.enabled'
export const MINIMAL_SIDEBAR_PREFS_KEY = 'orca.minimalSidebar.prefs'

const DEFAULT_FOLDS: MinimalSidebarFolds = {
  needs: true,
  done: true,
  working: false,
  archive: true,
  openBotKeys: {},
  hasExplicitBotFolds: false
}

const DEFAULT_PREFS: MinimalSidebarPrefs = {
  view: 'status',
  onlyAttention: false,
  showTempWorktrees: false,
  activeDevice: 'all',
  folds: DEFAULT_FOLDS
}

let enabledCache: boolean | null = null
let prefsCache: MinimalSidebarPrefs | null = null
let storageListenerCount = 0
const enabledListeners = new Set<() => void>()
const prefsListeners = new Set<() => void>()

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseEnabled(raw: string | null): boolean {
  return raw === 'true'
}

function parseDeviceScope(value: unknown): MinimalSidebarDeviceScope {
  if (typeof value !== 'string' || value === 'all') {
    return 'all'
  }
  return parseExecutionHostId(value)?.id ?? 'all'
}

function parseOpenBotKeys(value: unknown): Readonly<Record<string, boolean>> {
  if (!isRecord(value)) {
    return {}
  }
  const result: Record<string, boolean> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'boolean') {
      result[key] = entry
    }
  }
  return result
}

function parsePrefs(raw: string | null): MinimalSidebarPrefs {
  if (!raw) {
    return DEFAULT_PREFS
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed)) {
      return DEFAULT_PREFS
    }
    const rawFolds = isRecord(parsed.folds) ? parsed.folds : {}
    return {
      view: parsed.view === 'bots' ? 'bots' : 'status',
      onlyAttention: parsed.onlyAttention === true,
      showTempWorktrees: parsed.showTempWorktrees === true,
      activeDevice: parseDeviceScope(parsed.activeDevice),
      folds: {
        needs: typeof rawFolds.needs === 'boolean' ? rawFolds.needs : DEFAULT_FOLDS.needs,
        done: typeof rawFolds.done === 'boolean' ? rawFolds.done : DEFAULT_FOLDS.done,
        working: typeof rawFolds.working === 'boolean' ? rawFolds.working : DEFAULT_FOLDS.working,
        archive: typeof rawFolds.archive === 'boolean' ? rawFolds.archive : DEFAULT_FOLDS.archive,
        openBotKeys: parseOpenBotKeys(rawFolds.openBotKeys),
        hasExplicitBotFolds: rawFolds.hasExplicitBotFolds === true
      }
    }
  } catch {
    return DEFAULT_PREFS
  }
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
    const next = parseEnabled(raw === undefined ? event.newValue : raw)
    if (enabledCache !== next) {
      enabledCache = next
      notify(enabledListeners)
    }
  }
  if (event.key === null || event.key === MINIMAL_SIDEBAR_PREFS_KEY) {
    const raw = readStorageItem(MINIMAL_SIDEBAR_PREFS_KEY)
    prefsCache = parsePrefs(raw === undefined ? event.newValue : raw)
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
    enabledCache = raw === undefined ? false : parseEnabled(raw)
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
    prefsCache = raw === undefined ? DEFAULT_PREFS : parsePrefs(raw)
  }
  return prefsCache
}

function updatePrefs(updater: (current: MinimalSidebarPrefs) => MinimalSidebarPrefs): void {
  const current = readMinimalSidebarPrefs()
  const next = updater(current)
  if (next === current) {
    return
  }
  prefsCache = next
  writeStorageItem(MINIMAL_SIDEBAR_PREFS_KEY, JSON.stringify(next))
  notify(prefsListeners)
}

export function useMinimalSidebarPrefs(): MinimalSidebarPrefs {
  return useSyncExternalStore(subscribePrefs, readMinimalSidebarPrefs, () => DEFAULT_PREFS)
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

export function toggleMinimalSidebarBotFold(
  botKey: string,
  currentlyOpen: boolean,
  defaultOpenBotKey: string | null
): void {
  updatePrefs((current) => {
    const baseOpen = current.folds.hasExplicitBotFolds
      ? { ...current.folds.openBotKeys }
      : defaultOpenBotKey
        ? { [defaultOpenBotKey]: true }
        : {}
    baseOpen[botKey] = !currentlyOpen
    return {
      ...current,
      folds: { ...current.folds, openBotKeys: baseOpen, hasExplicitBotFolds: true }
    }
  })
}

export function resetMinimalSidebarPrefsForTest(): void {
  enabledCache = null
  prefsCache = null
}
