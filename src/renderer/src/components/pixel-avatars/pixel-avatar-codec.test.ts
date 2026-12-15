import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { isBotAvatarImage } from '../../../../shared/bot-avatar'
import { readPngDimensions } from '../../../../shared/file-preview/raster-image-dimensions'
import {
  cropAndConvertImageToPixels,
  encodePixelAvatarPng576,
  parseCustomLibraryJson,
  resizePixelMatrix,
  serializeCustomLibraryJson,
  spriteToPixelMatrix,
  validatePixelMatrix
} from './pixel-avatar-codec'
import type { CustomPixelAvatarItem, PixelGridSize } from './pixel-avatar-types'

const { PNG }: { PNG: { sync: { read(bytes: Buffer): { data: Buffer } } } } = createRequire(
  import.meta.url
)('pngjs')

function samplePixels(size: PixelGridSize): (string | null)[][] {
  return Array.from({ length: size }, (_, y) =>
    Array.from({ length: size }, (_, x) => {
      const i = y * size + x + 1
      const color = Math.imul(i, 0x9e3779b1) & 0xffffff
      return i % 17 === 0 ? null : `#${color.toString(16).padStart(6, '0')}`
    })
  )
}

function backupItem(id = 'drawing'): CustomPixelAvatarItem {
  return { id, name: 'First drawing', gridSize: 12, pixels: samplePixels(12), updatedAt: 100 }
}

