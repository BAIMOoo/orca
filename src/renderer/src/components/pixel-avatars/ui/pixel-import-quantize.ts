import type {
  ImageCropParams,
  ImageQuantizeMode,
  PixelGridSize,
  PixelMatrix
} from './pixel-avatar-studio-contract'
import { createBlankMatrix } from './pixel-matrix-operations'

export type AnimeColorSwatch = {
  readonly hex: string
  readonly code: string
}

export const SOFT_PASTEL_BACKGROUNDS: readonly string[] = [
  '#eef3fb',
  '#f9edf3',
  '#e4f4f2',
  '#faf0e6',
  '#f0ecf8',
  '#eef8ec'
]

export const ANIME_EDITOR_PALETTE: readonly AnimeColorSwatch[] = [
  { hex: '#2b3040', code: 'ink-navy' },
  { hex: '#4a4f8c', code: 'indigo-night' },
  { hex: '#63413d', code: 'cocoa-brown' },
  { hex: '#a84052', code: 'crimson-eye' },
  { hex: '#df5c76', code: 'rose-ribbon' },
  { hex: '#d44c59', code: 'scarlet-red' },
  { hex: '#e3813b', code: 'sunset-orange' },
  { hex: '#edb93e', code: 'sunny-gold' },
  { hex: '#f7d86b', code: 'lemon-glow' },
  { hex: '#55b06a', code: 'emerald-haori' },
  { hex: '#3ec2b2', code: 'miku-teal' },
  { hex: '#63bce3', code: 'sky-cyan' },
  { hex: '#3d66a8', code: 'cobalt-blue' },
  { hex: '#8d75c2', code: 'lavender-mage' },
  { hex: '#eb8fae', code: 'sakura-pink' },
  { hex: '#f0829c', code: 'blush-coral' },
  { hex: '#fde2cc', code: 'warm-skin' },
  { hex: '#f5c7a3', code: 'shaded-skin' },
  { hex: '#ffffff', code: 'crisp-white' },
  { hex: '#ced5e3', code: 'silver-hair' },
  { hex: '#eef3fb', code: 'pastel-sky' },
  { hex: '#f9edf3', code: 'pastel-pink' },
  { hex: '#e4f4f2', code: 'pastel-mint' },
  { hex: '#faf0e6', code: 'pastel-cream' }
]

export const MAX_IMPORT_IMAGE_BYTES = 10 * 1024 * 1024

const ALLOWED_BITMAP_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/bmp'
])

export type ImageFileRejectionReason = 'too_large' | 'svg_rejected' | 'invalid_type'

export function validateImportImageFile(file: File): ImageFileRejectionReason | null {
  const lowerName = file.name.toLowerCase()
  const lowerType = file.type.toLowerCase()
  if (lowerType === 'image/svg+xml' || lowerName.endsWith('.svg') || lowerName.endsWith('.svgz')) {
    return 'svg_rejected'
  }
  if (file.size > MAX_IMPORT_IMAGE_BYTES) {
    return 'too_large'
  }
  if (lowerType.length > 0 && !ALLOWED_BITMAP_MIMES.has(lowerType)) {
    return 'invalid_type'
  }
  if (lowerType.length === 0 && !/\.(?:png|jpe?g|webp|gif|bmp)$/i.test(lowerName)) {
    return 'invalid_type'
  }
  return null
}

type RgbTuple = readonly [number, number, number]

type WeightedRgb = {
  readonly r: number
  readonly g: number
  readonly b: number
  count: number
}

function rgbToHex(r: number, g: number, b: number): string {
  const clampByte = (value: number): string =>
    Math.max(0, Math.min(255, Math.round(value)))
      .toString(16)
      .padStart(2, '0')
  return `#${clampByte(r)}${clampByte(g)}${clampByte(b)}`
}

function channelRange(bucket: readonly WeightedRgb[]): {
  readonly span: number
  readonly channel: 0 | 1 | 2
} {
  let minR = 255
  let maxR = 0
  let minG = 255
  let maxG = 0
  let minB = 255
  let maxB = 0
  for (const entry of bucket) {
    minR = Math.min(minR, entry.r)
    maxR = Math.max(maxR, entry.r)
    minG = Math.min(minG, entry.g)
    maxG = Math.max(maxG, entry.g)
    minB = Math.min(minB, entry.b)
    maxB = Math.max(maxB, entry.b)
  }
  const rSpan = maxR - minR
  const gSpan = maxG - minG
  const bSpan = maxB - minB
  if (rSpan >= gSpan && rSpan >= bSpan) {
    return { span: rSpan, channel: 0 }
  }
  if (gSpan >= bSpan) {
    return { span: gSpan, channel: 1 }
  }
  return { span: bSpan, channel: 2 }
}

