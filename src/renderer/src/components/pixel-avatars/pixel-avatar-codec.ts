import { MAX_RASTER_IMAGE_PREVIEW_PIXELS } from '../../../../shared/file-preview/raster-image-preview-limits'
import {
  isPixelAvatarId,
  isPixelAvatarRecord,
  isPixelAvatarTimestamp,
  isPixelGridSize,
  type CustomPixelAvatarItem,
  type ImageCropParams,
  type ImageQuantizeMode,
  type PixelGridSize,
  type PixelLibraryImportOptions,
  type PixelLibraryImportResult,
  type PixelMatrix,
  type PixelSpriteEntry
} from './pixel-avatar-types'

const COLOR = /^#[0-9a-f]{6}$/
const PNG_SIZE = 576
const MAX_PNG_BYTES = 65_536
const PNG_SIGNATURE = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)
const MAX_JSON_BYTES = 2 * 1024 * 1024
const MAX_IMPORT_ITEMS = 200
const MAX_NAME_LENGTH = 80

function isPixelColor(color: unknown): color is string {
  return typeof color === 'string' && color.length === 7 && COLOR.test(color)
}

function isDenseSquareRow(value: unknown, size: number): value is unknown[] {
  return Array.isArray(value) && value.length === size && Reflect.ownKeys(value).length === size + 1
}

export function validatePixelMatrix(pixels: unknown, gridSize: unknown): pixels is PixelMatrix {
  if (!isPixelGridSize(gridSize) || !isDenseSquareRow(pixels, gridSize)) {
    return false
  }
  for (let y = 0; y < gridSize; y += 1) {
    const row: unknown = pixels[y]
    if (!Object.hasOwn(pixels, y) || !isDenseSquareRow(row, gridSize)) {
      return false
    }
    for (let x = 0; x < gridSize; x += 1) {
      if (!Object.hasOwn(row, x) || (row[x] !== null && !isPixelColor(row[x]))) {
        return false
      }
    }
  }
  return true
}

export function spriteToPixelMatrix(
  sprite: Pick<PixelSpriteEntry, 'grid' | 'palette'>,
  { transparentBg = false }: { transparentBg?: boolean } = {}
): PixelMatrix {
  if (!Object.hasOwn(sprite.palette, '.') || !isPixelColor(sprite.palette['.'])) {
    throw new TypeError('Invalid pixel avatar background.')
  }
  const pixels = sprite.grid.map((row) =>
    Array.from(row, (key) => {
      const color = Object.hasOwn(sprite.palette, key) ? sprite.palette[key] : undefined
      return key === '.' && transparentBg ? null : color
    })
  )
  if (!validatePixelMatrix(pixels, 12)) {
    throw new TypeError('Invalid pixel avatar sprite.')
  }
  return pixels
}

export function resizePixelMatrix(pixels: PixelMatrix, targetSize: PixelGridSize): PixelMatrix {
  const sourceSize = pixels.length
  if (!validatePixelMatrix(pixels, sourceSize) || !isPixelGridSize(targetSize)) {
    throw new TypeError('Invalid pixel avatar grid.')
  }
  const indices = Array.from({ length: targetSize }, (_, i) =>
    Math.floor(((i + 0.5) * sourceSize) / targetSize)
  )
  return indices.map((y) => indices.map((x) => pixels[y]![x]!))
}

function pngChunk(type: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(data.length + 12)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, data.length)
  bytes.set(new TextEncoder().encode(type), 4)
  bytes.set(data, 8)
  let crc = 0xffffffff
  for (let i = 4; i < bytes.length - 4; i += 1) {
    crc ^= bytes[i]!
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
    }
  }
  view.setUint32(bytes.length - 4, ~crc)
  return bytes
}

