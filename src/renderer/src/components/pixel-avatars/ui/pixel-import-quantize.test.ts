import { expect, it, vi } from 'vitest'
import { RASTER_IMAGE_PREVIEW_TOO_LARGE_ERROR } from '../../../../../shared/file-preview/raster-image-preview-limits'
import { decodeLocalBitmapFile, inspectImportImageHeader } from './pixel-import-decode'
import { fallbackConvertImageToPixels } from './pixel-import-quantize'

function createSyntheticPngHeader(width: number, height: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(24))
  // PNG signature
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10], 0)
  // IHDR chunk length = 13
  bytes.set([0, 0, 0, 13], 8)
  // "IHDR"
  bytes.set([73, 72, 68, 82], 12)
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width, false)
  view.setUint32(20, height, false)
  return bytes
}

function makeRichColorfulRgba(
  width: number,
  height: number,
  withTransparentCorner = false
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4
      if (withTransparentCorner && x === 0 && y === 0) {
        rgba[idx + 3] = 0
        continue
      }
      rgba[idx] = (x * 19 + y * 7) % 256
      rgba[idx + 1] = (y * 23 + x * 11) % 256
      rgba[idx + 2] = ((x + y) * 17 + 40) % 256
      rgba[idx + 3] = 255
    }
  }
  return rgba
}

it('enforces <=16 and <=8 distinct non-transparent colors in fallback quantizer (B7)', () => {
  const rgba12 = makeRichColorfulRgba(12, 12, true)
  const crop = { zoom: 1, offsetX: 0, offsetY: 0 }

  const original = fallbackConvertImageToPixels({
    rgba: rgba12,
    width: 12,
    height: 12,
    gridSize: 12,
    crop,
    quantizeMode: 'original'
  })
  const colors16 = fallbackConvertImageToPixels({
    rgba: rgba12,
    width: 12,
    height: 12,
    gridSize: 12,
    crop,
    quantizeMode: '16'
  })
  const colors8 = fallbackConvertImageToPixels({
    rgba: rgba12,
    width: 12,
    height: 12,
    gridSize: 12,
    crop,
    quantizeMode: '8'
  })

  const distinct = (matrix: readonly (readonly (string | null)[])[]): number =>
    new Set(matrix.flat().filter((cell): cell is string => cell !== null)).size

  expect(distinct(original)).toBeGreaterThan(64)
  expect(distinct(colors16)).toBeLessThanOrEqual(16)
  expect(distinct(colors16)).toBeGreaterThanOrEqual(8)
  expect(distinct(colors8)).toBeLessThanOrEqual(8)
  expect(distinct(colors8)).toBeGreaterThanOrEqual(4)

  // Transparent pixel stays transparent across all modes
  expect(original[0]?.[0]).toBeNull()
  expect(colors16[0]?.[0]).toBeNull()
  expect(colors8[0]?.[0]).toBeNull()

  // Also verify 16x16 with 256 distinct opaque RGB colors
  const rgba16 = makeRichColorfulRgba(16, 16, false)
  const q16 = fallbackConvertImageToPixels({
    rgba: rgba16,
    width: 16,
    height: 16,
    gridSize: 16,
    crop,
    quantizeMode: '16'
  })
  const q8 = fallbackConvertImageToPixels({
    rgba: rgba16,
    width: 16,
    height: 16,
    gridSize: 16,
    crop,
    quantizeMode: '8'
  })
  expect(distinct(q16)).toBeLessThanOrEqual(16)
  expect(distinct(q8)).toBeLessThanOrEqual(8)
})

it('rejects oversized raster dimensions from header before invoking browser Image decoder (B6)', async () => {
  const hugePng = new File([createSyntheticPngHeader(12_000, 12_000)], 'huge-144mp.png', {
    type: 'image/png'
  })
  const inspection = await inspectImportImageHeader(hugePng)
  expect(inspection).toEqual({ ok: false, reason: 'dimensions_too_large' })

  const createObjectUrlSpy = vi.spyOn(URL, 'createObjectURL')
  try {
    await expect(decodeLocalBitmapFile(hugePng)).rejects.toThrow(
      RASTER_IMAGE_PREVIEW_TOO_LARGE_ERROR
    )
    expect(createObjectUrlSpy).not.toHaveBeenCalled()
  } finally {
    createObjectUrlSpy.mockRestore()
  }

  const validPng = new File([createSyntheticPngHeader(512, 512)], 'safe.png', {
    type: 'image/png'
  })
  expect(await inspectImportImageHeader(validPng)).toEqual({ ok: true, width: 512, height: 512 })
})
