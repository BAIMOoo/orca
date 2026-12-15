import type { PixelGridSize, PixelMatrix, PixelSpriteEntry } from './pixel-avatar-studio-contract'

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/

export function normalizePixelHex(value: string): string | null {
  const trimmed = value.trim()
  const prefixed = trimmed.startsWith('#') ? trimmed : `#${trimmed}`
  return HEX_COLOR_RE.test(prefixed) ? prefixed.toLowerCase() : null
}

export function createBlankMatrix(size: PixelGridSize, fill: string | null = null): PixelMatrix {
  return Array.from({ length: size }, () => Array.from({ length: size }, () => fill))
}

export function cloneMatrix(matrix: PixelMatrix): (string | null)[][] {
  return matrix.map((row) => [...row])
}

export function matricesEqual(left: PixelMatrix, right: PixelMatrix): boolean {
  if (left.length !== right.length) {
    return false
  }
  for (let y = 0; y < left.length; y += 1) {
    const leftRow = left[y]!
    const rightRow = right[y]!
    if (leftRow.length !== rightRow.length) {
      return false
    }
    for (let x = 0; x < leftRow.length; x += 1) {
      if (leftRow[x] !== rightRow[x]) {
        return false
      }
    }
  }
  return true
}

export function spriteEntryToMatrix(entry: PixelSpriteEntry): PixelMatrix {
  const size = entry.gridSize
  const fallbackBg = entry.palette['.'] ?? null
  return Array.from({ length: size }, (_, y) => {
    const row = entry.grid[y] ?? ''
    return Array.from({ length: size }, (_, x) => {
      const symbol = row[x]
      if (!symbol) {
        return fallbackBg
      }
      if (symbol === '.') {
        return entry.palette['.'] ?? null
      }
      return entry.palette[symbol] ?? fallbackBg
    })
  })
}

export function mirrorColumn(x: number, gridSize: PixelGridSize): number {
  return gridSize - 1 - x
}

export function paintPointOnMatrix(
  matrix: PixelMatrix,
  x: number,
  y: number,
  color: string | null,
  mirrorHorizontal: boolean
): PixelMatrix {
  const size = matrix.length === 16 ? 16 : 12
  if (x < 0 || y < 0 || x >= size || y >= size) {
    return matrix
  }
  const mx = mirrorHorizontal ? mirrorColumn(x, size) : x
  if (matrix[y]![x] === color && matrix[y]![mx] === color) {
    return matrix
  }
  const next = cloneMatrix(matrix)
  next[y]![x] = color
  if (mirrorHorizontal) {
    next[y]![mx] = color
  }
  return next
}

export function paintLineOnMatrix(
  matrix: PixelMatrix,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: string | null,
  mirrorHorizontal: boolean
): PixelMatrix {
  const size = matrix.length === 16 ? 16 : 12
  let changed = false
  const next = cloneMatrix(matrix)
  const plot = (px: number, py: number): void => {
    if (px < 0 || py < 0 || px >= size || py >= size) {
      return
    }
    if (next[py]![px] !== color) {
      next[py]![px] = color
      changed = true
    }
    if (mirrorHorizontal) {
      const mx = mirrorColumn(px, size)
      if (next[py]![mx] !== color) {
        next[py]![mx] = color
        changed = true
      }
    }
  }

  let cx = x0
  let cy = y0
  const dx = Math.abs(x1 - x0)
  const dy = Math.abs(y1 - y0)
  const sx = x0 < x1 ? 1 : -1
  const sy = y0 < y1 ? 1 : -1
  let err = dx - dy

  while (true) {
    plot(cx, cy)
    if (cx === x1 && cy === y1) {
      break
    }
    const doubled = err * 2
    if (doubled > -dy) {
      err -= dy
      cx += sx
    }
    if (doubled < dx) {
      err += dx
      cy += sy
    }
  }

  return changed ? next : matrix
}

export function floodFillMatrix(
  matrix: PixelMatrix,
  startX: number,
  startY: number,
  fillColor: string | null,
  mirrorHorizontal: boolean
): PixelMatrix {
  const size = matrix.length === 16 ? 16 : 12
  if (startX < 0 || startY < 0 || startX >= size || startY >= size) {
    return matrix
  }
  const next = cloneMatrix(matrix)
  let changed = false

  const runFill = (seedX: number, seedY: number): void => {
    const target = next[seedY]![seedX] ?? null
    if (target === fillColor) {
      return
    }
    const queue: [number, number][] = [[seedX, seedY]]
    let cursor = 0
    next[seedY]![seedX] = fillColor
    changed = true

    while (cursor < queue.length) {
      const [x, y] = queue[cursor++]!
      const neighbors: readonly [number, number][] = [
        [x + 1, y],
        [x - 1, y],
        [x, y + 1],
        [x, y - 1]
      ]
      for (const [nx, ny] of neighbors) {
        if (nx >= 0 && ny >= 0 && nx < size && ny < size && (next[ny]![nx] ?? null) === target) {
          next[ny]![nx] = fillColor
          queue.push([nx, ny])
        }
      }
    }
  }

  runFill(startX, startY)
  if (mirrorHorizontal) {
    const mirroredX = mirrorColumn(startX, size)
    if (mirroredX !== startX) {
      runFill(mirroredX, startY)
    }
  }

  return changed ? next : matrix
}

export function applyPastelBackground(
  matrix: PixelMatrix,
  pastelCycle: readonly string[]
): PixelMatrix {
  const defaultPastel = pastelCycle[0] ?? '#eef3fb'
  const hasTransparent = matrix.some((row) => row.some((cell) => cell === null))
  if (hasTransparent) {
    return matrix.map((row) => row.map((cell) => cell ?? defaultPastel))
  }
  const cornerColor = matrix[0]?.[0] ?? null
  if (cornerColor && pastelCycle.includes(cornerColor.toLowerCase())) {
    const currentIndex = pastelCycle.indexOf(cornerColor.toLowerCase())
    const nextColor = pastelCycle[(currentIndex + 1) % pastelCycle.length]!
    return matrix.map((row) => row.map((cell) => (cell === cornerColor ? nextColor : cell)))
  }
  return matrix.map((row) => row.map((cell) => cell ?? defaultPastel))
}

export function resizeMatrixNearest(matrix: PixelMatrix, targetSize: PixelGridSize): PixelMatrix {
  const sourceSize = matrix.length
  if (sourceSize === 0) {
    return createBlankMatrix(targetSize, null)
  }
  if (sourceSize === targetSize) {
    return cloneMatrix(matrix)
  }
  return Array.from({ length: targetSize }, (_, y) => {
    const srcY = Math.min(sourceSize - 1, Math.floor((y * sourceSize) / targetSize))
    const srcRow = matrix[srcY]!
    return Array.from({ length: targetSize }, (_, x) => {
      const srcX = Math.min(srcRow.length - 1, Math.floor((x * srcRow.length) / targetSize))
      return srcRow[srcX] ?? null
    })
  })
}
