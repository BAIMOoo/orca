import { useEffect, useId, useRef, useState } from 'react'
import { cn } from '@/lib/class-names'
import type {
  PixelAvatarStudioLabels,
  PixelGridSize,
  PixelMatrix
} from './pixel-avatar-studio-contract'
import { formatPixelCellLabel, formatPixelColorPickedLabel } from './pixel-avatar-studio-labels'
import type { EditorTool } from './pixel-avatar-editor-history'
import { mirrorColumn } from './pixel-matrix-operations'
import {
  CANVAS_ARROW_DELTAS,
  PIXEL_ROWS_12,
  PIXEL_ROWS_16,
  resolveCellFromClientPoint,
  tryReleasePointerCapture,
  trySetPointerCapture
} from './pixel-canvas-pointer'

export type PixelAvatarEditorCanvasProps = {
  readonly gridSize: PixelGridSize
  readonly pixels: PixelMatrix
  readonly tool: EditorTool
  readonly mirrorHorizontal: boolean
  readonly showGrid: boolean
  readonly disabled?: boolean
  readonly labels: PixelAvatarStudioLabels
  readonly onPaint: (payload: {
    readonly x: number
    readonly y: number
    readonly fromX?: number
    readonly fromY?: number
    readonly erase?: boolean
    readonly pushHistory: boolean
  }) => void
  readonly onEndStroke?: () => void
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
  disabled = false,
  labels,
  onPaint,
  onEndStroke,
  onFill,
  onPickColor,
  className
}: PixelAvatarEditorCanvasProps): React.JSX.Element {
  const canvasId = useId()
  const boardRef = useRef<HTMLDivElement | null>(null)
  const pointerFocusRef = useRef(false)
  const strokeRef = useRef<{
    active: boolean
    pointerId: number | null
    erase: boolean
    lastX: number
    lastY: number
  }>({ active: false, pointerId: null, erase: false, lastX: -1, lastY: -1 })

  const [hoverCell, setHoverCell] = useState<{ readonly x: number; readonly y: number } | null>(
    null
  )
  const [focusCell, setFocusCell] = useState<{ readonly x: number; readonly y: number }>({
    x: 0,
    y: 0
  })
  const [boardFocused, setBoardFocused] = useState(false)
  const [keyboardCursorVisible, setKeyboardCursorVisible] = useState(false)
  const [pickedNotice, setPickedNotice] = useState<string | null>(null)

  const finishStroke = (pointerId?: number): void => {
    const current = strokeRef.current
    if (
      !current.active ||
      (pointerId !== undefined && current.pointerId !== null && current.pointerId !== pointerId)
    ) {
      return
    }
    pointerFocusRef.current = false
    if (current.pointerId !== null) {
      tryReleasePointerCapture(boardRef.current, current.pointerId)
    }
    strokeRef.current = { active: false, pointerId: null, erase: false, lastX: -1, lastY: -1 }
    onEndStroke?.()
  }

  useEffect(() => {
    const handleWindowPointerEnd = (event?: PointerEvent): void => {
      const current = strokeRef.current
      if (
        !current.active ||
        (event && current.pointerId !== null && event.pointerId !== current.pointerId)
      ) {
        return
      }
      pointerFocusRef.current = false
      if (current.pointerId !== null) {
        tryReleasePointerCapture(boardRef.current, current.pointerId)
      }
      strokeRef.current = { active: false, pointerId: null, erase: false, lastX: -1, lastY: -1 }
      onEndStroke?.()
    }
    const handleWindowKeyDown = (event: KeyboardEvent): void => {
      const k = event.key.toLowerCase()
      if (
        !event.altKey &&
        (event.ctrlKey || event.metaKey ? k === 'z' || k === 'y' : /^[begi]$/.test(k))
      ) {
        handleWindowPointerEnd()
      }
    }
    window.addEventListener('pointerup', handleWindowPointerEnd)
    window.addEventListener('pointercancel', handleWindowPointerEnd)
    window.addEventListener('keydown', handleWindowKeyDown)
    return () => {
      window.removeEventListener('pointerup', handleWindowPointerEnd)
      window.removeEventListener('pointercancel', handleWindowPointerEnd)
      window.removeEventListener('keydown', handleWindowKeyDown)
    }
  }, [onEndStroke])

  const rows = gridSize === 16 ? PIXEL_ROWS_16 : PIXEL_ROWS_12
  const clampedFocusX = Math.min(focusCell.x, gridSize - 1)
  const clampedFocusY = Math.min(focusCell.y, gridSize - 1)
  const activeCellId = `${canvasId}-cell-${clampedFocusX}-${clampedFocusY}`
  const activeCellColor = pixels[clampedFocusY]?.[clampedFocusX] ?? null

  const continueStrokeTo = (x: number, y: number): void => {
    if (disabled || !strokeRef.current.active) {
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

  const startStrokeAt = (event: React.PointerEvent<HTMLDivElement>, x: number, y: number): void => {
    if (disabled || strokeRef.current.active) {
      return
    }
    event.preventDefault()
    setKeyboardCursorVisible(false)
    setPickedNotice(null)
    setFocusCell({ x, y })
    setHoverCell({ x, y })
    if (boardRef.current && document.activeElement !== boardRef.current) {
      pointerFocusRef.current = true
      boardRef.current.focus({ preventScroll: true })
    }

    const isEraseButton =
      event.button === 2 || event.buttons === 2 || event.button === 5 || event.buttons === 32
    if (!isEraseButton && event.button !== 0) {
      return
    }
    if (!isEraseButton && tool === 'eyedropper') {
      const picked = pixels[y]?.[x] ?? null
      if (picked) {
        onPickColor(picked)
        setPickedNotice(formatPixelColorPickedLabel(labels, x, y, picked))
      }
      return
    }
    if (!isEraseButton && tool === 'fill') {
      onFill(x, y)
      return
    }
    const erase = isEraseButton || tool === 'eraser'
    trySetPointerCapture(boardRef.current, event.pointerId)
    strokeRef.current = { active: true, pointerId: event.pointerId, erase, lastX: x, lastY: y }
    onPaint({ x, y, erase, pushHistory: true })
  }

  const handleBoardPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (disabled) {
      return
    }
    const current = strokeRef.current
    if (current.active && current.pointerId !== null && event.pointerId !== current.pointerId) {
      return
    }
    const hit = resolveCellFromClientPoint(boardRef.current, event.clientX, event.clientY, gridSize)
    if (!hit) {
      return
    }
    setHoverCell(hit)
    continueStrokeTo(hit.x, hit.y)
  }

  const handleBoardKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (disabled) {
      return
    }
    const delta = CANVAS_ARROW_DELTAS[event.key]
    if (delta) {
      event.preventDefault()
      setKeyboardCursorVisible(true)
      setPickedNotice(null)
      setFocusCell({
        x: Math.min(gridSize - 1, Math.max(0, clampedFocusX + delta[0])),
        y: Math.min(gridSize - 1, Math.max(0, clampedFocusY + delta[1]))
      })
      return
    }
    if (event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault()
      finishStroke()
      setKeyboardCursorVisible(true)
      setPickedNotice(null)
      onPaint({ x: clampedFocusX, y: clampedFocusY, erase: true, pushHistory: true })
      onEndStroke?.()
      return
    }
    if (event.key !== ' ' && event.key !== 'Enter') {
      return
    }
    event.preventDefault()
    finishStroke()
    setKeyboardCursorVisible(true)
    if (tool === 'eyedropper') {
      const picked = pixels[clampedFocusY]?.[clampedFocusX] ?? null
      if (picked) {
        onPickColor(picked)
        setPickedNotice(formatPixelColorPickedLabel(labels, clampedFocusX, clampedFocusY, picked))
      } else {
        setPickedNotice(null)
      }
      return
    }
    setPickedNotice(null)
    if (tool === 'fill') {
      onFill(clampedFocusX, clampedFocusY)
    } else {
      onPaint({ x: clampedFocusX, y: clampedFocusY, erase: tool === 'eraser', pushHistory: true })
      onEndStroke?.()
    }
  }

  const activeHover = hoverCell
    ? { x: Math.min(hoverCell.x, gridSize - 1), y: Math.min(hoverCell.y, gridSize - 1) }
    : null
  const mirroredHoverX =
    mirrorHorizontal && activeHover ? mirrorColumn(activeHover.x, gridSize) : null
  const liveAnnouncement =
    pickedNotice ??
    (boardFocused
      ? formatPixelCellLabel(labels, clampedFocusX, clampedFocusY, activeCellColor)
      : '')

  return (
    <div
      className={cn(
        'relative inline-flex w-full max-w-[288px] flex-col items-center gap-2',
        className
      )}
    >
      <div
        ref={boardRef}
        role="grid"
        tabIndex={disabled ? -1 : 0}
        aria-label={labels.editorCanvasAria}
        aria-rowcount={gridSize}
        aria-colcount={gridSize}
        aria-disabled={disabled || undefined}
        aria-activedescendant={activeCellId}
        data-slot="pixel-editor-canvas"
        data-grid-size={gridSize}
        data-mirror-active={mirrorHorizontal ? 'true' : 'false'}
        onContextMenu={(event) => event.preventDefault()}
        onPointerDown={(event) => {
          if (event.target !== event.currentTarget) {
            return
          }
          const hit = resolveCellFromClientPoint(
            boardRef.current,
            event.clientX,
            event.clientY,
            gridSize
          )
          if (hit) {
            startStrokeAt(event, hit.x, hit.y)
          }
        }}
        onPointerMove={handleBoardPointerMove}
        onPointerUp={(event) => finishStroke(event.pointerId)}
        onPointerCancel={(event) => finishStroke(event.pointerId)}
        onLostPointerCapture={(event) => finishStroke(event.pointerId)}
        onPointerLeave={(event) => {
          const current = strokeRef.current
          if (
            current.active &&
            current.pointerId !== null &&
            event.pointerId !== current.pointerId
          ) {
            return
          }
          setHoverCell(null)
        }}
        onFocus={() => {
          setBoardFocused(true)
          if (!pointerFocusRef.current) {
            setKeyboardCursorVisible(true)
          }
          pointerFocusRef.current = false
        }}
        onBlur={() => {
          finishStroke()
          pointerFocusRef.current = false
          setBoardFocused(false)
          setKeyboardCursorVisible(false)
          setPickedNotice(null)
        }}
        onKeyDown={handleBoardKeyDown}
        className={cn(
          'relative grid aspect-square w-full max-w-[288px] shrink-0 cursor-crosshair touch-none overflow-hidden rounded-lg border border-border bg-muted/30 shadow-xs outline-none select-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
          disabled && 'pointer-events-none opacity-65'
        )}
        style={{
          gridTemplateColumns: `repeat(${gridSize}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${gridSize}, minmax(0, 1fr))`
        }}
      >
        {rows.map((row, rowIndex) => (
          <div
            key={row[0]?.id ?? rowIndex}
            role="row"
            aria-rowindex={rowIndex + 1}
            className="contents"
          >
            {row.map((cell) => {
              const color = pixels[cell.y]?.[cell.x] ?? null
              const isHovered =
                activeHover !== null && activeHover.x === cell.x && activeHover.y === cell.y
              const isMirroredHover =
                mirroredHoverX !== null &&
                activeHover !== null &&
                mirroredHoverX === cell.x &&
                activeHover.y === cell.y &&
                mirroredHoverX !== activeHover.x
              const isActiveCell = clampedFocusX === cell.x && clampedFocusY === cell.y
              const isKeyboardFocused = boardFocused && keyboardCursorVisible && isActiveCell
              return (
                <div
                  key={cell.id}
                  id={`${canvasId}-cell-${cell.x}-${cell.y}`}
                  role="gridcell"
                  aria-colindex={cell.x + 1}
                  aria-selected={isActiveCell}
                  aria-label={formatPixelCellLabel(labels, cell.x, cell.y, color)}
                  data-testid={`pixel-cell-${cell.x}-${cell.y}`}
                  data-x={cell.x}
                  data-y={cell.y}
                  data-color={color ?? ''}
                  data-keyboard-focused={isKeyboardFocused ? 'true' : undefined}
                  onPointerDown={(event) => startStrokeAt(event, cell.x, cell.y)}
                  className={cn(
                    'relative size-full',
                    color === null
                      ? (cell.x + cell.y) % 2 === 0
                        ? 'bg-background/80'
                        : 'bg-muted/90'
                      : null,
                    showGrid && 'border-r border-b border-border/35',
                    isHovered && 'z-10 ring-2 ring-foreground/85 ring-inset',
                    isMirroredHover && 'z-10 ring-2 ring-callout-note ring-inset'
                  )}
                  style={color ? { backgroundColor: color } : undefined}
                >
                  {isActiveCell ? (
                    <span
                      aria-hidden="true"
                      data-slot={isKeyboardFocused ? 'pixel-cell-focus-ring' : undefined}
                      data-testid={isKeyboardFocused ? 'pixel-cell-focus-ring' : undefined}
                      className={`pointer-events-none absolute inset-0 z-20 ring-2 ring-brand-mark-foreground ring-inset after:pointer-events-none after:absolute after:inset-[2px] after:ring-2 after:ring-brand-mark after:ring-inset${isKeyboardFocused ? '' : ' hidden'}`}
                    />
                  ) : null}
                </div>
              )
            })}
          </div>
        ))}
        {mirrorHorizontal ? (
          <div
            aria-hidden="true"
            data-testid="mirror-symmetry-axis"
            className="orca-fm-overlay pointer-events-none absolute inset-y-0 left-1/2 z-20 -translate-x-1/2 border-l-2 border-dashed border-callout-note/80"
          />
        ) : null}
      </div>

      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-testid="pixel-canvas-live-status"
        className="sr-only"
      >
        {liveAnnouncement || ' '}
      </div>

      <p className="text-center text-2xs text-muted-foreground">{labels.editorRightClickHint}</p>
    </div>
  )
}