describe('pixel avatar codec', () => {
  it.each([12, 16] as const)('encodes-576-lossless-png from a %i grid', async (size) => {
    const pixels = samplePixels(size)
    const encoded = await encodePixelAvatarPng576(pixels, size)
    const bytes = Buffer.from(encoded.base64, 'base64')
    expect(encoded.dataUrl).toBe(`data:image/png;base64,${encoded.base64}`)
    expect(encoded.byteLength).toBe(bytes.length)
    expect(bytes.length).toBeLessThanOrEqual(65_536)
    expect(isBotAvatarImage(bytes)).toBe(true)
    expect(readPngDimensions(bytes)).toEqual({ width: 576, height: 576 })
    const { data } = PNG.sync.read(bytes)
    const scale = 576 / size
    const rowBytes = Buffer.alloc(576 * 4)
    const expected = Buffer.alloc(576 * 576 * 4)
    for (const [y, row] of pixels.entries()) {
      for (const [x, color] of row.entries()) {
        const rgba = color === null ? 0 : Number.parseInt(`${color.slice(1)}ff`, 16)
        rowBytes.fill(
          Buffer.from([rgba >>> 24, (rgba >>> 16) & 255, (rgba >>> 8) & 255, rgba & 255]),
          x * scale * 4,
          (x + 1) * scale * 4
        )
      }
      expected.fill(rowBytes, y * scale * rowBytes.length, (y + 1) * scale * rowBytes.length)
    }
    expect(data.equals(expected)).toBe(true)
  })

  it('rejects-invalid-grid, sparse arrays, pollution keys and noncanonical colors', async () => {
    const pixels = samplePixels(12)
    const missingCell = [Array<string | null>(1).concat(pixels[0]!.slice(1)), ...pixels.slice(1)]
    const pollutedRow = pixels[0]!.slice()
    Object.defineProperty(pollutedRow, '__proto__', { value: '#123456' })
    const wrongColors = ['#ggg', '#AABBCC', '#aabbcc\n', 'constructor', '#aabbccdd']
    const badMatrices = [
      pixels.slice(1),
      [...pixels, pixels[0]!],
      missingCell,
      [pollutedRow, ...pixels.slice(1)],
      ...wrongColors.map((color) => [[color, ...pixels[0]!.slice(1)], ...pixels.slice(1)])
    ]
    for (const bad of badMatrices) {
      expect(validatePixelMatrix(bad, 12)).toBe(false)
      await expect(encodePixelAvatarPng576(bad, 12)).rejects.toThrow(TypeError)
    }
    expect(validatePixelMatrix(pixels, 13)).toBe(false)
  })

  it('expands or reduces grids by nearest-neighbor and can omit the sprite background', () => {
    const sprite = {
      palette: { '.': '#eeeeee', A: '#229944' },
      grid: ['A...........', ...Array<string>(11).fill('............')]
    }
    const pixels = spriteToPixelMatrix(sprite, { transparentBg: true })
    expect(pixels[0]!.slice(0, 2)).toEqual(['#229944', null])
    expect(spriteToPixelMatrix(sprite)[0]![1]).toBe('#eeeeee')
    const expanded = resizePixelMatrix(pixels, 16)
    expect(expanded).toHaveLength(16)
    expect(resizePixelMatrix(expanded, 12)).toEqual(pixels)
    expect(resizePixelMatrix(pixels, 12)).not.toBe(pixels)
  })

  it('pans and zooms the square crop and preserves transparent cells', () => {
    const width = 24
    const height = 12
    const source = new Uint8ClampedArray(width * height * 4)
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        source.set(
          x < 12 ? [224, 40, 64, 255] : [0, 100, 255, x === 23 ? 0 : 255],
          (y * width + x) * 4
        )
      }
    }
    const center = cropAndConvertImageToPixels(
      source,
      width,
      height,
      12,
      { zoom: 1, offsetX: 0, offsetY: 0 },
      'original'
    )
    expect(center[0]).toEqual([...Array(6).fill('#e02840'), ...Array(6).fill('#0064ff')])
    const right = cropAndConvertImageToPixels(
      source,
      width,
      height,
      12,
      { zoom: 1, offsetX: 1, offsetY: 0 },
      'original'
    )
    expect(right[0]).toEqual([...Array(11).fill('#0064ff'), null])
    const zoomedLeft = cropAndConvertImageToPixels(
      source,
      width,
      height,
      16,
      { zoom: 4, offsetX: -1, offsetY: 1 },
      'original'
    )
    expect(new Set(zoomedLeft.flat())).toEqual(new Set(['#e02840']))
    expect(() =>
      cropAndConvertImageToPixels(
        source,
        width + 1,
        height,
        12,
        { zoom: 1, offsetX: 0, offsetY: 0 },
        'original'
      )
    ).toThrow(RangeError)
    expect(() =>
      cropAndConvertImageToPixels(
        source,
        width,
        height,
        12,
        { zoom: Number.NaN, offsetX: 0, offsetY: 0 },
        '8'
      )
    ).toThrow(RangeError)
  })

  it.each(['16', '8'] as const)(
    'limits opaque colors in %s-color mode without filling transparency',
    (mode) => {
      const source = new Uint8Array(12 * 12 * 4)
      for (let i = 0; i < 12 * 12; i += 1) {
        source.set([i, (i * 31) % 256, (i * 19) % 256, i === 0 ? 0 : 255], i * 4)
      }
      const crop = { zoom: 1, offsetX: 0, offsetY: 0 }
      const original = cropAndConvertImageToPixels(source, 12, 12, 12, crop, 'original')
      const quantized = cropAndConvertImageToPixels(source, 12, 12, 12, crop, mode)
      expect(new Set(original.flat()).size).toBe(144)
      expect(new Set(quantized.flat()).size).toBe(Number(mode) + 1)
      expect(quantized[0]![0]).toBeNull()
      expect(validatePixelMatrix(quantized, 12)).toBe(true)
    }
  )

  it('round-trips a versioned backup and safely skips bad items and duplicates', () => {
    const item = backupItem()
    const text = serializeCustomLibraryJson([item])
    expect(JSON.parse(text)).toEqual({ version: 1, items: [item] })
    expect(parseCustomLibraryJson(text)).toEqual({ imported: [item], skipped: 0 })
    const badColor = samplePixels(12)
    badColor[0]![0] = '#ggg'
    const invalidItems = [
      { ...item, id: 'grid', gridSize: 13 },
      { ...item, id: 'color', pixels: badColor },
      { ...item, id: 'name', name: 'x'.repeat(81) },
      { ...item, id: 'time', updatedAt: -1 }
    ].map((invalid) => JSON.stringify(invalid))
    const rawItem = JSON.stringify(item)
    const pollutionItems = ['__proto__', 'constructor', 'prototype'].map(
      (key, i) =>
        `{"${key}":{"polluted":true},${JSON.stringify({ ...item, id: `unsafe-${i}` }).slice(1)}`
    )
    const raw = `{"version":1,"items":[${[rawItem, ...invalidItems, rawItem, ...pollutionItems].join(',')}]}`
    expect(parseCustomLibraryJson(raw)).toEqual({ imported: [item], skipped: 8 })
    expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false)
  })

  it('enforces byte, schema and entry limits when importing untrusted text', () => {
    const rejected = { imported: [], skipped: 1 }
    expect(parseCustomLibraryJson('{')).toEqual(rejected)
    expect(parseCustomLibraryJson('{"version":2,"items":[]}')).toEqual(rejected)
    expect(parseCustomLibraryJson('{"version":1,"items":[],"__proto__":{}}')).toEqual(rejected)
    const raw = `{"version":1,"items":[${JSON.stringify(backupItem())},${JSON.stringify({ name: '画'.repeat(700_000) })}]}`
    expect(raw.length).toBeLessThan(2 * 1024 * 1024)
    expect(parseCustomLibraryJson(raw, { maxBytes: Infinity })).toEqual(rejected)
    const many = serializeCustomLibraryJson(
      Array.from({ length: 201 }, (_, i) => backupItem(`drawing-${i}`))
    )
    const result = parseCustomLibraryJson(many, { maxItems: 300 })
    expect(result.imported).toHaveLength(200)
    expect(result.skipped).toBe(1)
  })
})
