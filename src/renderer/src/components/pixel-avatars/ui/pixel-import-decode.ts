import { readRasterImageDimensions } from '../../../../../shared/file-preview/raster-image-dimensions'
import {
  INVALID_RASTER_IMAGE_PREVIEW_ERROR,
  isRasterImagePreviewDimensions,
  RASTER_IMAGE_PREVIEW_HEADER_MAX_BYTES,
  RASTER_IMAGE_PREVIEW_TOO_LARGE_ERROR
} from '../../../../../shared/file-preview/raster-image-preview-limits'

export type DecodedImportImage = {
  readonly rgba: Uint8ClampedArray
  readonly width: number
  readonly height: number
  readonly fileName: string
}

export type ImageHeaderInspection =
  | { readonly ok: true; readonly width: number; readonly height: number }
  | { readonly ok: false; readonly reason: 'dimensions_too_large' | 'unreadable_header' }

const MAX_DECODE_SIDE = 1024

async function readFileHeaderBytes(file: File): Promise<Uint8Array> {
  const byteLimit = Math.min(file.size, RASTER_IMAGE_PREVIEW_HEADER_MAX_BYTES)
  const slice = byteLimit > 0 && byteLimit < file.size ? file.slice(0, byteLimit) : file
  const buffer = await slice.arrayBuffer()
  return new Uint8Array(buffer)
}

/** Validates encoded raster dimensions from file header before browser bitmap decoding. */
export async function inspectImportImageHeader(file: File): Promise<ImageHeaderInspection> {
  const bytes = await readFileHeaderBytes(file)
  const dimensions = readRasterImageDimensions(bytes)
  if (!dimensions) {
    return { ok: false, reason: 'unreadable_header' }
  }
  if (!isRasterImagePreviewDimensions(dimensions)) {
    return { ok: false, reason: 'dimensions_too_large' }
  }
  return { ok: true, width: dimensions.width, height: dimensions.height }
}

export async function decodeLocalBitmapFile(file: File): Promise<DecodedImportImage> {
  const header = await inspectImportImageHeader(file)
  if (!header.ok) {
    throw new Error(
      header.reason === 'dimensions_too_large'
        ? RASTER_IMAGE_PREVIEW_TOO_LARGE_ERROR
        : INVALID_RASTER_IMAGE_PREVIEW_ERROR
    )
  }

  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image()
      element.onload = () => resolve(element)
      element.onerror = () => reject(new Error('image_decode_failed'))
      element.src = objectUrl
    })
    const naturalW = img.naturalWidth || img.width
    const naturalH = img.naturalHeight || img.height
    if (!isRasterImagePreviewDimensions({ width: naturalW, height: naturalH })) {
      throw new Error(RASTER_IMAGE_PREVIEW_TOO_LARGE_ERROR)
    }
    const scale = Math.min(1, MAX_DECODE_SIDE / Math.max(naturalW, naturalH))
    const width = Math.max(1, Math.round(naturalW * scale))
    const height = Math.max(1, Math.round(naturalH * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      throw new Error('image_decode_failed')
    }
    ctx.drawImage(img, 0, 0, width, height)
    const imageData = ctx.getImageData(0, 0, width, height)
    return { rgba: imageData.data, width, height, fileName: file.name }
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}
