import type { ChatMarginTreeLayoutDir, ChatMarginTreeNode } from './chat-margins-contracts'
import { buildTreeAdjacency, collectActiveTreePath } from './chat-margins-tree-viewport'

export {
  TREE_CAMERA_MAX_SCALE,
  TREE_CAMERA_MIN_SCALE,
  TREE_FIT_MAX_SCALE,
  TREE_FIT_MIN_SCALE,
  TREE_FOCUS_CURRENT_MIN_SCALE,
  TREE_SMART_INITIAL_FIT_THRESHOLD,
  TREE_SMART_INITIAL_FOCUS_SCALE,
  buildTreeAdjacency,
  clampTreeCameraScale,
  collectActiveTreePath,
  computeFitTreeCamera,
  computeFocusNodeCamera,
  computePanToRevealNode,
  parseCssTransformCamera,
  readLiveTreeWorldCamera,
  zoomTreeCameraAtPoint,
  type SessionTreeCamera
} from './chat-margins-tree-viewport'

export const TREE_CARD_WIDTH_PX = 204
export const TREE_CARD_HEIGHT_PX = 68
export const TREE_HORIZONTAL_SIBLING_GAP_PX = 16
export const TREE_HORIZONTAL_LEVEL_GAP_PX = 64
export const TREE_VERTICAL_SIBLING_GAP_PX = 24
export const TREE_VERTICAL_LEVEL_GAP_PX = 56

export type PositionedTreeNode = {
  node: ChatMarginTreeNode
  parentId: string | null
  x: number
  y: number
  width: number
  height: number
  depth: number
  hasChildren: boolean
  hasVisibleChildren: boolean
  isCollapsed: boolean
  hiddenDescendantCount: number
  isActive: boolean
  isOnActivePath: boolean
}

export type PositionedTreeEdge = {
  id: string
  parentId: string
  childId: string
  x1: number
  y1: number
  x2: number
  y2: number
  pathD: string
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
  direction: ChatMarginTreeLayoutDir
  rootId: string | null
  currentNodeId: string
  nodes: PositionedTreeNode[]
  edges: PositionedTreeEdge[]
  byId: ReadonlyMap<string, ChatMarginTreeNode>
  parentById: ReadonlyMap<string, string | null>
  childrenById: ReadonlyMap<string, readonly string[]>
  collapsibleIds: string[]
  bounds: SessionTreeLayoutBounds
}

function buildEdgePath(
  direction: ChatMarginTreeLayoutDir,
  from: { x: number; y: number; width: number; height: number },
  to: { x: number; y: number; width: number; height: number }
): { x1: number; y1: number; x2: number; y2: number; pathD: string } {
  if (direction === 'vertical') {
    const x1 = from.x + from.width / 2
    const y1 = from.y + from.height
    const x2 = to.x + to.width / 2
    const y2 = to.y
    const midY = (y1 + y2) / 2
    return {
      x1,
      y1,
      x2,
      y2,
      pathD: `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`
    }
  }
  const x1 = from.x + from.width
  const y1 = from.y + from.height / 2
  const x2 = to.x
  const y2 = to.y + to.height / 2
  const midX = (x1 + x2) / 2
  return {
    x1,
    y1,
    x2,
    y2,
    pathD: `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`
  }
}

