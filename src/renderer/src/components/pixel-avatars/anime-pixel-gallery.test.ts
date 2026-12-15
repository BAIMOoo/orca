import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  ANIME_GALLERY_SPRITES,
  ANIME_PIXEL_CATEGORIES,
  CLASSIC_PIXEL_SPRITES,
  pixelSpriteToDataUri,
  resolveAnimeDefaultPixelSprite
} from './anime-pixel-gallery'
import { spriteToPixelMatrix, validatePixelMatrix } from './pixel-avatar-codec'

describe('anime pixel gallery', () => {
  it('preserves all 16 approved grids and palettes in order', () => {
    const approved = ANIME_GALLERY_SPRITES.slice(0, 16).map(({ id, palette, grid }) => [
      id,
      palette,
      grid
    ])
    expect(createHash('sha256').update(JSON.stringify(approved)).digest('hex')).toBe(
      'c82f690d2391a83eb5536ec50eee0634bea4145bf641277d732830d18794399c'
    )
  })

  it('contains 20 unique 12×12 sprites with valid palettes and category metadata', () => {
    expect(ANIME_GALLERY_SPRITES).toHaveLength(20)
    expect(new Set(ANIME_GALLERY_SPRITES.map(({ id }) => id)).size).toBe(20)
    expect(ANIME_GALLERY_SPRITES.slice(16).map(({ id, category }) => [id, category])).toEqual([
      ['rei', 'heroine'],
      ['sailor-moon', 'heroine'],
      ['kirby', 'mascot'],
      ['zero-two', 'hero']
    ])
    for (const sprite of ANIME_GALLERY_SPRITES) {
      expect(sprite.gridSize).toBe(12)
      expect(Object.hasOwn(sprite.palette, '.')).toBe(true)
      expect(Object.values(sprite.palette).every((color) => /^#[0-9a-f]{6}$/.test(color))).toBe(
        true
      )
      expect(Object.hasOwn(ANIME_PIXEL_CATEGORIES, sprite.category)).toBe(true)
      expect(validatePixelMatrix(spriteToPixelMatrix(sprite), 12)).toBe(true)
    }
  })

  it('preserves the classic sprite data and excludes it from the default fallback pool', () => {
    const classics = CLASSIC_PIXEL_SPRITES.map(({ id, palette, grid }) => ({
      id,
      palette,
      grid: grid.join('|')
    }))
    expect(createHash('sha256').update(JSON.stringify(classics)).digest('hex')).toBe(
      'd32ca0016ac3e3978c55345cad8e924c4dbafe1d18e9b04659e08d9b11744cf7'
    )
    const seed = 'bot'
    expect(resolveAnimeDefaultPixelSprite(seed).id).toBe('goku')
    expect(resolveAnimeDefaultPixelSprite('').id).toBe('goku')
    const available = new Set(
      Array.from({ length: 200 }, (_, index) => resolveAnimeDefaultPixelSprite(`bot-${index}`).id)
    )
    expect(available).toEqual(new Set(ANIME_GALLERY_SPRITES.map(({ id }) => id)))
  })

  it('renders crisp SVG and rejects colors that could inject markup', () => {
    const sprite = ANIME_GALLERY_SPRITES[0]!
    const uri = pixelSpriteToDataUri(sprite)
    expect(uri.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true)
    const svg = decodeURIComponent(uri.split(',')[1]!)
    expect(svg).toContain('viewBox="0 0 12 12" shape-rendering="crispEdges"')
    expect(svg).toContain('<rect width="12" height="12" fill="#e3f3f8"/>')
    expect(svg).toContain('<rect x="4" y="0" width="4" height="1" fill="#f4bd48"/>')
    expect(() =>
      pixelSpriteToDataUri({
        ...sprite,
        palette: { ...sprite.palette, '.': '"/><script>bad()</script>' }
      })
    ).toThrow(TypeError)
  })
})
