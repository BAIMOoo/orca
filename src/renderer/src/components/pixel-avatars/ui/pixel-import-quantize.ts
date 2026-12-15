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

function rgbToHex(r: number, g: number, b: number): string {
  const clampByte = (value: number): string =>
    Math.max(0, Math.min(255, Math.round(value)))
      .toString(16)
      .padStart(2, '0')
  return `#${clampByte(r)}${clampByte(g)}${clampByte(b)}`
}

function quantizeChannel(value: number, levels: number): number {
  const step = 255 / (levels - 1)
  return Math.round(Math.round(value / step) * step)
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

  return Array.from({ length: gridSize }, (_, y) =>
    Array.from({ length: gridSize }, (_, x) => {
      const sx = Math.max(0, Math.min(width - 1, Math.floor(originX + (x + 0.5) * cellSpan)))
      const sy = Math.max(0, Math.min(height - 1, Math.floor(originY + (y + 0.5) * cellSpan)))
      const idx = (sy * width + sx) * 4
      const alpha = rgba[idx + 3] ?? 0
      if (alpha < 64) {
        return null
      }
      const r = rgba[idx] ?? 0
      const g = rgba[idx + 1] ?? 0
      const b = rgba[idx + 2] ?? 0
      if (quantizeMode === '16') {
        return rgbToHex(quantizeChannel(r, 4), quantizeChannel(g, 4), quantizeChannel(b, 4))
      }
      if (quantizeMode === '8') {
        return rgbToHex(quantizeChannel(r, 3), quantizeChannel(g, 3), quantizeChannel(b, 2))
      }
      return rgbToHex(r, g, b)
    })
  )
}
