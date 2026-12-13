import type { ParsedBotAvatar } from '../../../../shared/bot-avatar'

export type AnimePixelSprite = {
  readonly id: string
  readonly palette: Readonly<Record<string, string>>
  /** 12 rows of 12 characters joined by '|'. */
  readonly grid: string
}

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

// 10 original 12x12 flat-block chibi anime pixel portraits (2px/cell at 24px, zero IP/copyright conflict).
// Order and ids are immutable so existing bots keep their assigned face across versions.
export const ANIME_PIXEL_SPRITES: readonly AnimePixelSprite[] = [
  {
    id: 'cyber-twintails',
    palette: {
      '.': '#e4f4f2',
      H: '#3ec2b2',
      S: '#fde2cc',
      E: '#1d5d59',
      A: '#df5c76',
      C: '#384052'
    },
    grid: '...HHHHHH...|..HAHHHHAH..|.H.HHHHHH.H.|.H.HSSSSH.H.|.H.SSSSSS.H.|.H.SESSES.H.|.H.SESSES.H.|.H..SSSS..H.|.H.ACCCCA.H.|...CCCCCC...|............|............'
  },
  {
    id: 'golden-knight',
    palette: {
      '.': '#eef3fb',
      H: '#edb93e',
      S: '#fde2cc',
      E: '#2a7558',
      A: '#3d66a8',
      C: '#3d66a8'
    },
    grid: '.....H......|...HHHHHH...|..HHHHHHHH..|..HHSSSSHH..|..HSSSSSSH..|..HSESSESH..|..HSESSESH..|...SSSSSS...|..CCCCCCCC..|..CCCCCCCC..|............|............'
  },
  {
    id: 'red-scarf-hero',
    palette: {
      '.': '#f6ecee',
      H: '#303647',
      S: '#fde2cc',
      E: '#b86a24',
      A: '#d44c59',
      C: '#2b3040'
    },
    grid: '...H..H.....|..HHHHHHHH..|..HHHHHHHH..|..HHSSSSHH..|..HSSSSSSH..|..HSESSESH..|..HSESSESH..|...SSSSSS...|..AAAAAAAA..|..CCAAAACC..|............|............'
  },
  {
    id: 'silver-sensei',
    palette: {
      '.': '#edf0f6',
      H: '#ced5e3',
      S: '#fce4d2',
      E: '#a84052',
      A: '#3b4254',
      C: '#2f3545'
    },
    grid: '...HHHHHH...|..HHHHHHHH..|..HHHHHHHH..|..HHSSSSHH..|..HSSSSSSH..|..HSESSESH..|..HSESSESH..|...SSSSSS...|..CCCCCCCC..|..CCCCCCCC..|............|............'
  },
  {
    id: 'pink-neko',
    palette: {
      '.': '#f9edf3',
      H: '#eb8fae',
      S: '#fde4d2',
      E: '#3a7eb5',
      A: '#f07196',
      C: '#4e455c'
    },
    grid: '..H......H..|..HH....HH..|..HHHHHHHH..|..HHSSSSHH..|..HSSSSSSH..|..HSESSESH..|..HSESSESH..|...SSSSSS...|..CCCAACCC..|..CCCCCCCC..|............|............'
  },
  {
    id: 'aqua-bob',
    palette: {
      '.': '#e6f3fa',
      H: '#63bce3',
      S: '#fde4d2',
      E: '#28629e',
      A: '#f0829c',
      C: '#354052'
    },
    grid: '...HHHHHH...|..HHAHHHHH..|..HHHHHHHH..|..HSSSSSSH..|..HSESSESH..|..HSESSESH..|..HSSSSSSH..|...SSSSSS...|..CCCCCCCC..|..CCCCCCCC..|............|............'
  },
  {
    id: 'goggles-hero',
    palette: {
      '.': '#faf0e6',
      H: '#e3813b',
      S: '#fde2cc',
      E: '#357d4f',
      A: '#5b9bd5',
      C: '#3d5a80'
    },
    grid: '...HHHHHH...|..HAAHHAAH..|..HHHHHHHH..|..HSSSSSSH..|..HSESSESH..|..HSESSESH..|...SSSSSS...|...SSSSSS...|..CCCCCCCC..|..CCCCCCCC..|............|............'
  },
  {
    id: 'star-witch',
    palette: {
      '.': '#eceef8',
      H: '#4a4f8c',
      S: '#fde4d2',
      E: '#d49d2a',
      A: '#343866',
      C: '#343866'
    },
    grid: '.....AA.....|....AAAA....|..AAAAAAAA..|..HHSSSSHH..|..HSSSSSSH..|..HSESSESH..|..HSESSESH..|...SSSSSS...|..CCCCCCCC..|..CCCCCCCC..|............|............'
  },
  {
    id: 'violet-tactician',
    palette: {
      '.': '#f0ecf8',
      H: '#8d75c2',
      S: '#fde4d2',
      E: '#4a3875',
      A: '#2d3247',
      C: '#33364a'
    },
    grid: '...HHHHHH...|..HHHHHHHH..|..HHHHHHHH..|..HHSSSSHH..|..HSSSSSSH..|..HAASSAAH..|..HAEAAEAH..|...SSSSSS...|..CCCCCCCC..|..CCCCCCCC..|............|............'
  },
  {
    id: 'kitsune-miko',
    palette: {
      '.': '#f9eeee',
      H: '#63413d',
      S: '#fde4d2',
      E: '#b8424d',
      A: '#ffffff',
      C: '#d44c59'
    },
    grid: '..A......A..|..AC....CA..|..HHHHHHHH..|..HHSSSSHH..|..HSSSSSSH..|..HSESSESH..|..HSESSESH..|...SSSSSS...|..AACCCCAA..|..CCCCCCCC..|............|............'
  }
]

function hashBotId(seed: string): number {
  let hash = 2166136261
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function buildPixelAvatarSpec(spriteIndex: number): PixelAvatarSpec {
  const sprite = ANIME_PIXEL_SPRITES[spriteIndex]!
  const bg = sprite.palette['.'] ?? '#eef3fb'
  const rows = sprite.grid.split('|')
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
  return hashBotId(botId || 'bot') % ANIME_PIXEL_SPRITES.length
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
