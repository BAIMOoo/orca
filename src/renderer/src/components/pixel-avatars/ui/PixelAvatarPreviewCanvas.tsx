import { useEffect, useMemo, useRef, useState } from 'react'
import { cn } from '@/lib/class-names'
import type {
  PixelAvatarStudioLabels,
  PixelMatrix,
  PixelSpriteEntry
} from './pixel-avatar-studio-contract'
import { spriteEntryToMatrix } from './pixel-matrix-operations'

const PREVIEW_SIZES = [
  { size: 16, caption: '16px' },
  { size: 20, caption: '20px' },
  { size: 24, caption: '24px' },
  { size: 36, caption: '36px' },
  { size: 48, caption: '48px' }
] as const

export type PixelAvatarPreviewShape = 'rounded' | 'circle'
export type PixelAvatarPreviewBackdrop = 'auto' | 'light' | 'dark'

export type PixelAvatarPreviewCanvasProps = {
  readonly sprite?: PixelSpriteEntry | null
  readonly pixels?: PixelMatrix | null
  readonly size: number
  readonly shape?: PixelAvatarPreviewShape
  readonly checkerboard?: boolean
  readonly backdrop?: PixelAvatarPreviewBackdrop
  readonly canvasLabel?: string
  readonly className?: string
}

export function PixelAvatarPreviewCanvas({
  sprite,
  pixels,
  size,
  shape = 'rounded',
  checkerboard = true,
  backdrop = 'auto',
  canvasLabel,
  className
}: PixelAvatarPreviewCanvasProps): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const matrix = useMemo(
    () => pixels ?? (sprite ? spriteEntryToMatrix(sprite) : null),
    [pixels, sprite]
  )
  const gridSize = matrix?.length ?? 12

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !matrix || gridSize === 0) {
      return
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      return
    }
    ctx.imageSmoothingEnabled = false
    ctx.clearRect(0, 0, size, size)

    const lightCheckerA = backdrop === 'dark' ? '#26262a' : '#f4f4f6'
    const lightCheckerB = backdrop === 'dark' ? '#1c1c20' : '#e4e4e8'

    for (let y = 0; y < gridSize; y += 1) {
      const row = matrix[y]
      if (!row) {
        continue
      }
      const py0 = Math.floor((y * size) / gridSize)
      const py1 = Math.floor(((y + 1) * size) / gridSize)
      const cellH = Math.max(1, py1 - py0)
      for (let x = 0; x < gridSize; x += 1) {
        const px0 = Math.floor((x * size) / gridSize)
        const px1 = Math.floor(((x + 1) * size) / gridSize)
        const cellW = Math.max(1, px1 - px0)
        const color = row[x] ?? null
        if (color) {
          ctx.fillStyle = color
          ctx.fillRect(px0, py0, cellW, cellH)
        } else if (checkerboard) {
          ctx.fillStyle = (x + y) % 2 === 0 ? lightCheckerA : lightCheckerB
          ctx.fillRect(px0, py0, cellW, cellH)
        }
      }
    }
  }, [backdrop, checkerboard, gridSize, matrix, size])

  return (
    <span
      data-slot="pixel-avatar-preview"
      data-preview-size={size}
      data-preview-shape={shape}
      data-grid-size={gridSize}
      className={cn(
        'inline-flex shrink-0 items-center justify-center overflow-hidden border border-border/80 transition-[border-radius,background-color] duration-200 motion-reduce:transition-none',
        shape === 'circle' ? 'rounded-full' : size <= 24 ? 'rounded-md' : 'rounded-lg',
        backdrop === 'light'
          ? 'bg-brand-mark'
          : backdrop === 'dark'
            ? 'bg-brand-mark-foreground'
            : 'bg-muted/40',
        className
      )}
      style={{ width: size, height: size }}
    >
      <canvas
        ref={canvasRef}
        width={size}
        height={size}
        role={canvasLabel ? 'img' : undefined}
        aria-label={canvasLabel}
        aria-hidden={canvasLabel ? undefined : true}
        className="block size-full"
        style={{ imageRendering: 'pixelated', width: size, height: size }}
      />
    </span>
  )
}

export type PixelAvatarMultiSizePreviewProps = {
  readonly sprite?: PixelSpriteEntry | null
  readonly pixels?: PixelMatrix | null
  readonly labels: PixelAvatarStudioLabels
  readonly className?: string
}

export function PixelAvatarMultiSizePreview({
  sprite,
  pixels,
  labels,
  className
}: PixelAvatarMultiSizePreviewProps): React.JSX.Element {
  const [surface, setSurface] = useState<'light' | 'dark'>('light')
  const [shape, setShape] = useState<PixelAvatarPreviewShape>('rounded')

  return (
    <div
      data-slot="pixel-avatar-multisize-preview"
      className={cn('flex flex-col gap-2.5 rounded-xl border border-border bg-card p-3', className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
          {labels.previewHeading}
        </span>
        <div className="flex items-center gap-1.5">
          <div className="inline-flex rounded-md border border-border bg-muted/60 p-0.5">
            <button
              type="button"
              aria-pressed={surface === 'light'}
              onClick={() => setSurface('light')}
              className={cn(
                'cursor-pointer rounded px-2 py-0.5 text-2xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                surface === 'light'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {labels.previewSurfaceLight}
            </button>
            <button
              type="button"
              aria-pressed={surface === 'dark'}
              onClick={() => setSurface('dark')}
              className={cn(
                'cursor-pointer rounded px-2 py-0.5 text-2xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                surface === 'dark'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {labels.previewSurfaceDark}
            </button>
          </div>
          <div className="inline-flex rounded-md border border-border bg-muted/60 p-0.5">
            <button
              type="button"
              aria-pressed={shape === 'rounded'}
              onClick={() => setShape('rounded')}
              className={cn(
                'cursor-pointer rounded px-2 py-0.5 text-2xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                shape === 'rounded'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {labels.previewShapeRounded}
            </button>
            <button
              type="button"
              aria-pressed={shape === 'circle'}
              onClick={() => setShape('circle')}
              className={cn(
                'cursor-pointer rounded px-2 py-0.5 text-2xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                shape === 'circle'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {labels.previewShapeCircle}
            </button>
          </div>
        </div>
      </div>

      <div
        data-preview-surface={surface}
        className={cn(
          'flex flex-wrap items-end justify-between gap-2 rounded-lg border border-border px-3 py-3 transition-colors duration-200 motion-reduce:transition-none',
          surface === 'light'
            ? 'bg-brand-mark text-brand-mark-foreground'
            : 'bg-brand-mark-foreground/92 text-brand-mark'
        )}
      >
        {PREVIEW_SIZES.map((entry) => (
          <div key={entry.size} className="flex flex-col items-center gap-1.5">
            <PixelAvatarPreviewCanvas
              sprite={sprite}
              pixels={pixels}
              size={entry.size}
              shape={shape}
              backdrop={surface}
            />
            <span className="font-mono text-3xs opacity-75">{entry.caption}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