export async function encodePixelAvatarPng576(
  pixels: PixelMatrix,
  gridSize: PixelGridSize
): Promise<{ base64: string; dataUrl: string; byteLength: number; width: 576; height: 576 }> {
  if (!validatePixelMatrix(pixels, gridSize)) {
    throw new TypeError('Invalid pixel avatar grid.')
  }
  const scale = PNG_SIZE / gridSize
  const stride = 1 + PNG_SIZE * 4
  const scanlines = new Uint8Array(stride * PNG_SIZE)
  for (const [y, row] of pixels.entries()) {
    const start = y * scale * stride
    scanlines[start] = 1 // Sub leaves zeros across each constant-color run.
    let previous = [0, 0, 0, 0]
    for (const [x, color] of row.entries()) {
      const rgb = color === null ? 0 : Number.parseInt(color.slice(1), 16)
      const rgba = [rgb >>> 16, (rgb >>> 8) & 255, rgb & 255, color === null ? 0 : 255]
      scanlines.set(
        rgba.map((value, i) => value - previous[i]!),
        start + 1 + x * scale * 4
      )
      previous = rgba
    }
    for (let repeat = 1; repeat < scale; repeat += 1) {
      scanlines[start + repeat * stride] = 2 // Up leaves zeros on the repeated rows.
    }
  }

  const compressed = new Blob([scanlines]).stream().pipeThrough(new CompressionStream('deflate'))
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, PNG_SIZE)
  view.setUint32(4, PNG_SIZE)
  header.set([8, 6], 8)
  const chunks = [
    PNG_SIGNATURE,
    pngChunk('IHDR', header),
    pngChunk('IDAT', new Uint8Array(await new Response(compressed).arrayBuffer())),
    pngChunk('IEND', new Uint8Array())
  ]
  const byteLength = chunks.reduce((total, chunk) => total + chunk.length, 0)
  if (byteLength > MAX_PNG_BYTES) {
    throw new Error('Pixel avatar PNG exceeds its byte limit.')
  }
  const base64 = btoa(chunks.map((chunk) => String.fromCharCode(...chunk)).join(''))
  return { base64, dataUrl: `data:image/png;base64,${base64}`, byteLength, width: 576, height: 576 }
}

function quantizePixels(pixels: PixelMatrix, limit: number): PixelMatrix {
  const colors = [...new Set(pixels.flat().filter((color): color is string => color !== null))]
  if (colors.length <= limit) {
    return pixels
  }
  const channels = colors.map((color) =>
    [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16))
  )
  const distance = (a: number[], b: number[]): number =>
    (a[0]! - b[0]!) ** 2 + (a[1]! - b[1]!) ** 2 + (a[2]! - b[2]!) ** 2
  let center = 0
  const nearest = channels.map(() => ({ distance: Infinity, color: colors[0]! }))
  for (let i = 0; i < limit; i += 1) {
    let farthest = 0
    for (const [j, rgb] of channels.entries()) {
      const error = distance(rgb, channels[center]!)
      if (error < nearest[j]!.distance) {
        nearest[j] = { distance: error, color: colors[center]! }
      }
      if (nearest[j]!.distance > nearest[farthest]!.distance) {
        farthest = j
      }
    }
    center = farthest
  }
  const replacements = new Map(colors.map((color, i) => [color, nearest[i]!.color]))
  return pixels.map((row) => row.map((color) => (color === null ? null : replacements.get(color)!)))
}