export function computeSessionTreeLayout(input: {
  nodes: readonly ChatMarginTreeNode[]
  rootId: string
  currentNodeId: string
  direction?: ChatMarginTreeLayoutDir
  collapsedIds: ReadonlySet<string>
}): SessionTreeLayoutResult {
  const direction: ChatMarginTreeLayoutDir = input.direction ?? 'horizontal'
  const { rootId, byId, childrenById, parentById } = buildTreeAdjacency(input.nodes, input.rootId)

  if (!rootId) {
    return {
      direction,
      rootId: null,
      currentNodeId: input.currentNodeId,
      nodes: [],
      edges: [],
      byId,
      parentById,
      childrenById,
      collapsibleIds: [],
      bounds: { minX: 0, maxX: 0, minY: 0, maxY: 0, width: 0, height: 0 }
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

  const activePath = collectActiveTreePath(input.currentNodeId, parentById)
  const isVertical = direction === 'vertical'
  const spanUnit = isVertical
    ? TREE_CARD_WIDTH_PX + TREE_VERTICAL_SIBLING_GAP_PX
    : TREE_CARD_HEIGHT_PX + TREE_HORIZONTAL_SIBLING_GAP_PX
  const depthUnit = isVertical
    ? TREE_CARD_HEIGHT_PX + TREE_VERTICAL_LEVEL_GAP_PX
    : TREE_CARD_WIDTH_PX + TREE_HORIZONTAL_LEVEL_GAP_PX

  const positionedNodes: PositionedTreeNode[] = []
  const positionedById = new Map<string, PositionedTreeNode>()
  const edgePairs: { parentId: string; childId: string }[] = []
  let leafCursor = 0

  const walk = (id: string, depth: number): number => {
    const node = byId.get(id)!
    const allKids = childrenById.get(id) ?? []
    const hasChildren = allKids.length > 0
    const isCollapsed = hasChildren && input.collapsedIds.has(id)
    const visibleKids = isCollapsed ? [] : allKids

    let primaryCoord: number
    if (visibleKids.length === 0) {
      primaryCoord = leafCursor * spanUnit
      leafCursor += 1
    } else {
      const childCoords: number[] = []
      for (const childId of visibleKids) {
        edgePairs.push({ parentId: id, childId })
        childCoords.push(walk(childId, depth + 1))
      }
      primaryCoord = ((childCoords[0] ?? 0) + (childCoords.at(-1) ?? 0)) / 2
    }

    const depthCoord = depth * depthUnit
    const x = Math.round(isVertical ? primaryCoord : depthCoord)
    const y = Math.round(isVertical ? depthCoord : primaryCoord)
    const item: PositionedTreeNode = {
      node,
      parentId: parentById.get(id) ?? null,
      x,
      y,
      width: TREE_CARD_WIDTH_PX,
      height: TREE_CARD_HEIGHT_PX,
      depth,
      hasChildren,
      hasVisibleChildren: visibleKids.length > 0,
      isCollapsed,
      hiddenDescendantCount: isCollapsed ? (descendantCounts.get(id) ?? 0) : 0,
      isActive: id === input.currentNodeId,
      isOnActivePath: activePath.has(id)
    }
    positionedNodes.push(item)
    positionedById.set(id, item)
    return primaryCoord
  }

  walk(rootId, 0)

  const edges: PositionedTreeEdge[] = []
  for (const pair of edgePairs) {
    const parentItem = positionedById.get(pair.parentId)
    const childItem = positionedById.get(pair.childId)
    if (!parentItem || !childItem) {
      continue
    }
    const geometry = buildEdgePath(direction, parentItem, childItem)
    edges.push({
      id: `${pair.parentId}->${pair.childId}`,
      parentId: pair.parentId,
      childId: pair.childId,
      ...geometry,
      isHighlighted: activePath.has(pair.parentId) && activePath.has(pair.childId)
    })
  }

  let minX = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const item of positionedNodes) {
    minX = Math.min(minX, item.x)
    maxX = Math.max(maxX, item.x + item.width)
    minY = Math.min(minY, item.y)
    maxY = Math.max(maxY, item.y + item.height)
  }

  return {
    direction,
    rootId,
    currentNodeId: input.currentNodeId,
    nodes: positionedNodes,
    edges,
    byId,
    parentById,
    childrenById,
    collapsibleIds,
    bounds: Number.isFinite(minX)
      ? { minX, maxX, minY, maxY, width: maxX - minX, height: maxY - minY }
      : { minX: 0, maxX: 0, minY: 0, maxY: 0, width: 0, height: 0 }
  }
}

/** Collects non-ancestor parent IDs to fold side branches while keeping the current lineage path intact. */
export function computeSideBranchCollapseIds(
  layout: Pick<SessionTreeLayoutResult, 'collapsibleIds' | 'parentById'>,
  currentNodeId: string
): Set<string> {
  const ancestors = collectActiveTreePath(currentNodeId, layout.parentById)
  const toFold = new Set<string>()
  for (const id of layout.collapsibleIds) {
    if (!ancestors.has(id)) {
      toFold.add(id)
    }
  }
  return toFold
}

/** Returns a new collapsed set with all strict ancestors of `targetNodeId` expanded, or null if none were collapsed. */
export function expandAncestorsInCollapsedSet(
  collapsedIds: ReadonlySet<string>,
  parentById: ReadonlyMap<string, string | null>,
  targetNodeId: string
): Set<string> | null {
  const ancestors = collectActiveTreePath(targetNodeId, parentById)
  let changed = false
  for (const id of ancestors) {
    if (id !== targetNodeId && collapsedIds.has(id)) {
      changed = true
      break
    }
  }
  if (!changed) {
    return null
  }
  const next = new Set(collapsedIds)
  for (const id of ancestors) {
    if (id !== targetNodeId) {
      next.delete(id)
    }
  }
  return next
}

export function createFallbackPositionedTreeNode(
  node: ChatMarginTreeNode,
  currentNodeId: string
): PositionedTreeNode {
  return {
    node,
    parentId: node.parentId,
    x: 0,
    y: 0,
    width: TREE_CARD_WIDTH_PX,
    height: TREE_CARD_HEIGHT_PX,
    depth: 0,
    hasChildren: false,
    hasVisibleChildren: false,
    isCollapsed: false,
    hiddenDescendantCount: 0,
    isActive: node.id === currentNodeId,
    isOnActivePath: true
  }
}
