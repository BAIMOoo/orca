import { useSyncExternalStore } from 'react'
import type { ChatMarginTreeLayoutDir } from './chat-margins-contracts'

export const CHAT_MARGINS_PREFS_STORAGE_KEY = 'orca.chatMargins.prefs.v1'
export const CHAT_MARGINS_PREFS_VERSION = 1 as const

export type ChatMarginFloatingPoint = {
  left: number
  top: number
}

export type ChatMarginFloatingRect = {
  left: number
  top: number
  width: number
  height: number
}

export type ChatMarginsPrefs = {
  version: typeof CHAT_MARGINS_PREFS_VERSION
  treePanelOpen: boolean
  treePinned: boolean
  treeLayoutDir: ChatMarginTreeLayoutDir
  treePanelRect: ChatMarginFloatingRect | null
  memoCollapsed: boolean
  memoLifted: boolean
  memoPosition: ChatMarginFloatingPoint | null
  preferredBriefModelId: string | null
}

export const DEFAULT_CHAT_MARGINS_PREFS: ChatMarginsPrefs = {
  version: CHAT_MARGINS_PREFS_VERSION,
  treePanelOpen: false,
  treePinned: true,
  treeLayoutDir: 'horizontal',
  treePanelRect: null,
  memoCollapsed: false,
  memoLifted: false,
  memoPosition: null,
  preferredBriefModelId: null
}

let prefsCache: ChatMarginsPrefs | null = null
let storageListenerCount = 0
const prefsListeners = new Set<() => void>()

function isTreeLayoutDir(value: unknown): value is ChatMarginTreeLayoutDir {
  return value === 'horizontal' || value === 'vertical'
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

function parseFloatingRect(value: unknown): ChatMarginFloatingRect | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const left = 'left' in value ? value.left : undefined
  const top = 'top' in value ? value.top : undefined
  const width = 'width' in value ? value.width : undefined
  const height = 'height' in value ? value.height : undefined
  if (
    typeof left !== 'number' ||
    !Number.isFinite(left) ||
    typeof top !== 'number' ||
    !Number.isFinite(top) ||
    typeof width !== 'number' ||
    !Number.isFinite(width) ||
    width <= 0 ||
    typeof height !== 'number' ||
    !Number.isFinite(height) ||
    height <= 0
  ) {
    return null
  }
  return {
    left: Math.round(left),
    top: Math.round(top),
    width: Math.round(width),
    height: Math.round(height)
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
    const rawTreePanelOpen = 'treePanelOpen' in parsed ? parsed.treePanelOpen : undefined
    const rawTreePinned = 'treePinned' in parsed ? parsed.treePinned : undefined
    const rawTreeLayoutDir = 'treeLayoutDir' in parsed ? parsed.treeLayoutDir : undefined
    const rawTreePanelRect = 'treePanelRect' in parsed ? parsed.treePanelRect : undefined
    const memoCollapsed = 'memoCollapsed' in parsed ? parsed.memoCollapsed : undefined
    const rawMemoLifted = 'memoLifted' in parsed ? parsed.memoLifted : undefined
    const rawMemoPosition = 'memoPosition' in parsed ? parsed.memoPosition : undefined
    const preferredBriefModelId =
      'preferredBriefModelId' in parsed ? parsed.preferredBriefModelId : undefined
    const memoPosition = parseFloatingPoint(rawMemoPosition)
    const memoLifted = rawMemoLifted === true && memoPosition !== null
    return {
      version: CHAT_MARGINS_PREFS_VERSION,
      treePanelOpen: rawTreePanelOpen === true,
      treePinned: rawTreePinned !== false,
      treeLayoutDir: isTreeLayoutDir(rawTreeLayoutDir) ? rawTreeLayoutDir : 'horizontal',
      treePanelRect: parseFloatingRect(rawTreePanelRect),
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

export function setChatMarginTreePanelOpen(open: boolean): void {
  updateChatMarginsPrefs((current) =>
    current.treePanelOpen === open ? current : { ...current, treePanelOpen: open }
  )
}

export function setChatMarginTreePinned(pinned: boolean): void {
  updateChatMarginsPrefs((current) =>
    current.treePinned === pinned ? current : { ...current, treePinned: pinned }
  )
}

export function setChatMarginTreeLayoutDir(dir: ChatMarginTreeLayoutDir): void {
  updateChatMarginsPrefs((current) =>
    current.treeLayoutDir === dir ? current : { ...current, treeLayoutDir: dir }
  )
}

export function setChatMarginTreePanelRect(rect: ChatMarginFloatingRect): void {
  const rounded: ChatMarginFloatingRect = {
    left: Math.round(rect.left),
    top: Math.round(rect.top),
    width: Math.round(rect.width),
    height: Math.round(rect.height)
  }
  updateChatMarginsPrefs((current) => {
    if (
      current.treePanelRect?.left === rounded.left &&
      current.treePanelRect.top === rounded.top &&
      current.treePanelRect.width === rounded.width &&
      current.treePanelRect.height === rounded.height
    ) {
      return current
    }
    return { ...current, treePanelRect: rounded }
  })
}

export function resetChatMarginTreePanelRect(): void {
  updateChatMarginsPrefs((current) =>
    current.treePanelRect === null ? current : { ...current, treePanelRect: null }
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
