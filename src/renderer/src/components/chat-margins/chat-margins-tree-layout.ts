import {
  CHAT_MARGIN_SPAN_SCALE_Y,
  type ChatMarginSpanPreset,
  type ChatMarginTreeNode
} from './chat-margins-contracts'
import {
  buildTreeAdjacency,
  collectActiveTreePath,
  computeTreeNodeBoxes,
  formatShortTreeLabel
} from './chat-margins-tree-viewport'
import { layoutMultiLeafTreeCoords, type TreeNodeVisualMeta } from './chat-margins-tree-metrics'

export {
  TREE_VIEWPORT_MIN_SCALE,
  computeCenteredTreePan,
  computePanToRevealNode,
  computeTreeNodeBoxes,
  estimateTreeLabelTextWidthPx,
  formatShortTreeLabel,
  type SessionTreeViewportPan,
  type TreeNodeBoxes,
  type TreeRect
} from './chat-margins-tree-viewport'

export const TREE_LAYOUT_BASE_ROOT_Y = 46
export const TREE_LAYOUT_BASE_LEVEL_DY = 92
export const TREE_LAYOUT_MIN_COL_STEP = 68
export const TREE_LAYOUT_MAX_COL_STEP = 96
export const TREE_LAYOUT_PAD_X = 36
const SINGLE_CHAIN_STEP_DX = 24

export type PositionedTreeNode = {
  node: ChatMarginTreeNode
  x: number
  y: number
  depth: number
  shortLabel: string
  labelPlacement: 'right' | 'below'
  hasChildren: boolean
  hasVisibleChildren: boolean
  hiddenDescendantCount: number
  isActive: boolean
  isOnActivePath: boolean
  isCollapsed: boolean
}

export type PositionedTreeEdge = {
  id: string
  parentId: string
  childId: string
  x1: number
  y1: number
  x2: number
  y2: number
  isHighlighted: boolean
}

export type SessionTreeLayoutBounds = {
  minX: number
  maxX: number
  minY: number
  maxY: number
  width: number
  height: number
}

export type SessionTreeLayoutResult = {
  rootId: string | null
  rootPosition: { x: number; y: number } | null
  nodes: PositionedTreeNode[]
  edges: PositionedTreeEdge[]
  collapsibleIds: string[]
  bounds: SessionTreeLayoutBounds
}

