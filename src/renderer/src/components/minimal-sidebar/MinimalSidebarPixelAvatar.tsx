import React, { useMemo } from 'react'
import { cn } from '@/lib/class-names'
import { ANIME_PIXEL_SPRITES } from './minimal-sidebar-pixel-sprites'

type PixelRect = {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly fill: string
}

function hashBotId(seed: string): number {
  let hash = 2166136261
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

export function resolvePixelAvatarSpec(botId: string): {
  readonly spriteId: string
  readonly spriteIndex: number
  readonly bg: string
  readonly rects: readonly PixelRect[]
} {
  const spriteIndex = hashBotId(botId || 'bot') % ANIME_PIXEL_SPRITES.length
  const sprite = ANIME_PIXEL_SPRITES[spriteIndex]!
  const bg = sprite.palette['.'] ?? '#eef3fb'
  const rows = sprite.grid.split('|')
  const rects: PixelRect[] = []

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

export const MinimalSidebarPixelAvatar = React.memo(function MinimalSidebarPixelAvatar({
  botId,
  size = 24,
  muted = false
}: {
  botId: string
  size?: 16 | 20 | 24
  muted?: boolean
}): React.JSX.Element {
  const spec = useMemo(() => resolvePixelAvatarSpec(botId), [botId])
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 12 12"
      width={size}
      height={size}
      shapeRendering="crispEdges"
      className={cn('orca-ms-pixel-avatar', muted && 'is-muted')}
      data-pixel-avatar={botId}
      data-pixel-sprite={spec.spriteId}
    >
      <rect x={0} y={0} width={12} height={12} fill={spec.bg} />
      {spec.rects.map((rect) => (
        <rect
          key={`${rect.y}-${rect.x}`}
          x={rect.x}
          y={rect.y}
          width={rect.width}
          height={1}
          fill={rect.fill}
        />
      ))}
    </svg>
  )
})
