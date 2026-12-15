/* oxlint-disable typescript/consistent-type-definitions -- These interfaces are the frozen Wave 1 contract. */
export type PixelGridSize = 12 | 16
export type PixelMatrix = readonly (readonly (string | null)[])[]
export type AnimePixelCategory = 'shonen' | 'hero' | 'heroine' | 'mascot' | 'classic'
export type ImageQuantizeMode = 'original' | '16' | '8'

export interface PixelSpriteEntry {
  readonly id: string
  readonly name: string
  readonly nameEn: string
  readonly series: string
  readonly seriesEn: string
  readonly category: AnimePixelCategory
  readonly gridSize: 12
  readonly palette: Readonly<Record<string, string>>
  readonly grid: readonly string[]
}

export interface CustomPixelAvatarItem {
  readonly id: string
  readonly name: string
  readonly gridSize: PixelGridSize
  readonly pixels: PixelMatrix
  readonly updatedAt: number
  readonly sourcePresetId?: string
}

export interface BotPixelAvatarSource {
  readonly kind: 'preset' | 'custom'
  readonly sourceId: string
  readonly gridSize: PixelGridSize
  readonly avatarVersion: string
  readonly updatedAt: number
}

export type PixelLibraryWriteError = 'quota_exceeded' | 'storage_unavailable' | 'validation_failed'
export type PixelLibraryWriteResult<T = void> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: PixelLibraryWriteError; readonly message: string }

export interface ImageCropParams {
  readonly zoom: number
  readonly offsetX: number
  readonly offsetY: number
}

export type PixelLibraryImportOptions = {
  readonly maxBytes?: number
  readonly maxItems?: number
  readonly existingIds?: ReadonlySet<string>
}

export type PixelLibraryImportResult = {
  readonly imported: readonly CustomPixelAvatarItem[]
  readonly skipped: number
}

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

export function isPixelGridSize(size: unknown): size is PixelGridSize {
  return size === 12 || size === 16
}

export function isPixelAvatarId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 128 &&
    !UNSAFE_KEYS.has(value) &&
    !value.includes('\0') &&
    !/\s/.test(value)
  )
}

export function isPixelAvatarTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 8.64e15
}

export function isPixelAvatarRecord(
  value: unknown,
  keys: readonly string[]
): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') {
    return false
  }
  const prototype: unknown = Object.getPrototypeOf(value)
  return (
    (prototype === Object.prototype || prototype === null) &&
    Reflect.ownKeys(value).every((key) => typeof key === 'string' && keys.includes(key))
  )
}
