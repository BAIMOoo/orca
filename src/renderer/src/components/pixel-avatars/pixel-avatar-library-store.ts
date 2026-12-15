import { useSyncExternalStore } from 'react'
import { isUploadAvatar } from '../../../../shared/bot-avatar'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import {
  collectCustomPixelAvatarItems,
  parseCustomLibraryJson,
  readCustomPixelAvatarItem
} from './pixel-avatar-codec'
import {
  isPixelAvatarId,
  isPixelAvatarRecord,
  isPixelAvatarTimestamp,
  isPixelGridSize,
  type BotPixelAvatarSource,
  type CustomPixelAvatarItem,
  type PixelLibraryImportResult,
  type PixelLibraryWriteError,
  type PixelLibraryWriteResult
} from './pixel-avatar-types'

export const PIXEL_AVATAR_LIBRARY_KEY = 'orca.pixelAvatars.library.v1'
export const PIXEL_AVATAR_SOURCES_KEY = 'orca.pixelAvatars.sources.v1'
export const MAX_CUSTOM_PIXEL_AVATARS = 100
const MAX_PIXEL_AVATAR_SOURCES = 300
const MAX_STORED_LENGTH = 2 * 1024 * 1024

type Library = readonly CustomPixelAvatarItem[]
type Sources = Readonly<Record<string, BotPixelAvatarSource>>
type Draft = Omit<CustomPixelAvatarItem, 'id' | 'updatedAt'>
type Replacement = Omit<Draft, 'name'> & { readonly name?: string }

function success<T>(value: T): { ok: true; value: T } {
  return { ok: true, value }
}

function failure(
  error: PixelLibraryWriteError,
  message: string
): { ok: false; error: PixelLibraryWriteError; message: string } {
  return { ok: false, error, message }
}

function createStoredSnapshot<T>(key: string, empty: T, decode: (data: unknown) => T) {
  let lastRaw: string | null | undefined
  let snapshot = empty
  const listeners = new Set<() => void>()
  const notify = (): void => listeners.forEach((listener) => listener())
  function parse(raw: string | null): T {
    if (raw === lastRaw) {
      return snapshot
    }
    if (raw === null || raw.length > MAX_STORED_LENGTH) {
      return empty
    }
    try {
      return decode(JSON.parse(raw))
    } catch {
      return empty
    }
  }
  function refresh(): void {
    try {
      const raw = window.localStorage.getItem(key)
      snapshot = parse(raw)
      lastRaw = raw
    } catch {
      // Storage can be disabled after a snapshot has been read.
    }
  }
  function onStorage(event: StorageEvent): void {
    if (event.key === key || event.key === null) {
      const previous = snapshot
      refresh()
      if (snapshot !== previous) {
        notify()
      }
    }
  }
  return {
    read(): T {
      if (lastRaw === undefined || listeners.size === 0) {
        refresh()
      }
      return snapshot
    },
    subscribe(listener: () => void): () => void {
      if (listeners.size === 0 && typeof window !== 'undefined') {
        window.addEventListener('storage', onStorage)
        refresh()
      }
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0 && typeof window !== 'undefined') {
          window.removeEventListener('storage', onStorage)
        }
      }
    },
    update<R>(
      change: (current: T) => PixelLibraryWriteResult<{ next: T; value: R }>
    ): PixelLibraryWriteResult<R> {
      let value: R
      try {
        const storage = window.localStorage
        const current = parse(storage.getItem(key))
        const result = change(current)
        if (!result.ok) {
          return result
        }
        const { next } = result.value
        if (next === current) {
          return success(result.value.value)
        }
        const raw = JSON.stringify(next)
        storage.setItem(key, raw)
        lastRaw = raw
        snapshot = next
        value = result.value.value
      } catch (error) {
        const name = error && typeof error === 'object' && 'name' in error ? error.name : undefined
        if (name === 'QuotaExceededError') {
          return failure(
            'quota_exceeded',
            'Local storage is full. Export your avatars as a backup.'
          )
        }
        return failure(
          'storage_unavailable',
          'Local storage is unavailable. Export your avatars as a backup.'
        )
      }
      notify()
      return success(value)
    }
  }
}

const EMPTY_LIBRARY: Library = Object.freeze([])
const library = createStoredSnapshot(PIXEL_AVATAR_LIBRARY_KEY, EMPTY_LIBRARY, (data): Library => {
  return Array.isArray(data)
    ? Object.freeze(
        collectCustomPixelAvatarItems(data, { maxItems: MAX_CUSTOM_PIXEL_AVATARS }).imported
      )
    : EMPTY_LIBRARY
})

function readSource(value: unknown): BotPixelAvatarSource | null {
  if (!isPixelAvatarRecord(value, ['kind', 'sourceId', 'gridSize', 'avatarVersion', 'updatedAt'])) {
    return null
  }
  const { kind, sourceId, gridSize, avatarVersion, updatedAt } = value
  if (
    (kind !== 'preset' && kind !== 'custom') ||
    !isPixelAvatarId(sourceId) ||
    !isPixelGridSize(gridSize) ||
    !isPixelAvatarId(avatarVersion) ||
    avatarVersion.length <= 'upload:'.length ||
    !isUploadAvatar(avatarVersion) ||
    !isPixelAvatarTimestamp(updatedAt)
  ) {
    return null
  }
  return Object.freeze({ kind, sourceId, gridSize, avatarVersion, updatedAt })
}

