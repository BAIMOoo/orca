import {
  CHAT_MARGIN_SPAN_SCALE_Y,
  type ChatMarginSpanPreset,
  type ChatMarginTreeNode
} from './chat-margins-contracts'
import {
  buildTreeAdjacency,
  collectActiveTreePath,
  estimateShortLabelWidthPx,
  formatShortTreeLabel
} from './chat-margins-tree-viewport'

export {
  TREE_VIEWPORT_MIN_SCALE,
  computeCenteredTreePan,
  computePanToRevealNode,
  formatShortTreeLabel,
  type SessionTreeViewportPan
} from './chat-margins-tree-viewport'

export const TREE_LAYOUT_BASE_ROOT_Y = 46
export const TREE_LAYOUT_BASE_LEVEL_DY = 92
export const TREE_LAYOUT_MIN_COL_STEP = 68
export const TREE_LAYOUT_MAX_COL_STEP = 96
export const TREE_LAYOUT_PAD_X = 36
const SINGLE_CHAIN_STEP_DX = 24
const SINGLE_BRANCH_OFFSET_DX = 14
const ODD_SIBLING_NUDGE_DX = 8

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

  let maxLeafLabelWidthPx = TREE_LAYOUT_MIN_COL_STEP
  const countVisibleLeaves = (id: string): number => {
    const kids = childrenById.get(id) ?? []
    if (kids.length === 0 || collapsedIds.has(id)) {
      const node = byId.get(id)
      if (node) {
        maxLeafLabelWidthPx = Math.max(
          maxLeafLabelWidthPx,
          estimateShortLabelWidthPx(formatShortTreeLabel(node.label))
        )
      }
      return 1
    }
    return Math.max(
      1,
      kids.reduce((sum, childId) => sum + countVisibleLeaves(childId), 0)
    )
  }
  const totalLeaves = countVisibleLeaves(rootId)
  const usableWidth = Math.max(120, viewportWidth - TREE_LAYOUT_PAD_X * 2)
  const labelAwareMinStep = Math.max(
    TREE_LAYOUT_MIN_COL_STEP,
    Math.min(TREE_LAYOUT_MAX_COL_STEP, maxLeafLabelWidthPx)
  )
  const colStep =
    totalLeaves <= 1
      ? labelAwareMinStep
      : Math.max(
          labelAwareMinStep,
          Math.min(TREE_LAYOUT_MAX_COL_STEP, usableWidth / (totalLeaves - 1))
        )
  const treeWidth = totalLeaves <= 1 ? 0 : (totalLeaves - 1) * colStep
  const startX =
    totalLeaves <= 1
      ? Math.round(
          Math.min(Math.max(TREE_LAYOUT_PAD_X + 12, viewportWidth * 0.26), viewportWidth - 76)
        )
      : treeWidth <= usableWidth
        ? Math.round((viewportWidth - treeWidth) / 2)
        : TREE_LAYOUT_PAD_X

  const activePath = collectActiveTreePath(currentNodeId, parentById)
  const coords = new Map<string, { x: number; y: number; depth: number }>()

  if (totalLeaves <= 1) {
    // Pure single-child chain: gently step diagonally within safe margins so every edge is a drafting diagonal.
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
    let nextLeafIndex = 0
    const placeNode = (
      id: string,
      depth: number,
      siblingIndex: number,
      siblingCount: number
    ): number => {
      const kids = childrenById.get(id) ?? []
      const stagger =
        depth > 0 && siblingCount >= 3 && siblingIndex > 0 && siblingIndex < siblingCount - 1
          ? 10
          : 0
      const y = Math.round(rootY + (depth * TREE_LAYOUT_BASE_LEVEL_DY + stagger) * scaleY)
      if (kids.length === 0 || collapsedIds.has(id)) {
        const x = Math.round(startX + nextLeafIndex * colStep)
        nextLeafIndex += 1
        coords.set(id, { x, y, depth })
        return x
      }
      const childXs = kids.map((childId, index) =>
        placeNode(childId, depth + 1, index, kids.length)
      )
      let x = Math.round(((childXs[0] ?? startX) + (childXs.at(-1) ?? startX)) / 2)
      if (kids.length === 1) {
        const onlyChildX = childXs[0] ?? startX
        const dir =
          siblingCount > 1 && siblingIndex === 0
            ? 1
            : siblingCount > 1 && siblingIndex === siblingCount - 1
              ? -1
              : depth % 2 === 0
                ? -1
                : 1
        x = Math.round(onlyChildX + dir * SINGLE_BRANCH_OFFSET_DX)
      } else if (childXs.includes(x)) {
        x = Math.round(x + (depth % 2 === 0 ? -ODD_SIBLING_NUDGE_DX : ODD_SIBLING_NUDGE_DX))
      }
      coords.set(id, { x, y, depth })
      return x
    }
    placeNode(rootId, 0, 0, 1)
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
    const hasChildren = (childrenById.get(id)?.length ?? 0) > 0
    const isCollapsed = collapsedIds.has(id) && hasChildren
    const hasVisibleChildren = hasChildren && !isCollapsed
    const labelPlacement = hasVisibleChildren ? 'right' : 'below'
    const shortLabel = formatShortTreeLabel(node.label)
    const labelWidth = estimateShortLabelWidthPx(shortLabel)
    minX = Math.min(minX, point.x - (labelPlacement === 'below' ? Math.ceil(labelWidth / 2) : 24))
    maxX = Math.max(
      maxX,
      point.x + (labelPlacement === 'right' ? labelWidth + 16 : Math.ceil(labelWidth / 2))
    )
    minY = Math.min(minY, point.y - 20)
    maxY = Math.max(maxY, point.y + 42)
    positionedNodes.push({
      node,
      x: point.x,
      y: point.y,
      depth: point.depth,
      shortLabel,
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
