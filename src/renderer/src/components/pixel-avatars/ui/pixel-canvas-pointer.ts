import type { PixelGridSize } from './pixel-avatar-studio-contract'

export type PixelCellDescriptor = {
  readonly id: string
  readonly x: number
  readonly y: number
}

function buildRows(size: PixelGridSize): readonly (readonly PixelCellDescriptor[])[] {
  return Array.from({ length: size }, (_, y) =>
    Array.from({ length: size }, (_, x) => ({ id: `${size}-${x}-${y}`, x, y }))
  )
}

export const PIXEL_ROWS_12: readonly (readonly PixelCellDescriptor[])[] = buildRows(12)
export const PIXEL_ROWS_16: readonly (readonly PixelCellDescriptor[])[] = buildRows(16)

export const CANVAS_ARROW_DELTAS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowRight: [1, 0],
  ArrowLeft: [-1, 0],
  ArrowDown: [0, 1],
  ArrowUp: [0, -1]
}

export function resolveCellFromClientPoint(
  board: HTMLElement | null,
  clientX: number,
  clientY: number,
  gridSize: PixelGridSize
): { readonly x: number; readonly y: number } | null {
  if (!board) {
    return null
  }
  const rect = board.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) {
    return null
  }
  const relX = clientX - rect.left
  const relY = clientY - rect.top
  if (relX < 0 || relY < 0 || relX >= rect.width || relY >= rect.height) {
    return null
  }
  return {
    x: Math.min(gridSize - 1, Math.max(0, Math.floor((relX / rect.width) * gridSize))),
    y: Math.min(gridSize - 1, Math.max(0, Math.floor((relY / rect.height) * gridSize)))
  }
}

export function trySetPointerCapture(board: HTMLElement | null, pointerId: number): void {
  try {
    board?.setPointerCapture?.(pointerId)
  } catch {
    // Ignore capture failures for synthetic pointer events.
  }
}

export function tryReleasePointerCapture(board: HTMLElement | null, pointerId: number): void {
  try {
    if (board?.hasPointerCapture?.(pointerId)) {
      board.releasePointerCapture(pointerId)
    }
  } catch {
    // Ignore release failures for synthetic pointer events.
  }
}