function buildMedianCutPalette(
  sampled: readonly (readonly (RgbTuple | null)[])[],
  maxColors: number
): readonly { readonly r: number; readonly g: number; readonly b: number; readonly hex: string }[] {
  const histogram = new Map<number, WeightedRgb>()
  for (const row of sampled) {
    for (const pixel of row) {
      if (!pixel) {
        continue
      }
      const [r, g, b] = pixel
      const key = (r << 16) | (g << 8) | b
      const existing = histogram.get(key)
      if (existing) {
        existing.count += 1
      } else {
        histogram.set(key, { r, g, b, count: 1 })
      }
    }
  }
  const unique = [...histogram.values()]
  if (unique.length <= maxColors) {
    return unique.map(({ r, g, b }) => ({ r, g, b, hex: rgbToHex(r, g, b) }))
  }

  const buckets: WeightedRgb[][] = [unique]
  while (buckets.length < maxColors) {
    let bestIndex = -1
    let bestSpan = -1
    let bestChannel: 0 | 1 | 2 = 0
    for (let i = 0; i < buckets.length; i += 1) {
      const bucket = buckets[i]!
      if (bucket.length <= 1) {
        continue
      }
      const { span, channel } = channelRange(bucket)
      if (span > bestSpan) {
        bestSpan = span
        bestChannel = channel
        bestIndex = i
      }
    }
    if (bestIndex === -1) {
      break
    }
    const target = buckets[bestIndex]!
    target.sort((a, b) => {
      const primary = bestChannel === 0 ? a.r - b.r : bestChannel === 1 ? a.g - b.g : a.b - b.b
      if (primary !== 0) {
        return primary
      }
      return a.r - b.r || a.g - b.g || a.b - b.b
    })
    const totalWeight = target.reduce((sum, item) => sum + item.count, 0)
    let accum = 0
    let splitIndex = 1
    for (let i = 0; i < target.length - 1; i += 1) {
      accum += target[i]!.count
      splitIndex = i + 1
      if (accum >= totalWeight / 2) {
        break
      }
    }
    buckets.splice(bestIndex, 1, target.slice(0, splitIndex), target.slice(splitIndex))
  }

  const palette: {
    readonly r: number
    readonly g: number
    readonly b: number
    readonly hex: string
  }[] = []
  const seenHex = new Set<string>()
  for (const bucket of buckets) {
    let sumR = 0
    let sumG = 0
    let sumB = 0
    let total = 0
    for (const item of bucket) {
      sumR += item.r * item.count
      sumG += item.g * item.count
      sumB += item.b * item.count
      total += item.count
    }
    const r = Math.round(sumR / total)
    const g = Math.round(sumG / total)
    const b = Math.round(sumB / total)
    const hex = rgbToHex(r, g, b)
    if (!seenHex.has(hex)) {
      seenHex.add(hex)
      palette.push({ r, g, b, hex })
    }
  }
  return palette
}

function nearestPaletteHex(
  pixel: RgbTuple,
  palette: readonly {
    readonly r: number
    readonly g: number
    readonly b: number
    readonly hex: string
  }[]
): string {
  const [r, g, b] = pixel
  let bestHex = palette[0]!.hex
  let bestDist = Number.POSITIVE_INFINITY
  for (const entry of palette) {
    const dr = r - entry.r
    const dg = g - entry.g
    const db = b - entry.b
    const dist = dr * dr + dg * dg + db * db
    if (dist < bestDist) {
      bestDist = dist
      bestHex = entry.hex
    }
  }
  return bestHex
}

export function fallbackConvertImageToPixels(input: {
  readonly rgba: Uint8ClampedArray
  readonly width: number
  readonly height: number
  readonly gridSize: PixelGridSize
  readonly crop: ImageCropParams
  readonly quantizeMode: ImageQuantizeMode
}): PixelMatrix {
  const { rgba, width, height, gridSize, crop, quantizeMode } = input
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) {
    return createBlankMatrix(gridSize, null)
  }
  const zoom = Math.max(1, Math.min(4, crop.zoom))
  const minSide = Math.min(width, height)
  const cropSide = minSide / zoom
  const maxShiftX = Math.max(0, (width - cropSide) / 2)
  const maxShiftY = Math.max(0, (height - cropSide) / 2)
  const centerX = width / 2 + Math.max(-1, Math.min(1, crop.offsetX)) * maxShiftX
  const centerY = height / 2 + Math.max(-1, Math.min(1, crop.offsetY)) * maxShiftY
  const originX = centerX - cropSide / 2
  const originY = centerY - cropSide / 2
  const cellSpan = cropSide / gridSize

  const sampled: (RgbTuple | null)[][] = Array.from({ length: gridSize }, (_, y) =>
    Array.from({ length: gridSize }, (_, x) => {
      const sx = Math.max(0, Math.min(width - 1, Math.floor(originX + (x + 0.5) * cellSpan)))
      const sy = Math.max(0, Math.min(height - 1, Math.floor(originY + (y + 0.5) * cellSpan)))
      const idx = (sy * width + sx) * 4
      const alpha = rgba[idx + 3] ?? 0
      if (alpha < 64) {
        return null
      }
      return [rgba[idx] ?? 0, rgba[idx + 1] ?? 0, rgba[idx + 2] ?? 0] as const
    })
  )

  if (quantizeMode === 'original') {
    return sampled.map((row) =>
      row.map((pixel) => (pixel ? rgbToHex(pixel[0], pixel[1], pixel[2]) : null))
    )
  }
  const maxColors = quantizeMode === '8' ? 8 : 16
  const palette = buildMedianCutPalette(sampled, maxColors)
  if (palette.length === 0) {
    return createBlankMatrix(gridSize, null)
  }
  return sampled.map((row) =>
    row.map((pixel) => (pixel ? nearestPaletteHex(pixel, palette) : null))
  )
}