export function cropAndConvertImageToPixels(
  sourceRgba: Uint8Array | Uint8ClampedArray,
  sourceWidth: number,
  sourceHeight: number,
  gridSize: PixelGridSize,
  { zoom, offsetX, offsetY }: ImageCropParams,
  quantizeMode: ImageQuantizeMode
): PixelMatrix {
  const area = sourceWidth * sourceHeight
  if (
    ![sourceWidth, sourceHeight].every(
      (dimension) => Number.isSafeInteger(dimension) && dimension > 0
    ) ||
    !(sourceRgba instanceof Uint8Array || sourceRgba instanceof Uint8ClampedArray) ||
    area > MAX_RASTER_IMAGE_PREVIEW_PIXELS ||
    area * 4 !== sourceRgba.length ||
    !isPixelGridSize(gridSize)
  ) {
    throw new RangeError('Invalid pixel avatar image dimensions.')
  }
  if (
    !(zoom >= 1 && zoom <= 4) ||
    ![offsetX, offsetY].every((offset) => Math.abs(offset) <= 1) ||
    !['original', '16', '8'].includes(quantizeMode)
  ) {
    throw new RangeError('Invalid pixel avatar crop.')
  }
  const side = Math.min(sourceWidth, sourceHeight) / zoom
  const left = ((sourceWidth - side) * (1 + offsetX)) / 2
  const top = ((sourceHeight - side) * (1 + offsetY)) / 2
  const cell = side / gridSize
  const samples = Math.min(8, Math.ceil(cell))
  const pixels = Array.from({ length: gridSize }, (_, y) =>
    Array.from({ length: gridSize }, (_, x) => {
      let alpha = 0
      const rgb = [0, 0, 0]
      for (let row = 0; row < samples; row += 1) {
        const sy = Math.floor(top + (y + (row + 0.5) / samples) * cell)
        for (let column = 0; column < samples; column += 1) {
          const sx = Math.floor(left + (x + (column + 0.5) / samples) * cell)
          const index = (sy * sourceWidth + sx) * 4
          const weight = sourceRgba[index + 3]!
          alpha += weight
          for (let channel = 0; channel < 3; channel += 1) {
            rgb[channel] = rgb[channel]! + sourceRgba[index + channel]! * weight
          }
        }
      }
      if (alpha < 128 * samples ** 2) {
        return null
      }
      const packed = rgb.reduce((color, channel) => (color << 8) | Math.round(channel / alpha), 0)
      return `#${packed.toString(16).padStart(6, '0')}`
    })
  )
  return quantizeMode === 'original' ? pixels : quantizePixels(pixels, Number(quantizeMode))
}

export function readCustomPixelAvatarItem(value: unknown): CustomPixelAvatarItem | null {
  if (
    !isPixelAvatarRecord(value, ['id', 'name', 'gridSize', 'pixels', 'updatedAt', 'sourcePresetId'])
  ) {
    return null
  }
  const { id, name, gridSize, pixels, updatedAt, sourcePresetId } = value
  if (
    !isPixelAvatarId(id) ||
    typeof name !== 'string' ||
    name.length > MAX_NAME_LENGTH ||
    !name.trim() ||
    !isPixelGridSize(gridSize) ||
    !validatePixelMatrix(pixels, gridSize) ||
    !isPixelAvatarTimestamp(updatedAt) ||
    (sourcePresetId !== undefined && !isPixelAvatarId(sourcePresetId))
  ) {
    return null
  }
  return Object.freeze({
    id,
    name: name.trim(),
    gridSize,
    updatedAt,
    pixels: Object.freeze(pixels.map((row) => Object.freeze([...row]))),
    ...(sourcePresetId === undefined ? {} : { sourcePresetId })
  })
}

export function serializeCustomLibraryJson(items: readonly CustomPixelAvatarItem[]): string {
  return JSON.stringify({ version: 1, items })
}

export function parseCustomLibraryJson(
  rawText: string,
  options: PixelLibraryImportOptions = {}
): PixelLibraryImportResult {
  const maxBytes = Math.min(MAX_JSON_BYTES, options.maxBytes ?? MAX_JSON_BYTES)
  if (
    typeof rawText !== 'string' ||
    !(rawText.length <= maxBytes) ||
    new TextEncoder().encode(rawText).byteLength > maxBytes
  ) {
    return { imported: [], skipped: 1 }
  }
  let data: unknown
  try {
    data = JSON.parse(rawText)
  } catch {
    return { imported: [], skipped: 1 }
  }
  if (
    !isPixelAvatarRecord(data, ['version', 'items']) ||
    data.version !== 1 ||
    !Array.isArray(data.items)
  ) {
    return { imported: [], skipped: 1 }
  }
  return collectCustomPixelAvatarItems(data.items, options)
}

export function collectCustomPixelAvatarItems(
  items: readonly unknown[],
  options: PixelLibraryImportOptions
): PixelLibraryImportResult {
  const maxItems = Math.min(MAX_IMPORT_ITEMS, options.maxItems ?? MAX_IMPORT_ITEMS)
  const imported: CustomPixelAvatarItem[] = []
  const seen = new Set(options.existingIds)
  for (const value of items.slice(0, MAX_IMPORT_ITEMS)) {
    if (!(imported.length < maxItems)) {
      break
    }
    const item = readCustomPixelAvatarItem(value)
    if (item && !seen.has(item.id)) {
      imported.push(item)
      seen.add(item.id)
    }
  }
  return { imported, skipped: items.length - imported.length }
}
