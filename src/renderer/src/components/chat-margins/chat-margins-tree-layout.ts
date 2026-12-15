import {
  CHAT_MARGIN_SPAN_SCALE_Y,
  type ChatMarginSpanPreset,
  type ChatMarginTreeNode
} from './chat-margins-contracts'

export const TREE_LAYOUT_BASE_ROOT_Y = 46
export const TREE_LAYOUT_BASE_LEVEL_DY = 92
export const TREE_LAYOUT_MIN_COL_STEP = 68
export const TREE_LAYOUT_MAX_COL_STEP = 96
export const TREE_LAYOUT_PAD_X = 36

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

function buildAdjacency(nodes: readonly ChatMarginTreeNode[], preferredRootId: string) {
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

function collectActivePath(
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
  const { rootId, byId, childrenById, parentById } = buildAdjacency(nodes, preferredRootId)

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
  const colStep =
    totalLeaves <= 1
      ? TREE_LAYOUT_MIN_COL_STEP
      : Math.max(
          TREE_LAYOUT_MIN_COL_STEP,
          Math.min(TREE_LAYOUT_MAX_COL_STEP, usableWidth / (totalLeaves - 1))
        )
  const treeWidth = totalLeaves <= 1 ? 0 : (totalLeaves - 1) * colStep
  const startX =
    totalLeaves <= 1
      ? Math.round(Math.min(Math.max(72, viewportWidth * 0.3), viewportWidth - 64))
      : treeWidth <= usableWidth
        ? Math.round((viewportWidth - treeWidth) / 2)
        : TREE_LAYOUT_PAD_X

  const activePath = collectActivePath(currentNodeId, parentById)
  const coords = new Map<string, { x: number; y: number; depth: number }>()
  let nextLeafIndex = 0

  const placeNode = (
    id: string,
    depth: number,
    siblingIndex: number,
    siblingCount: number
  ): number => {
    const kids = childrenById.get(id) ?? []
    const stagger =
      depth > 0 && siblingCount >= 3 && siblingIndex > 0 && siblingIndex < siblingCount - 1 ? 10 : 0
    const y = Math.round(rootY + (depth * TREE_LAYOUT_BASE_LEVEL_DY + stagger) * scaleY)
    if (kids.length === 0 || collapsedIds.has(id)) {
      const x = Math.round(startX + nextLeafIndex * colStep)
      nextLeafIndex += 1
      coords.set(id, { x, y, depth })
      return x
    }
    const childXs = kids.map((childId, index) => placeNode(childId, depth + 1, index, kids.length))
    const x = Math.round(((childXs[0] ?? startX) + (childXs.at(-1) ?? startX)) / 2)
    coords.set(id, { x, y, depth })
    return x
  }
  placeNode(rootId, 0, 0, 1)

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
    const hasChildren = (childrenById.get(id)?.length ?? 0) > 0
    const isCollapsed = collapsedIds.has(id) && hasChildren
    const hasVisibleChildren = hasChildren && !isCollapsed
    const labelPlacement = hasVisibleChildren ? 'right' : 'below'
    minX = Math.min(minX, point.x - 44)
    maxX = Math.max(maxX, point.x + (labelPlacement === 'right' ? 92 : 48))
    minY = Math.min(minY, point.y - 20)
    maxY = Math.max(maxY, point.y + 42)
    positionedNodes.push({
      node,
      x: point.x,
      y: point.y,
      depth: point.depth,
      shortLabel: formatShortTreeLabel(node.label),
      labelPlacement,
      hasChildren,
      hasVisibleChildren,
      hiddenDescendantCount: isCollapsed ? (descendantCounts.get(id) ?? 0) : 0,
      isActive: id === currentNodeId,
      isOnActivePath: activePath.has(id),
      isCollapsed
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
