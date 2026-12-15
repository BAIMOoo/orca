import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/class-names'
import type {
  PixelAvatarStudioLabels,
  PixelGridSize,
  PixelMatrix
} from './pixel-avatar-studio-contract'
import type { EditorTool } from './pixel-avatar-editor-history'
import { mirrorColumn } from './pixel-matrix-operations'

type CellDescriptor = {
  readonly id: string
  readonly x: number
  readonly y: number
}

function buildCellDescriptors(size: PixelGridSize): readonly CellDescriptor[] {
  const cells: CellDescriptor[] = []
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      cells.push({ id: `${size}-${x}-${y}`, x, y })
    }
  }
  return cells
}

const CELLS_12: readonly CellDescriptor[] = buildCellDescriptors(12)
const CELLS_16: readonly CellDescriptor[] = buildCellDescriptors(16)

export type PixelAvatarEditorCanvasProps = {
  readonly gridSize: PixelGridSize
  readonly pixels: PixelMatrix
  readonly tool: EditorTool
  readonly mirrorHorizontal: boolean
  readonly showGrid: boolean
  readonly labels: PixelAvatarStudioLabels
  readonly onPaint: (payload: {
    readonly x: number
    readonly y: number
    readonly fromX?: number
    readonly fromY?: number
    readonly erase?: boolean
    readonly pushHistory: boolean
  }) => void
  readonly onFill: (x: number, y: number) => void
  readonly onPickColor: (hex: string) => void
  readonly className?: string
}

