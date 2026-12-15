import type { ParsedBotAvatar } from '../../../../shared/bot-avatar'
import {
  ANIME_GALLERY_SPRITES,
  resolveAnimeDefaultPixelSprite
} from '../pixel-avatars/anime-pixel-gallery'

export const ANIME_PIXEL_SPRITES = ANIME_GALLERY_SPRITES
export type AnimePixelSprite = (typeof ANIME_PIXEL_SPRITES)[number]

export type PixelAvatarRect = {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly fill: string
}

export type PixelAvatarSpec = {
  readonly spriteId: string
  readonly spriteIndex: number
  readonly bg: string
  readonly rects: readonly PixelAvatarRect[]
}

function buildPixelAvatarSpec(spriteIndex: number): PixelAvatarSpec {
  const sprite = ANIME_PIXEL_SPRITES[spriteIndex]!
  const bg = sprite.palette['.'] ?? '#eef3fb'
  const rows = sprite.grid
  const rects: PixelAvatarRect[] = []

  for (let y = 0; y < rows.length; y += 1) {
    const row = rows[y]!
    let x = 0
    while (x < row.length) {
      const cell = row[x]!
      const fill = cell === '.' ? undefined : sprite.palette[cell]
      let end = x + 1
      while (end < row.length && row[end] === cell) {
        end += 1
      }
      if (fill) {
        rects.push({ x, y, width: end - x, fill })
      }
      x = end
    }
  }
  return { spriteId: sprite.id, spriteIndex, bg, rects }
}

function buildPixelAvatarDataUri(spec: PixelAvatarSpec): string {
  const rects = spec.rects
    .map(
      (rect) =>
        `<rect x="${rect.x}" y="${rect.y}" width="${rect.width}" height="1" fill="${rect.fill}"/>`
    )
    .join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12" shape-rendering="crispEdges"><rect width="12" height="12" fill="${spec.bg}"/>${rects}</svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

const CACHED_SPECS: readonly PixelAvatarSpec[] = ANIME_PIXEL_SPRITES.map((_, index) =>
  buildPixelAvatarSpec(index)
)

const CACHED_DATA_URIS: readonly string[] = CACHED_SPECS.map((spec) =>
  buildPixelAvatarDataUri(spec)
)

const DATA_URI_SET: ReadonlySet<string> = new Set(CACHED_DATA_URIS)

export function resolvePixelSpriteIndex(botId: string): number {
  return ANIME_PIXEL_SPRITES.indexOf(resolveAnimeDefaultPixelSprite(botId))
}

export function resolvePixelAvatarSpec(botId: string): PixelAvatarSpec {
  return CACHED_SPECS[resolvePixelSpriteIndex(botId)]!
}

export function getBotPixelAvatarDataUri(botId: string): string {
  return CACHED_DATA_URIS[resolvePixelSpriteIndex(botId)]!
}

export function isBotPixelAvatarDataUri(src: string | null | undefined): boolean {
  return typeof src === 'string' && DATA_URI_SET.has(src)
}

/** Pixel presentation applies only to real bots without a user upload or explicit emoji. */
export function shouldUseBotPixelAvatar(botId: string, parsed: ParsedBotAvatar | null): boolean {
  return botId.length > 0 && parsed?.kind !== 'upload' && parsed?.kind !== 'emoji'
}

export type BotAvatarPresentation =
  | { readonly kind: 'pixel'; readonly src: string }
  | { readonly kind: 'upload'; readonly src: string | null }
  | { readonly kind: 'emoji'; readonly emoji: string }
  | { readonly kind: 'mascot' }
  | { readonly kind: 'fallback' }

/** Single avatar priority table shared by standard surfaces, batch group lists, and minimal sidebar. */
export function resolveBotAvatarPresentation(
  botId: string,
  parsed: ParsedBotAvatar | null,
  pixelEnabled: boolean,
  uploadSrc: string | null
): BotAvatarPresentation {
  if (pixelEnabled && shouldUseBotPixelAvatar(botId, parsed)) {
    return { kind: 'pixel', src: getBotPixelAvatarDataUri(botId) }
  }
  if (parsed?.kind === 'upload') {
    return { kind: 'upload', src: uploadSrc }
  }
  if (parsed?.kind === 'emoji') {
    return { kind: 'emoji', emoji: parsed.emoji }
  }
  if (parsed?.kind === 'mascot') {
    return { kind: 'mascot' }
  }
  return { kind: 'fallback' }
}
