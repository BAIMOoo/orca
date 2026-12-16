import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { decodeBase64Bytes } from '@/lib/base64-bytes'
import {
  encodePixelAvatarPng576,
  parseCustomLibraryJson,
  serializeCustomLibraryJson
} from './pixel-avatar-codec'
import type {
  CustomPixelAvatarItem,
  PixelGridSize,
  PixelLibraryImportResult,
  PixelLibraryWriteResult,
  PixelMatrix
} from './pixel-avatar-types'

export const MAX_IMPORT_JSON_BYTES = 2 * 1024 * 1024
const INVALID_BACKUP = 'validation_failed'

async function saveFile(
  suggestedName: string,
  content: string,
  encoding: 'utf8' | 'base64',
  mimeType: string
): Promise<void> {
  const fs = window.api?.fs
  if (!isWebClientLocation() && fs?.saveDownloadedFile) {
    await fs.saveDownloadedFile({ suggestedName, content, encoding })
    return
  }

  const data = encoding === 'base64' ? decodeBase64Bytes(content) : content
  const url = URL.createObjectURL(new Blob([data], { type: mimeType }))
  const link = document.createElement('a')
  link.href = url
  link.download = suggestedName
  try {
    document.body.append(link)
    link.click()
  } finally {
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }
}

export function exportPixelAvatarLibrary(
  items: readonly CustomPixelAvatarItem[],
  extraDraft?: CustomPixelAvatarItem
): Promise<void> {
  // Put the recovery copy first so it imports even when the backup exceeds library capacity.
  const content = serializeCustomLibraryJson(extraDraft ? [extraDraft, ...items] : items)
  return saveFile('orca-pixel-avatars.json', content, 'utf8', 'application/json')
}

export async function exportPixelAvatarPng({
  name,
  gridSize,
  pixels
}: {
  name: string
  gridSize: PixelGridSize
  pixels: PixelMatrix
}): Promise<void> {
  const { base64 } = await encodePixelAvatarPng576(pixels, gridSize)
  const safeName = name.replace(/[<>:"/\\|?*\p{Cc}]/gu, '_').trim()
  return saveFile(
    `pixel-avatar${safeName ? `-${safeName}` : ''}.png`,
    base64,
    'base64',
    'image/png'
  )
}

export async function readPixelAvatarLibraryFile(
  file: File,
  messages: { tooLarge: string; invalid: string }
): Promise<PixelLibraryWriteResult<PixelLibraryImportResult>> {
  if (file.size > MAX_IMPORT_JSON_BYTES) {
    return { ok: false, error: INVALID_BACKUP, message: messages.tooLarge }
  }
  try {
    const parsed = parseCustomLibraryJson(await file.text(), { maxBytes: MAX_IMPORT_JSON_BYTES })
    if (parsed.imported.length > 0 || parsed.skipped === 0) {
      return { ok: true, value: parsed }
    }
  } catch {
    // An unreadable file uses the same feedback as an invalid backup.
  }
  return { ok: false, error: INVALID_BACKUP, message: messages.invalid }
}
