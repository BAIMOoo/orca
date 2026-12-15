import { useSyncExternalStore } from 'react'
import type { ChatMarginSpanPreset } from './chat-margins-contracts'

export const CHAT_MARGINS_PREFS_STORAGE_KEY = 'orca.chatMargins.prefs.v1'
export const CHAT_MARGINS_PREFS_VERSION = 1 as const

export type ChatMarginFloatingPoint = {
  left: number
  top: number
}

export type ChatMarginsPrefs = {
  version: typeof CHAT_MARGINS_PREFS_VERSION
  treeSpanPreset: ChatMarginSpanPreset
  treePanelCollapsed: boolean
  memoCollapsed: boolean
  memoLifted: boolean
  memoPosition: ChatMarginFloatingPoint | null
  preferredBriefModelId: string | null
}

export const DEFAULT_CHAT_MARGINS_PREFS: ChatMarginsPrefs = {
  version: CHAT_MARGINS_PREFS_VERSION,
  treeSpanPreset: 'normal',
  treePanelCollapsed: false,
  memoCollapsed: false,
  memoLifted: false,
  memoPosition: null,
  preferredBriefModelId: null
}

let prefsCache: ChatMarginsPrefs | null = null
let storageListenerCount = 0
const prefsListeners = new Set<() => void>()

function isSpanPreset(value: unknown): value is ChatMarginSpanPreset {
  return value === 'compact' || value === 'normal' || value === 'airy'
}

function parseFloatingPoint(value: unknown): ChatMarginFloatingPoint | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const left = 'left' in value ? value.left : undefined
  const top = 'top' in value ? value.top : undefined
  if (
    typeof left !== 'number' ||
    !Number.isFinite(left) ||
    typeof top !== 'number' ||
    !Number.isFinite(top)
  ) {
    return null
  }
  return {
    left: Math.round(left),
    top: Math.round(top)
  }
}

export function parseChatMarginsPrefs(raw: string | null | undefined): ChatMarginsPrefs {
  if (!raw) {
    return DEFAULT_CHAT_MARGINS_PREFS
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return DEFAULT_CHAT_MARGINS_PREFS
    }
    const treeSpanPreset = 'treeSpanPreset' in parsed ? parsed.treeSpanPreset : undefined
    const treePanelCollapsed =
      'treePanelCollapsed' in parsed ? parsed.treePanelCollapsed : undefined
    const memoCollapsed = 'memoCollapsed' in parsed ? parsed.memoCollapsed : undefined
    const rawMemoLifted = 'memoLifted' in parsed ? parsed.memoLifted : undefined
    const rawMemoPosition = 'memoPosition' in parsed ? parsed.memoPosition : undefined
    const preferredBriefModelId =
      'preferredBriefModelId' in parsed ? parsed.preferredBriefModelId : undefined
    const memoPosition = parseFloatingPoint(rawMemoPosition)
    const memoLifted = rawMemoLifted === true && memoPosition !== null
    return {
      version: CHAT_MARGINS_PREFS_VERSION,
      treeSpanPreset: isSpanPreset(treeSpanPreset) ? treeSpanPreset : 'normal',
      treePanelCollapsed: treePanelCollapsed === true,
      memoCollapsed: memoCollapsed === true,
      memoLifted,
      memoPosition: memoLifted ? memoPosition : null,
      preferredBriefModelId:
        typeof preferredBriefModelId === 'string' && preferredBriefModelId.length > 0
          ? preferredBriefModelId
          : null
    }
  } catch {
    return DEFAULT_CHAT_MARGINS_PREFS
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

function notifyPrefsListeners(): void {
  for (const listener of prefsListeners) {
    listener()
  }
}

function onStorageEvent(event: StorageEvent): void {
  if (event.key === null || event.key === CHAT_MARGINS_PREFS_STORAGE_KEY) {
    const raw = readStorageItem(CHAT_MARGINS_PREFS_STORAGE_KEY)
    prefsCache = parseChatMarginsPrefs(raw === undefined ? event.newValue : raw)
    notifyPrefsListeners()
  }
}

function subscribePrefs(listener: () => void): () => void {
  prefsListeners.add(listener)
  storageListenerCount += 1
  if (storageListenerCount === 1 && typeof window !== 'undefined') {
    window.addEventListener('storage', onStorageEvent)
  }
  return () => {
    prefsListeners.delete(listener)
    storageListenerCount -= 1
    if (storageListenerCount === 0 && typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorageEvent)
    }
  }
}

export function readChatMarginsPrefs(): ChatMarginsPrefs {
  if (prefsCache === null) {
    const raw = readStorageItem(CHAT_MARGINS_PREFS_STORAGE_KEY)
    prefsCache = raw === undefined ? DEFAULT_CHAT_MARGINS_PREFS : parseChatMarginsPrefs(raw)
  }
  return prefsCache
}

export function updateChatMarginsPrefs(
  updater: (current: ChatMarginsPrefs) => ChatMarginsPrefs
): void {
  const current = readChatMarginsPrefs()
  const next = updater(current)
  if (next === current) {
    return
  }
  const normalized: ChatMarginsPrefs = {
    ...next,
    version: CHAT_MARGINS_PREFS_VERSION
  }
  prefsCache = normalized
  writeStorageItem(CHAT_MARGINS_PREFS_STORAGE_KEY, JSON.stringify(normalized))
  notifyPrefsListeners()
}

export function useChatMarginsPrefs(): ChatMarginsPrefs {
  return useSyncExternalStore(
    subscribePrefs,
    readChatMarginsPrefs,
    () => DEFAULT_CHAT_MARGINS_PREFS
  )
}

export function setChatMarginTreeSpanPreset(preset: ChatMarginSpanPreset): void {
  updateChatMarginsPrefs((current) =>
    current.treeSpanPreset === preset ? current : { ...current, treeSpanPreset: preset }
  )
}

export function setChatMarginTreePanelCollapsed(collapsed: boolean): void {
  updateChatMarginsPrefs((current) =>
    current.treePanelCollapsed === collapsed
      ? current
      : { ...current, treePanelCollapsed: collapsed }
  )
}

export function setChatMarginMemoCollapsed(collapsed: boolean): void {
  updateChatMarginsPrefs((current) =>
    current.memoCollapsed === collapsed ? current : { ...current, memoCollapsed: collapsed }
  )
}

export function setChatMarginMemoFloatingPosition(position: ChatMarginFloatingPoint): void {
  const rounded = { left: Math.round(position.left), top: Math.round(position.top) }
  updateChatMarginsPrefs((current) => {
    if (
      current.memoLifted &&
      current.memoPosition?.left === rounded.left &&
      current.memoPosition?.top === rounded.top
    ) {
      return current
    }
    return {
      ...current,
      memoLifted: true,
      memoPosition: rounded
    }
  })
}

export function resetChatMarginMemoDock(): void {
  updateChatMarginsPrefs((current) =>
    !current.memoLifted && current.memoPosition === null
      ? current
      : { ...current, memoLifted: false, memoPosition: null }
  )
}

export function setChatMarginPreferredBriefModelId(modelId: string | null): void {
  updateChatMarginsPrefs((current) =>
    current.preferredBriefModelId === modelId
      ? current
      : { ...current, preferredBriefModelId: modelId }
  )
}

export function resetChatMarginsPrefsForTest(): void {
  prefsCache = null
}