export function PixelAvatarEditorCanvas({
  gridSize,
  pixels,
  tool,
  mirrorHorizontal,
  showGrid,
  labels,
  onPaint,
  onFill,
  onPickColor,
  className
}: PixelAvatarEditorCanvasProps): React.JSX.Element {
  const boardRef = useRef<HTMLDivElement | null>(null)
  const strokeRef = useRef<{
    active: boolean
    erase: boolean
    lastX: number
    lastY: number
  }>({ active: false, erase: false, lastX: -1, lastY: -1 })

  const [hoverCell, setHoverCell] = useState<{ readonly x: number; readonly y: number } | null>(
    null
  )
  const [focusCell, setFocusCell] = useState<{ readonly x: number; readonly y: number }>({
    x: 0,
    y: 0
  })
  const [boardFocused, setBoardFocused] = useState(false)

  useEffect(() => {
    const endStroke = (): void => {
      strokeRef.current.active = false
    }
    window.addEventListener('pointerup', endStroke)
    window.addEventListener('pointercancel', endStroke)
    return () => {
      window.removeEventListener('pointerup', endStroke)
      window.removeEventListener('pointercancel', endStroke)
    }
  }, [])

  const cells = gridSize === 16 ? CELLS_16 : CELLS_12
  const clampedFocusX = Math.min(focusCell.x, gridSize - 1)
  const clampedFocusY = Math.min(focusCell.y, gridSize - 1)

  const handleCellDown = (
    event: React.PointerEvent<HTMLDivElement>,
    x: number,
    y: number
  ): void => {
    event.preventDefault()
    setFocusCell({ x, y })
    setHoverCell({ x, y })

    const isRightButton = event.button === 2 || event.buttons === 2
    if (isRightButton) {
      strokeRef.current = { active: true, erase: true, lastX: x, lastY: y }
      onPaint({ x, y, erase: true, pushHistory: true })
      return
    }
    if (event.button !== 0) {
      return
    }
    if (tool === 'eyedropper') {
      const picked = pixels[y]?.[x] ?? null
      if (picked) {
        onPickColor(picked)
      }
      return
    }
    if (tool === 'fill') {
      onFill(x, y)
      return
    }
    const erase = tool === 'eraser'
    strokeRef.current = { active: true, erase, lastX: x, lastY: y }
    onPaint({ x, y, erase, pushHistory: true })
  }

  const handleCellEnter = (x: number, y: number): void => {
    setHoverCell({ x, y })
    if (!strokeRef.current.active) {
      return
    }
    const { lastX, lastY, erase } = strokeRef.current
    if (lastX === x && lastY === y) {
      return
    }
    onPaint({ x, y, fromX: lastX, fromY: lastY, erase, pushHistory: false })
    strokeRef.current.lastX = x
    strokeRef.current.lastY = y
  }

  const handleBoardKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      setFocusCell({ x: Math.min(gridSize - 1, clampedFocusX + 1), y: clampedFocusY })
      return
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      setFocusCell({ x: Math.max(0, clampedFocusX - 1), y: clampedFocusY })
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setFocusCell({ x: clampedFocusX, y: Math.min(gridSize - 1, clampedFocusY + 1) })
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setFocusCell({ x: clampedFocusX, y: Math.max(0, clampedFocusY - 1) })
      return
    }
    if (event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault()
      onPaint({ x: clampedFocusX, y: clampedFocusY, erase: true, pushHistory: true })
      return
    }
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault()
      if (tool === 'eyedropper') {
        const picked = pixels[clampedFocusY]?.[clampedFocusX] ?? null
        if (picked) {
          onPickColor(picked)
        }
      } else if (tool === 'fill') {
        onFill(clampedFocusX, clampedFocusY)
      } else {
        onPaint({
          x: clampedFocusX,
          y: clampedFocusY,
          erase: tool === 'eraser',
          pushHistory: true
        })
      }
    }
  }

  const activeHover = hoverCell
    ? {
        x: Math.min(hoverCell.x, gridSize - 1),
        y: Math.min(hoverCell.y, gridSize - 1)
      }
    : null
  const mirroredHoverX =
    mirrorHorizontal && activeHover ? mirrorColumn(activeHover.x, gridSize) : null

  return (
    <div className={cn('relative inline-flex flex-col items-center gap-2', className)}>
      <div
        ref={boardRef}
        role="application"
        tabIndex={0}
        aria-label={labels.editorCanvasAria}
        data-slot="pixel-editor-canvas"
        data-grid-size={gridSize}
        data-mirror-active={mirrorHorizontal ? 'true' : 'false'}
        onContextMenu={(event) => event.preventDefault()}
        onPointerLeave={() => setHoverCell(null)}
        onFocus={() => setBoardFocused(true)}
        onBlur={() => setBoardFocused(false)}
        onKeyDown={handleBoardKeyDown}
        className="relative grid size-[288px] shrink-0 cursor-crosshair touch-none overflow-hidden rounded-lg border border-border bg-muted/30 shadow-xs outline-none select-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        style={{
          gridTemplateColumns: `repeat(${gridSize}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${gridSize}, minmax(0, 1fr))`
        }}
      >
        {cells.map((cell) => {
          const color = pixels[cell.y]?.[cell.x] ?? null
          const isHovered =
            activeHover !== null && activeHover.x === cell.x && activeHover.y === cell.y
          const isMirroredHover =
            mirroredHoverX !== null &&
            activeHover !== null &&
            mirroredHoverX === cell.x &&
            activeHover.y === cell.y &&
            mirroredHoverX !== activeHover.x
          const isKeyboardFocused =
            boardFocused && clampedFocusX === cell.x && clampedFocusY === cell.y

          return (
            <div
              key={cell.id}
              data-testid={`pixel-cell-${cell.x}-${cell.y}`}
              data-x={cell.x}
              data-y={cell.y}
              data-color={color ?? ''}
              onPointerDown={(event) => handleCellDown(event, cell.x, cell.y)}
              onPointerEnter={() => handleCellEnter(cell.x, cell.y)}
              className={cn(
                'relative size-full',
                color === null
                  ? (cell.x + cell.y) % 2 === 0
                    ? 'bg-background/80'
                    : 'bg-muted/90'
                  : null,
                showGrid && 'border-r border-b border-border/35',
                isHovered && 'z-10 ring-2 ring-foreground/85 ring-inset',
                isMirroredHover && 'z-10 ring-2 ring-callout-note ring-inset',
                isKeyboardFocused && 'z-20 ring-2 ring-ring ring-inset'
              )}
              style={color ? { backgroundColor: color } : undefined}
            />
          )
        })}

        {mirrorHorizontal ? (
          <div
            aria-hidden="true"
            data-testid="mirror-symmetry-axis"
            className="pointer-events-none absolute inset-y-0 left-1/2 z-20 -translate-x-1/2 border-l-2 border-dashed border-callout-note/80"
          />
        ) : null}
      </div>

      <p className="text-center text-2xs text-muted-foreground">{labels.editorRightClickHint}</p>
    </div>
  )
}