export function computeSessionTreeLayout(input: {
  nodes: readonly ChatMarginTreeNode[]
  rootId: string
  currentNodeId: string
  spanPreset: ChatMarginSpanPreset
  collapsedIds: ReadonlySet<string>
  viewportWidth: number
  rootY?: number
}): SessionTreeLayoutResult {
  const { nodes, rootId: preferredRootId, currentNodeId, spanPreset, collapsedIds } = input
  const viewportWidth = Math.max(200, input.viewportWidth)
  const rootY = input.rootY ?? TREE_LAYOUT_BASE_ROOT_Y
  const scaleY = CHAT_MARGIN_SPAN_SCALE_Y[spanPreset]
  const { rootId, byId, childrenById, parentById } = buildTreeAdjacency(nodes, preferredRootId)

  if (!rootId) {
    return {
      rootId: null,
      rootPosition: null,
      nodes: [],
      edges: [],
      collapsibleIds: [],
      bounds: {
        minX: 0,
        maxX: viewportWidth,
        minY: 0,
        maxY: 200,
        width: viewportWidth,
        height: 200
      }
    }
  }

  const descendantCounts = new Map<string, number>()
  const countDescendants = (id: string): number => {
    const cached = descendantCounts.get(id)
    if (cached !== undefined) {
      return cached
    }
    let total = 0
    for (const childId of childrenById.get(id) ?? []) {
      total += 1 + countDescendants(childId)
    }
    descendantCounts.set(id, total)
    return total
  }
  countDescendants(rootId)

  const collapsibleIds = [...childrenById.entries()]
    .filter(([, kids]) => kids.length > 0)
    .map(([id]) => id)

  const visualMetaById = new Map<string, TreeNodeVisualMeta>()
  const getVisualMeta = (id: string): TreeNodeVisualMeta => {
    const cached = visualMetaById.get(id)
    if (cached) {
      return cached
    }
    const node = byId.get(id)
    const hasChildren = (childrenById.get(id)?.length ?? 0) > 0
    const isCollapsed = collapsedIds.has(id) && hasChildren
    const hasVisibleChildren = hasChildren && !isCollapsed
    const labelPlacement: 'right' | 'below' = hasVisibleChildren ? 'right' : 'below'
    const shortLabel = formatShortTreeLabel(node?.label ?? '')
    const hiddenDescendantCount = isCollapsed ? (descendantCounts.get(id) ?? 0) : 0
    const boxes = computeTreeNodeBoxes({
      x: 0,
      y: 0,
      shortLabel,
      labelPlacement,
      isCollapsed,
      hiddenDescendantCount
    })
    const meta: TreeNodeVisualMeta = {
      shortLabel,
      labelPlacement,
      hasChildren,
      isCollapsed,
      hasVisibleChildren,
      hiddenDescendantCount,
      leftExtent: boxes.leftExtent,
      rightExtent: boxes.rightExtent
    }
    visualMetaById.set(id, meta)
    return meta
  }

  const countVisibleLeaves = (id: string): number => {
    const kids = childrenById.get(id) ?? []
    if (kids.length === 0 || collapsedIds.has(id)) {
      return 1
    }
    return Math.max(
      1,
      kids.reduce((sum, childId) => sum + countVisibleLeaves(childId), 0)
    )
  }
  const totalLeaves = countVisibleLeaves(rootId)
  const usableWidth = Math.max(120, viewportWidth - TREE_LAYOUT_PAD_X * 2)
  const preferredLeafStep =
    totalLeaves <= 1
      ? TREE_LAYOUT_MIN_COL_STEP
      : Math.max(
          TREE_LAYOUT_MIN_COL_STEP,
          Math.min(TREE_LAYOUT_MAX_COL_STEP, usableWidth / (totalLeaves - 1))
        )

  const activePath = collectActiveTreePath(currentNodeId, parentById)
  const coords = new Map<string, { x: number; y: number; depth: number }>()

  if (totalLeaves <= 1) {
    // Pure single-child chain: gently step diagonally within safe margins so every edge is a drafting diagonal.
    const startX = Math.round(
      Math.min(Math.max(TREE_LAYOUT_PAD_X + 12, viewportWidth * 0.26), viewportWidth - 76)
    )
    const minSafeX = TREE_LAYOUT_PAD_X
    const maxSafeX = Math.max(minSafeX + SINGLE_CHAIN_STEP_DX * 2, viewportWidth - 74)
    let cursor: string | null = rootId
    let depth = 0
    let currentX = Math.round(Math.max(minSafeX, Math.min(maxSafeX - SINGLE_CHAIN_STEP_DX, startX)))
    let direction = 1
    while (cursor) {
      const y = Math.round(rootY + depth * TREE_LAYOUT_BASE_LEVEL_DY * scaleY)
      coords.set(cursor, { x: currentX, y, depth })
      const kids = childrenById.get(cursor) ?? []
      if (kids.length === 0 || collapsedIds.has(cursor)) {
        break
      }
      const nextCandidate = currentX + direction * SINGLE_CHAIN_STEP_DX
      if (nextCandidate > maxSafeX || nextCandidate < minSafeX) {
        direction = -direction
      }
      currentX = Math.round(
        Math.max(minSafeX, Math.min(maxSafeX, currentX + direction * SINGLE_CHAIN_STEP_DX))
      )
      cursor = kids[0] ?? null
      depth += 1
    }
  } else {
    const multiCoords = layoutMultiLeafTreeCoords({
      rootId,
      childrenById,
      collapsedIds,
      getVisualMeta,
      rootY,
      levelDy: TREE_LAYOUT_BASE_LEVEL_DY,
      scaleY,
      preferredLeafStep,
      viewportWidth,
      padX: TREE_LAYOUT_PAD_X
    })
    for (const [id, point] of multiCoords) {
      coords.set(id, point)
    }
  }

  const positionedNodes: PositionedTreeNode[] = []
  const edges: PositionedTreeEdge[] = []
  let minX = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let minY = 0
  let maxY = rootY + 60

  for (const [id, point] of coords) {
    const node = byId.get(id)
    if (!node) {
      continue
    }
    const meta = getVisualMeta(id)
    minX = Math.min(minX, point.x - meta.leftExtent)
    maxX = Math.max(maxX, point.x + meta.rightExtent)
    minY = Math.min(minY, point.y - 20)
    maxY = Math.max(maxY, point.y + 42)
    positionedNodes.push({
      node,
      x: point.x,
      y: point.y,
      depth: point.depth,
      shortLabel: meta.shortLabel,
      labelPlacement: meta.labelPlacement,
      hasChildren: meta.hasChildren,
      hasVisibleChildren: meta.hasVisibleChildren,
      hiddenDescendantCount: meta.hiddenDescendantCount,
      isActive: id === currentNodeId,
      isOnActivePath: activePath.has(id),
      isCollapsed: meta.isCollapsed
    })
    const parentId = parentById.get(id)
    const parentPoint = parentId ? coords.get(parentId) : undefined
    if (parentId && parentPoint) {
      edges.push({
        id: `${parentId}->${id}`,
        parentId,
        childId: id,
        x1: parentPoint.x,
        y1: parentPoint.y,
        x2: point.x,
        y2: point.y,
        isHighlighted: activePath.has(id) && activePath.has(parentId)
      })
    }
  }

  const rootCoord = coords.get(rootId) ?? null
  const safeMinX = Number.isFinite(minX) ? Math.min(0, Math.floor(minX)) : 0
  const safeMaxX = Number.isFinite(maxX) ? Math.max(viewportWidth, Math.ceil(maxX)) : viewportWidth
  const safeMaxY = Math.max(240, Math.ceil(maxY))

  return {
    rootId,
    rootPosition: rootCoord ? { x: rootCoord.x, y: rootCoord.y } : null,
    nodes: positionedNodes,
    edges,
    collapsibleIds,
    bounds: {
      minX: safeMinX,
      maxX: safeMaxX,
      minY,
      maxY: safeMaxY,
      width: Math.max(viewportWidth, safeMaxX - safeMinX),
      height: Math.max(240, safeMaxY - minY)
    }
  }
}
