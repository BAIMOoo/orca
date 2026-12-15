import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PIXEL_AVATAR_LIBRARY_KEY,
  PIXEL_AVATAR_SOURCES_KEY,
  clearBotPixelAvatarSource,
  createCustomAvatar,
  deleteCustomAvatar,
  getBotPixelAvatarSource,
  getCustomAvatarLibrary,
  importCustomAvatars,
  isLocallyTrackedPixelUpload,
  overwriteCustomAvatar,
  recordBotPixelAvatarSource,
  renameCustomAvatar,
  subscribeCustomAvatarLibrary
} from './pixel-avatar-library-store'
import type { BotPixelAvatarSource, CustomPixelAvatarItem } from './pixel-avatar-types'

class StorageWindow extends EventTarget {
  data = new Map<string, string>()
  setItemError?: string
  blocked = false
  get localStorage() {
    if (this.blocked) {
      throw new DOMException('Storage unavailable', 'SecurityError')
    }
    return {
      getItem: (key: string) => this.data.get(key) ?? null,
      setItem: (key: string, raw: string) => {
        if (this.setItemError) {
          throw new DOMException('Write rejected', this.setItemError)
        }
        this.data.set(key, raw)
      }
    }
  }
  storageEvent(key: string | null) {
    this.dispatchEvent(Object.assign(new Event('storage'), { key }))
  }
}

function draft(name: string, color = '#457abb') {
  return {
    name,
    gridSize: 12 as const,
    pixels: Array.from({ length: 12 }, () => Array(12).fill(color))
  }
}

function item(id: string): CustomPixelAvatarItem {
  return { ...draft(id), id, updatedAt: 100 }
}

const source: BotPixelAvatarSource = {
  kind: 'preset',
  sourceId: 'rei',
  gridSize: 12,
  avatarVersion: 'upload:aaa',
  updatedAt: 100
}

let storageWindow: StorageWindow

beforeEach(() => {
  storageWindow = new StorageWindow()
  vi.stubGlobal('window', storageWindow)
})
afterEach(() => vi.unstubAllGlobals())

describe('custom avatar library', () => {
  it('persists only avatar fields from a create draft with extra properties', () => {
    const avatar = { ...draft('New avatar'), sourcePresetId: 'rei' }
    const draftWithExtras = { ...avatar, preview: true }

    expect(createCustomAvatar(draftWithExtras)).toStrictEqual({
      ok: true,
      value: { ...avatar, id: expect.any(String), updatedAt: expect.any(Number) }
    })
  })

  it('keeps the saved name and preset when overwriting with an undefined name', () => {
    const saved = { ...item('saved'), sourcePresetId: 'rei' }
    storageWindow.data.set(PIXEL_AVATAR_LIBRARY_KEY, JSON.stringify([saved]))
    const replacement = { ...draft('Unused', '#123456'), name: undefined }

    expect(overwriteCustomAvatar('saved', replacement)).toStrictEqual({
      ok: true,
      value: { ...saved, pixels: replacement.pixels, updatedAt: expect.any(Number) }
    })
  })

  it('updates the name and preset on overwrite while ignoring extra properties', () => {
    storageWindow.data.set(PIXEL_AVATAR_LIBRARY_KEY, JSON.stringify([item('saved')]))
    const replacement = { ...draft('Edited', '#123456'), sourcePresetId: 'luffy' }
    const draftWithExtras = { ...replacement, preview: true }
    const edited = { ...replacement, id: 'saved', updatedAt: expect.any(Number) }

    expect(overwriteCustomAvatar('saved', draftWithExtras)).toStrictEqual({
      ok: true,
      value: edited
    })
    expect(
      overwriteCustomAvatar('saved', { ...replacement, sourcePresetId: undefined })
    ).toStrictEqual({
      ok: true,
      value: { ...draft('Edited', '#123456'), id: 'saved', updatedAt: expect.any(Number) }
    })
  })

  it.each([
    ['QuotaExceededError', 'quota_exceeded'],
    ['SecurityError', 'storage_unavailable']
  ] as const)('no-silent-loss-on-quota or storage denial (%s)', (name, error) => {
    storageWindow.data.set(PIXEL_AVATAR_LIBRARY_KEY, JSON.stringify([item('saved')]))
    const notifications: (readonly CustomPixelAvatarItem[])[] = []
    const unsubscribe = subscribeCustomAvatarLibrary(() =>
      notifications.push(getCustomAvatarLibrary())
    )
    try {
      const previous = getCustomAvatarLibrary()
      const raw = storageWindow.data.get(PIXEL_AVATAR_LIBRARY_KEY)
      storageWindow.setItemError = name
      const writes = [
        createCustomAvatar(draft('Second')),
        overwriteCustomAvatar('saved', draft('Overwrite', '#342156')),
        renameCustomAvatar('saved', 'Renamed'),
        deleteCustomAvatar('saved'),
        importCustomAvatars([item('other')])
      ]
      for (const result of writes) {
        expect(result).toMatchObject({ ok: false, error, message: expect.any(String) })
      }
      expect(getCustomAvatarLibrary()).toBe(previous)
      expect(notifications).toEqual([])
      expect(storageWindow.data.get(PIXEL_AVATAR_LIBRARY_KEY)).toBe(raw)

      storageWindow.setItemError = undefined
      const result = renameCustomAvatar('saved', 'Renamed')
      expect(result).toMatchObject({ ok: true, value: { id: 'saved', name: 'Renamed' } })
      const current = getCustomAvatarLibrary()
      expect(notifications).toEqual([current])
      expect(JSON.parse(storageWindow.data.get(PIXEL_AVATAR_LIBRARY_KEY)!)).toEqual(current)
    } finally {
      unsubscribe()
    }
  })

  it('returns unavailable when localStorage cannot be opened', () => {
    const previous = getCustomAvatarLibrary()
    storageWindow.blocked = true
    expect(createCustomAvatar(draft('Unsaved'))).toMatchObject({
      ok: false,
      error: 'storage_unavailable'
    })
    expect(getCustomAvatarLibrary()).toBe(previous)
  })

  it('loads cross-window events and reads the latest persisted library before applying a write', () => {
    const notifications: string[][] = []
    const unsubscribe = subscribeCustomAvatarLibrary(() => {
      notifications.push(getCustomAvatarLibrary().map(({ name }) => name))
    })
    try {
      storageWindow.data.set(PIXEL_AVATAR_LIBRARY_KEY, JSON.stringify([item('remote')]))
      storageWindow.storageEvent(PIXEL_AVATAR_LIBRARY_KEY)
      expect(notifications).toEqual([['remote']])
      storageWindow.data.set(
        PIXEL_AVATAR_LIBRARY_KEY,
        JSON.stringify([item('remote'), item('newer')])
      )
      expect(renameCustomAvatar('remote', 'Renamed').ok).toBe(true)
      expect(notifications).toEqual([['remote'], ['Renamed', 'newer']])
      storageWindow.data.clear()
      storageWindow.storageEvent(null)
      expect(notifications.at(-1)).toEqual([])
    } finally {
      unsubscribe()
    }
  })

  it('caps the library at 100, counts skipped imports and leaves existing drawings intact', () => {
    const existing = Array.from({ length: 99 }, (_, i) => item(`item-${i}`))
    storageWindow.data.set(PIXEL_AVATAR_LIBRARY_KEY, JSON.stringify(existing))
    expect(importCustomAvatars([item('item-0'), item('fits'), item('overflow')])).toEqual({
      ok: true,
      value: { imported: [item('fits')], skipped: 2 }
    })
    expect(createCustomAvatar(draft('Overflow'))).toMatchObject({
      ok: false,
      error: 'validation_failed'
    })
    expect(getCustomAvatarLibrary()).toEqual([...existing, item('fits')])
    expect(deleteCustomAvatar('fits')).toEqual({ ok: true, value: undefined })
    const created = createCustomAvatar(draft('Replacement'))
    expect(created).toMatchObject({ ok: true, value: { name: 'Replacement' } })
    if (!created.ok) {
      throw new Error(created.message)
    }
    const replacement = draft('Edited', '#123456')
    expect(overwriteCustomAvatar(created.value.id, replacement)).toMatchObject({
      ok: true,
      value: { ...replacement, id: created.value.id }
    })
  })
})