const EMPTY_SOURCES: Sources = Object.freeze({})
const sources = createStoredSnapshot(PIXEL_AVATAR_SOURCES_KEY, EMPTY_SOURCES, (data): Sources => {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return EMPTY_SOURCES
  }
  const entries: [string, BotPixelAvatarSource][] = []
  for (const [key, value] of Object.entries(data).slice(0, MAX_PIXEL_AVATAR_SOURCES)) {
    const ids = key.split('\0')
    const source = readSource(value)
    if (ids.length === 2 && ids.every(isPixelAvatarId) && source) {
      entries.push([key, source])
    }
  }
  return Object.freeze(Object.fromEntries(entries))
})

export const getCustomAvatarLibrary = library.read
export const subscribeCustomAvatarLibrary = library.subscribe

export function useCustomAvatarLibrary(): Library {
  return useSyncExternalStore(library.subscribe, library.read, () => EMPTY_LIBRARY)
}

function readCustomAvatarDraft(id: string, { name, gridSize, pixels, sourcePresetId }: Draft) {
  const updatedAt = Date.now()
  return readCustomPixelAvatarItem({ id, name, gridSize, pixels, sourcePresetId, updatedAt })
}

export function createCustomAvatar(draft: Draft): PixelLibraryWriteResult<CustomPixelAvatarItem> {
  return library.update((items) => {
    if (items.length >= MAX_CUSTOM_PIXEL_AVATARS) {
      return failure('validation_failed', 'The custom avatar library is full.')
    }
    const item = readCustomAvatarDraft(createNonSecureContextUuid(), draft)
    if (!item) {
      return failure('validation_failed', 'The avatar name or pixel grid is invalid.')
    }
    return success({ next: Object.freeze([item, ...items]), value: item })
  })
}

function editCustomAvatar(
  id: string,
  edit: (item: CustomPixelAvatarItem) => Draft
): PixelLibraryWriteResult<CustomPixelAvatarItem> {
  return library.update((items) => {
    const existing = items.find((item) => item.id === id)
    if (!existing) {
      return failure('validation_failed', 'The custom avatar no longer exists.')
    }
    const item = readCustomAvatarDraft(id, edit(existing))
    if (!item) {
      return failure('validation_failed', 'The avatar name or pixel grid is invalid.')
    }
    const next = items.map((current) => (current.id === id ? item : current))
    return success({ next: Object.freeze(next), value: item })
  })
}

export function overwriteCustomAvatar(
  id: string,
  draft: Replacement
): PixelLibraryWriteResult<CustomPixelAvatarItem> {
  return editCustomAvatar(id, (item) => ({
    name: draft.name ?? item.name,
    gridSize: draft.gridSize,
    pixels: draft.pixels,
    sourcePresetId: 'sourcePresetId' in draft ? draft.sourcePresetId : item.sourcePresetId
  }))
}

export function renameCustomAvatar(
  id: string,
  name: string
): PixelLibraryWriteResult<CustomPixelAvatarItem> {
  return editCustomAvatar(id, (item) => ({ ...item, name }))
}

export function deleteCustomAvatar(id: string): PixelLibraryWriteResult {
  return library.update((items) => {
    const next = items.filter((item) => item.id !== id)
    if (next.length === items.length) {
      return failure('validation_failed', 'The custom avatar no longer exists.')
    }
    return success({ next: Object.freeze(next), value: undefined })
  })
}

export function importCustomAvatars(
  input: readonly CustomPixelAvatarItem[] | string
): PixelLibraryWriteResult<PixelLibraryImportResult> {
  return library.update((items) => {
    const options = {
      maxItems: MAX_CUSTOM_PIXEL_AVATARS - items.length,
      existingIds: new Set(items.map((item) => item.id))
    }
    const value =
      typeof input === 'string'
        ? parseCustomLibraryJson(input, options)
        : collectCustomPixelAvatarItems(input, options)
    const next = value.imported.length === 0 ? items : Object.freeze([...items, ...value.imported])
    return success({ next, value })
  })
}

export function recordBotPixelAvatarSource(
  hostId: string,
  botId: string,
  source: BotPixelAvatarSource
): PixelLibraryWriteResult {
  const { kind, sourceId, gridSize, avatarVersion, updatedAt } = source ?? {}
  const normalized = readSource({ kind, sourceId, gridSize, avatarVersion, updatedAt })
  if (!isPixelAvatarId(hostId) || !isPixelAvatarId(botId) || !normalized) {
    return failure('validation_failed', 'The bot pixel avatar source is invalid.')
  }
  const key = `${hostId}\0${botId}`
  return sources.update((current) => {
    const others = Object.entries(current).filter(([id]) => id !== key)
    const next = Object.freeze(
      Object.fromEntries([[key, normalized], ...others.slice(0, MAX_PIXEL_AVATAR_SOURCES - 1)])
    )
    return success({ next, value: undefined })
  })
}

export function clearBotPixelAvatarSource(hostId: string, botId: string): PixelLibraryWriteResult {
  if (!isPixelAvatarId(hostId) || !isPixelAvatarId(botId)) {
    return failure('validation_failed', 'The bot pixel avatar source is invalid.')
  }
  const key = `${hostId}\0${botId}`
  return sources.update((current) => {
    const { [key]: removed, ...next } = current
    return success({ next: removed ? Object.freeze(next) : current, value: undefined })
  })
}

export function getBotPixelAvatarSource(hostId: string, botId: string) {
  return isPixelAvatarId(hostId) && isPixelAvatarId(botId)
    ? sources.read()[`${hostId}\0${botId}`]
    : undefined
}

export function useBotPixelAvatarSource(hostId: string, botId: string) {
  return useSyncExternalStore(
    sources.subscribe,
    () => getBotPixelAvatarSource(hostId, botId),
    () => undefined
  )
}

export function isLocallyTrackedPixelUpload(
  hostId: string,
  botId: string,
  avatarValue: string | null | undefined
): boolean {
  const source = getBotPixelAvatarSource(hostId, botId)
  return source !== undefined && source.avatarVersion === avatarValue
}
