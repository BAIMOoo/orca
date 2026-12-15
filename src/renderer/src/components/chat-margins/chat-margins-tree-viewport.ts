import type { ChatMarginTreeNode } from './chat-margins-contracts'
import type { PositionedTreeNode, SessionTreeLayoutResult } from './chat-margins-tree-layout'

export type SessionTreeViewportPan = {
  x: number
  y: number
  scale: number
}

const DEFAULT_ROOT_Y = 46
export const TREE_VIEWPORT_MIN_SCALE = 0.35
const TREE_VIEWPORT_PRIORITY_MIN_SCALE = 0.02

export function formatShortTreeLabel(label: string, maxUnits = 12): string {
  const normalized = label.replace(/\s+/g, ' ').trim()
  if (!normalized) {
    return '…'
  }
  let units = 0
  let result = ''
  for (const char of normalized) {
    const charUnits = (char.codePointAt(0) ?? 0) > 0x2e7f ? 2 : 1
    if (units + charUnits > maxUnits) {
      return `${result.trimEnd()}…`
    }
    result += char
    units += charUnits
  }
  return result
}

export function estimateShortLabelWidthPx(shortLabel: string): number {
  let units = 0
  for (const char of shortLabel) {
    units += (char.codePointAt(0) ?? 0) > 0x2e7f ? 2 : 1
  }
  return Math.round(units * 6.5 + 14)
}

export function buildTreeAdjacency(
  nodes: readonly ChatMarginTreeNode[],
  preferredRootId: string
): {
  rootId: string | null
  byId: Map<string, ChatMarginTreeNode>
  childrenById: Map<string, string[]>
  parentById: Map<string, string | null>
} {
  const byId = new Map<string, ChatMarginTreeNode>()
  for (const node of nodes) {
    if (!byId.has(node.id)) {
      byId.set(node.id, node)
    }
  }
  const fallbackRoot = nodes.find((node) => node.parentId === null)?.id ?? nodes[0]?.id ?? null
  const rootId = byId.has(preferredRootId) ? preferredRootId : fallbackRoot
  const childrenById = new Map<string, string[]>()
  const parentById = new Map<string, string | null>()
  if (!rootId) {
    return { rootId: null, byId, childrenById, parentById }
  }
  const rawParent = new Map<string, string | null>()
  for (const node of byId.values()) {
    childrenById.set(node.id, [])
    rawParent.set(
      node.id,
      node.id === rootId
        ? null
        : node.parentId && node.parentId !== node.id && byId.has(node.parentId)
          ? node.parentId
          : rootId
    )
  }
  for (const id of byId.keys()) {
    if (id === rootId) {
      parentById.set(id, null)
      continue
    }
    const chain = new Set<string>([id])
    let cursor = rawParent.get(id) ?? rootId
    let reachesRoot = false
    while (cursor) {
      if (cursor === rootId) {
        reachesRoot = true
        break
      }
      if (chain.has(cursor)) {
        break
      }
      chain.add(cursor)
      cursor = rawParent.get(cursor) ?? rootId
    }
    const parent = reachesRoot ? (rawParent.get(id) ?? rootId) : rootId
    parentById.set(id, parent)
    childrenById.get(parent)?.push(id)
  }
  return { rootId, byId, childrenById, parentById }
}

export function collectActiveTreePath(
  currentNodeId: string,
  parentById: ReadonlyMap<string, string | null>
): Set<string> {
  const path = new Set<string>()
  let cursor: string | null | undefined = currentNodeId
  while (cursor && !path.has(cursor)) {
    path.add(cursor)
    cursor = parentById.get(cursor)
  }
  return path
}