describe('bot pixel avatar source tracking', () => {
  it('persists only source fields from a record with extra properties', () => {
    const sourceWithExtras = { ...source, preview: true }

    expect(recordBotPixelAvatarSource('local', 'bot', sourceWithExtras)).toEqual({
      ok: true,
      value: undefined
    })
    expect(getBotPixelAvatarSource('local', 'bot')).toStrictEqual(source)
  })

  it('invalidates-on-version-or-host-change and only clears the addressed bot', () => {
    expect(recordBotPixelAvatarSource('local', 'bot', source)).toEqual({
      ok: true,
      value: undefined
    })
    expect(isLocallyTrackedPixelUpload('local', 'bot', 'upload:aaa')).toBe(true)
    expect(isLocallyTrackedPixelUpload('local', 'bot', 'upload:bbb')).toBe(false)
    expect(isLocallyTrackedPixelUpload('remote', 'bot', 'upload:aaa')).toBe(false)
    expect(isLocallyTrackedPixelUpload('local', 'other', 'upload:aaa')).toBe(false)
    expect(isLocallyTrackedPixelUpload('local', 'bot', null)).toBe(false)
    const remoteSource = { ...source, avatarVersion: 'upload:remote' }
    expect(recordBotPixelAvatarSource('remote', 'bot', remoteSource).ok).toBe(true)
    expect(clearBotPixelAvatarSource('local', 'bot').ok).toBe(true)
    expect(isLocallyTrackedPixelUpload('local', 'bot', 'upload:aaa')).toBe(false)
    expect(getBotPixelAvatarSource('remote', 'bot')).toEqual(remoteSource)
  })

  it('retains the 300 latest source records and collision-free host and bot keys', () => {
    const entries = Array.from({ length: 300 }, (_, i) => [`local\0bot-${i}`, source])
    storageWindow.data.set(PIXEL_AVATAR_SOURCES_KEY, JSON.stringify(Object.fromEntries(entries)))
    const update = { ...source, avatarVersion: 'upload:new' }
    expect(recordBotPixelAvatarSource('remote', 'bot-0', update).ok).toBe(true)
    const raw = storageWindow.data.get(PIXEL_AVATAR_SOURCES_KEY)!
    expect(Object.keys(JSON.parse(raw))).toHaveLength(300)
    expect(getBotPixelAvatarSource('local', 'bot-299')).toBeUndefined()
    expect(getBotPixelAvatarSource('local', 'bot-0')).toEqual(source)
    expect(getBotPixelAvatarSource('remote', 'bot-0')).toEqual(update)
    expect(recordBotPixelAvatarSource('remote\0bot-0', 'bot-0', source)).toMatchObject({
      ok: false,
      error: 'validation_failed'
    })
  })
})
