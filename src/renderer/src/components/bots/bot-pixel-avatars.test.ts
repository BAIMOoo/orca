import { describe, expect, it } from 'vitest'
import { parseBotAvatar } from '../../../../shared/bot-avatar'
import { ANIME_PIXEL_SPRITES as SIDEBAR_SPRITES } from '../minimal-sidebar/minimal-sidebar-pixel-sprites'
import { ANIME_GALLERY_SPRITES, CLASSIC_PIXEL_SPRITES } from '../pixel-avatars/anime-pixel-gallery'
import {
  ANIME_PIXEL_SPRITES,
  getBotPixelAvatarDataUri,
  isBotPixelAvatarDataUri,
  resolvePixelAvatarSpec,
  resolvePixelSpriteIndex,
  shouldUseBotPixelAvatar
} from './bot-pixel-avatars'

// Frozen FNV-1a hash from the original MinimalSidebarPixelAvatar.tsx.
function legacyHashBotId(seed: string): number {
  let hash = 2166136261
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

describe('bot-pixel-avatars', () => {
  it('uses the same 20 default sprites on both surfaces and keeps the 10 classic entries', () => {
    expect(SIDEBAR_SPRITES).toBe(ANIME_GALLERY_SPRITES)
    expect(ANIME_PIXEL_SPRITES).toBe(ANIME_GALLERY_SPRITES)
    expect(ANIME_PIXEL_SPRITES).toHaveLength(20)
    expect(CLASSIC_PIXEL_SPRITES.map((sprite) => sprite.id)).toEqual([
      'cyber-twintails',
      'golden-knight',
      'red-scarf-hero',
      'silver-sensei',
      'pink-neko',
      'aqua-bob',
      'goggles-hero',
      'star-witch',
      'violet-tactician',
      'kitsune-miko'
    ])
  })

  it('maps bot ids identically to the legacy FNV-1a sprite selector', () => {
    const samples = [
      '',
      'bot',
      'bot-1',
      'orca-dev-cto',
      'a8f14c0e-2b5c-4f2d-9f4e-77d6b1a40c9e',
      'release-captain',
      '中文-bot-id',
      'peer:remote-bot'
    ]
    for (const id of samples) {
      const expectedIndex = legacyHashBotId(id || 'bot') % 20
      expect(resolvePixelSpriteIndex(id)).toBe(expectedIndex)
      expect(resolvePixelAvatarSpec(id).spriteId).toBe(ANIME_PIXEL_SPRITES[expectedIndex]!.id)
    }
    expect(
      new Set(Array.from({ length: 200 }, (_, index) => resolvePixelSpriteIndex(`bot-${index}`)))
        .size
    ).toBe(20)
  })

  it('caches crisp-edges SVG data URIs per sprite and identifies only pixel URIs', () => {
    const uriA = getBotPixelAvatarDataUri('orca-dev-cto')
    const uriB = getBotPixelAvatarDataUri('orca-dev-cto')
    expect(uriA).toBe(uriB)
    expect(uriA.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true)

    const decoded = decodeURIComponent(uriA.slice('data:image/svg+xml;charset=utf-8,'.length))
    expect(decoded).toContain('viewBox="0 0 12 12"')
    expect(decoded).toContain('shape-rendering="crispEdges"')
    const spec = resolvePixelAvatarSpec('orca-dev-cto')
    expect(decoded).toContain(`<rect width="12" height="12" fill="${spec.bg}"/>`)
    expect(decoded).toContain(
      `<rect x="${spec.rects[0]!.x}" y="${spec.rects[0]!.y}" width="${spec.rects[0]!.width}" height="1" fill="${spec.rects[0]!.fill}"/>`
    )

    expect(isBotPixelAvatarDataUri(uriA)).toBe(true)
    expect(isBotPixelAvatarDataUri(null)).toBe(false)
    expect(isBotPixelAvatarDataUri(undefined)).toBe(false)
    expect(isBotPixelAvatarDataUri('data:image/png;base64,UE5H')).toBe(false)
    expect(
      isBotPixelAvatarDataUri(
        `data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg viewBox="0 0 128 128"/>')}`
      )
    ).toBe(false)
  })

  it('applies pixel presentation only to real bots without custom uploads or explicit emojis', () => {
    expect(shouldUseBotPixelAvatar('', null)).toBe(false)
    expect(shouldUseBotPixelAvatar('bot-1', parseBotAvatar(null))).toBe(true)
    expect(shouldUseBotPixelAvatar('bot-1', parseBotAvatar('mascot:A1'))).toBe(true)
    expect(shouldUseBotPixelAvatar('bot-1', parseBotAvatar('upload:v1'))).toBe(false)
    expect(shouldUseBotPixelAvatar('bot-1', parseBotAvatar('🦊'))).toBe(false)
  })
})