/** Computes a centered initial / reset pan so root and the active lineage path stay inside the visible band. */
export function computeCenteredTreePan(
  layout: SessionTreeLayoutResult,
  viewWidth: number,
  viewHeight: number,
  options?: { minScale?: number; maxScale?: number; targetRootY?: number }
): SessionTreeViewportPan {
  if (layout.nodes.length === 0 || viewWidth <= 0 || viewHeight <= 0) {
    return { x: 0, y: 0, scale: 1 }
  }
  const minScale = options?.minScale ?? TREE_VIEWPORT_MIN_SCALE
  const maxScale = options?.maxScale ?? 1
  const padX = 16
  const padTop = Math.min(16, Math.floor(viewHeight * 0.1))
  const padBottom = Math.min(52, Math.floor(viewHeight * 0.2))
  const usableW = Math.max(80, viewWidth - padX * 2)
  const usableH = Math.max(80, viewHeight - padTop - padBottom)

  let allMinX = Number.POSITIVE_INFINITY
  let allMaxX = Number.NEGATIVE_INFINITY
  let allMinY = Number.POSITIVE_INFINITY
  let allMaxY = Number.NEGATIVE_INFINITY
  for (const item of layout.nodes) {
    allMinX = Math.min(allMinX, item.x - 24)
    allMaxX = Math.max(allMaxX, item.x + (item.labelPlacement === 'right' ? 76 : 36))
    allMinY = Math.min(allMinY, item.y - 20)
    allMaxY = Math.max(allMaxY, item.y + (item.labelPlacement === 'below' ? 30 : 18))
  }

  const allWidth = allMaxX - allMinX
  const allHeight = allMaxY - allMinY
  if (allWidth <= usableW && allHeight <= usableH) {
    const alreadyInViewX = allMinX >= 8 && allMaxX <= viewWidth - 8
    const panX = alreadyInViewX ? 0 : Math.round((viewWidth - (allMinX + allMaxX)) / 2)
    let panY = 0
    if (allMaxY > viewHeight - padBottom) {
      panY = Math.round(viewHeight - padBottom - allMaxY)
    }
    if (allMinY + panY < padTop) {
      panY = Math.round(padTop - allMinY)
    }
    return { x: panX, y: panY, scale: 1 }
  }

  const priorityNodes = layout.nodes.filter(
    (item) => item.isOnActivePath || item.node.id === layout.rootId
  )
  const focusNodes = priorityNodes.length > 0 ? priorityNodes : layout.nodes
  let priMinX = Number.POSITIVE_INFINITY
  let priMaxX = Number.NEGATIVE_INFINITY
  let priMinY = Number.POSITIVE_INFINITY
  let priMaxY = Number.NEGATIVE_INFINITY
  let nodeMinX = Number.POSITIVE_INFINITY
  let nodeMaxX = Number.NEGATIVE_INFINITY
  let nodeMinY = Number.POSITIVE_INFINITY
  let nodeMaxY = Number.NEGATIVE_INFINITY
  for (const item of focusNodes) {
    priMinX = Math.min(priMinX, item.x - 22)
    priMaxX = Math.max(priMaxX, item.x + (item.labelPlacement === 'right' ? 68 : 28))
    priMinY = Math.min(priMinY, item.y - 20)
    priMaxY = Math.max(priMaxY, item.y + (item.labelPlacement === 'below' ? 30 : 18))
    nodeMinX = Math.min(nodeMinX, item.x)
    nodeMaxX = Math.max(nodeMaxX, item.x)
    nodeMinY = Math.min(nodeMinY, item.y)
    nodeMaxY = Math.max(nodeMaxY, item.y)
  }

  const wholeFitScale = Math.min(usableW / Math.max(1, allWidth), usableH / Math.max(1, allHeight))
  const priFitScale = Math.min(
    usableW / Math.max(1, priMaxX - priMinX),
    usableH / Math.max(1, priMaxY - priMinY)
  )
  const nodeFitScale = Math.min(
    usableW / Math.max(1, nodeMaxX - nodeMinX),
    usableH / Math.max(1, nodeMaxY - nodeMinY)
  )
  const fitWhole = wholeFitScale >= minScale
  const rawScale = fitWhole ? wholeFitScale : priFitScale
  const floorScale =
    fitWhole || nodeFitScale >= minScale
      ? minScale
      : Math.min(minScale, maxScale, TREE_VIEWPORT_PRIORITY_MIN_SCALE)
  const clampedScale = Math.max(floorScale, Math.min(maxScale, rawScale))
  const precision = clampedScale >= 0.1 ? 100 : 1000
  const chosenScale = Math.max(floorScale, Math.floor(clampedScale * precision) / precision)

  const focusMinX = fitWhole ? allMinX : priMinX
  const focusMaxX = fitWhole ? allMaxX : priMaxX
  const focusMinY = fitWhole ? allMinY : priMinY
  const focusMaxY = fitWhole ? allMaxY : priMaxY

  const focusCenterX = (focusMinX + focusMaxX) / 2
  const panX = Math.round(viewWidth / 2 - focusCenterX * chosenScale)
  const targetRootY = options?.targetRootY ?? layout.rootPosition?.y ?? DEFAULT_ROOT_Y
  const preferredPanY = layout.rootPosition
    ? Math.round(targetRootY - layout.rootPosition.y * chosenScale)
    : Math.round(padTop - focusMinY * chosenScale)

  const scaledFocusH = (focusMaxY - focusMinY) * chosenScale
  let panY = preferredPanY
  if (scaledFocusH <= usableH) {
    if (focusMaxY * chosenScale + panY > viewHeight - padBottom) {
      panY = Math.round(viewHeight - padBottom - focusMaxY * chosenScale)
    }
    if (focusMinY * chosenScale + panY < padTop) {
      panY = Math.round(padTop - focusMinY * chosenScale)
    }
  } else {
    const focusCenterY = (focusMinY + focusMaxY) / 2
    panY = Math.round(padTop + usableH / 2 - focusCenterY * chosenScale)
  }

  return { x: panX, y: panY, scale: chosenScale }
}

/** Shifts pan minimally so a keyboard-focused node lands inside the visible tree viewport. */
export function computePanToRevealNode(
  item: PositionedTreeNode,
  pan: SessionTreeViewportPan,
  viewWidth: number,
  viewHeight: number
): SessionTreeViewportPan {
  if (viewWidth <= 0 || viewHeight <= 0) {
    return pan
  }
  const padLeft = 30
  const padRight = item.labelPlacement === 'right' ? 76 : 36
  const padTop = 28
  const padBottom = 56
  const minVisibleX = Math.min(padLeft, Math.floor(viewWidth / 3))
  const maxVisibleX = Math.max(
    minVisibleX,
    viewWidth - Math.min(padRight, Math.floor(viewWidth / 2))
  )
  const minVisibleY = Math.min(padTop, Math.floor(viewHeight / 4))
  const maxVisibleY = Math.max(minVisibleY, viewHeight - padBottom)

  const screenX = item.x * pan.scale + pan.x
  const screenY = item.y * pan.scale + pan.y
  let nextX = pan.x
  let nextY = pan.y

  if (screenX < minVisibleX) {
    nextX = Math.round(pan.x + (minVisibleX - screenX))
  } else if (screenX > maxVisibleX) {
    nextX = Math.round(pan.x - (screenX - maxVisibleX))
  }
  if (screenY < minVisibleY) {
    nextY = Math.round(pan.y + (minVisibleY - screenY))
  } else if (screenY > maxVisibleY) {
    nextY = Math.round(pan.y - (screenY - maxVisibleY))
  }

  return nextX === pan.x && nextY === pan.y ? pan : { ...pan, x: nextX, y: nextY }
}
