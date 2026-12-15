export type TreeRect = {
  left: number
  right: number
  top: number
  bottom: number
}

export type TreeNodeBoxes = {
  glyphBox: TreeRect
  labelBox: TreeRect
  countBox: TreeRect | null
  leftExtent: number
  rightExtent: number
}

export type TreeNodeVisualMeta = {
  shortLabel: string
  labelPlacement: 'right' | 'below'
  hasChildren: boolean
  isCollapsed: boolean
  hasVisibleChildren: boolean
  hiddenDescendantCount: number
  leftExtent: number
  rightExtent: number
}

export const TREE_NODE_HIT_RADIUS_PX = 13
export const TREE_LABEL_RIGHT_OFFSET_PX = 13
export const TREE_LABEL_STROKE_PAD_PX = 2
export const TREE_COUNT_RIGHT_OFFSET_PX = 12
const SINGLE_BRANCH_OFFSET_DX = 14
const ODD_SIBLING_NUDGE_DX = 8
const SIBLING_BOX_GAP_PX = 10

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

export function estimateTreeLabelTextWidthPx(shortLabel: string): number {
  let width = 0
  for (const char of shortLabel) {
    const code = char.codePointAt(0) ?? 0
    if (code > 0x2e7f || char === '…') {
      width += 12
    } else if (char === ' ') {
      width += 4
    } else {
      width += 7
    }
  }
  return Math.ceil(width)
}

export function estimateShortLabelWidthPx(shortLabel: string): number {
  return estimateTreeLabelTextWidthPx(shortLabel) + 12
}

export function computeTreeNodeBoxes(item: {
  x: number
  y: number
  shortLabel: string
  labelPlacement: 'right' | 'below'
  isCollapsed: boolean
  hiddenDescendantCount: number
}): TreeNodeBoxes {
  const { x, y, shortLabel, labelPlacement, isCollapsed, hiddenDescendantCount } = item
  const glyphBox: TreeRect = {
    left: x - TREE_NODE_HIT_RADIUS_PX,
    right: x + TREE_NODE_HIT_RADIUS_PX,
    top: y - TREE_NODE_HIT_RADIUS_PX,
    bottom: y + TREE_NODE_HIT_RADIUS_PX
  }
  const textWidth = estimateTreeLabelTextWidthPx(shortLabel)
  const labelBox: TreeRect =
    labelPlacement === 'right'
      ? {
          left: x + TREE_LABEL_RIGHT_OFFSET_PX - TREE_LABEL_STROKE_PAD_PX,
          right: x + TREE_LABEL_RIGHT_OFFSET_PX + textWidth + TREE_LABEL_STROKE_PAD_PX,
          top: y - 8,
          bottom: y + 8
        }
      : {
          left: x - Math.ceil(textWidth / 2) - TREE_LABEL_STROKE_PAD_PX,
          right: x + Math.ceil(textWidth / 2) + TREE_LABEL_STROKE_PAD_PX,
          top: y + 8,
          bottom: y + 24
        }
  const countBox: TreeRect | null =
    isCollapsed && hiddenDescendantCount > 0
      ? (() => {
          const countWidth = estimateTreeLabelTextWidthPx(`+${hiddenDescendantCount}`)
          return {
            left: x + TREE_COUNT_RIGHT_OFFSET_PX - TREE_LABEL_STROKE_PAD_PX,
            right: x + TREE_COUNT_RIGHT_OFFSET_PX + countWidth + TREE_LABEL_STROKE_PAD_PX,
            top: y - 8,
            bottom: y + 8
          }
        })()
      : null
  const minLeft = Math.min(glyphBox.left, labelBox.left, countBox ? countBox.left : glyphBox.left)
  const maxRight = Math.max(
    glyphBox.right,
    labelBox.right,
    countBox ? countBox.right : glyphBox.right
  )
  return {
    glyphBox,
    labelBox,
    countBox,
    leftExtent: Math.ceil(x - minLeft),
    rightExtent: Math.ceil(maxRight - x)
  }
}

type SubtreeLayout = {
  rootX: number
  positions: Map<string, { x: number; y: number; depth: number }>
  contour: Map<number, { minLeft: number; maxRight: number }>
  minLeafX: number
  maxLeafX: number
}

/** Contour-based multi-leaf placement guaranteeing zero glyph, label, or +N overlap at every depth. */
export function layoutMultiLeafTreeCoords(args: {
  rootId: string
  childrenById: ReadonlyMap<string, readonly string[]>
  collapsedIds: ReadonlySet<string>
  getVisualMeta: (id: string) => TreeNodeVisualMeta
  rootY: number
  levelDy: number
  scaleY: number
  preferredLeafStep: number
  viewportWidth: number
  padX: number
}): Map<string, { x: number; y: number; depth: number }> {
  const {
    rootId,
    childrenById,
    collapsedIds,
    getVisualMeta,
    rootY,
    levelDy,
    scaleY,
    preferredLeafStep,
    viewportWidth,
    padX
  } = args

  const layoutSubtree = (
    id: string,
    depth: number,
    siblingIndex: number,
    siblingCount: number
  ): SubtreeLayout => {
    const meta = getVisualMeta(id)
    const kids = childrenById.get(id) ?? []
    const stagger =
      depth > 0 && siblingCount >= 3 && siblingIndex > 0 && siblingIndex < siblingCount - 1 ? 10 : 0
    const y = Math.round(rootY + (depth * levelDy + stagger) * scaleY)

    if (!meta.hasVisibleChildren) {
      return {
        rootX: 0,
        positions: new Map([[id, { x: 0, y, depth }]]),
        contour: new Map([[depth, { minLeft: -meta.leftExtent, maxRight: meta.rightExtent }]]),
        minLeafX: 0,
        maxLeafX: 0
      }
    }

    const childLayouts = kids.map((childId, index) =>
      layoutSubtree(childId, depth + 1, index, kids.length)
    )
    const mergedPositions = new Map<string, { x: number; y: number; depth: number }>()
    const mergedContour = new Map<number, { minLeft: number; maxRight: number }>()
    const childRootXs: number[] = []
    let mergedMinLeafX = Number.POSITIVE_INFINITY
    let mergedMaxLeafX = Number.NEGATIVE_INFINITY

    for (let index = 0; index < childLayouts.length; index += 1) {
      const child = childLayouts[index]!
      let shift = 0
      if (index > 0) {
        shift = mergedMaxLeafX - child.minLeafX + preferredLeafStep
        for (const [levelDepth, childSpan] of child.contour) {
          const prevSpan = mergedContour.get(levelDepth)
          if (prevSpan) {
            shift = Math.max(shift, prevSpan.maxRight - childSpan.minLeft + SIBLING_BOX_GAP_PX)
          }
        }
        shift = Math.ceil(shift)
      }

      for (const [nodeId, point] of child.positions) {
        mergedPositions.set(nodeId, { x: point.x + shift, y: point.y, depth: point.depth })
      }
      for (const [levelDepth, span] of child.contour) {
        const shiftedMin = span.minLeft + shift
        const shiftedMax = span.maxRight + shift
        const existing = mergedContour.get(levelDepth)
        if (existing) {
          existing.minLeft = Math.min(existing.minLeft, shiftedMin)
          existing.maxRight = Math.max(existing.maxRight, shiftedMax)
        } else {
          mergedContour.set(levelDepth, { minLeft: shiftedMin, maxRight: shiftedMax })
        }
      }
      mergedMinLeafX = Math.min(mergedMinLeafX, child.minLeafX + shift)
      mergedMaxLeafX = Math.max(mergedMaxLeafX, child.maxLeafX + shift)
      childRootXs.push(child.rootX + shift)
    }

    let x = Math.round(((childRootXs[0] ?? 0) + (childRootXs.at(-1) ?? 0)) / 2)
    if (kids.length === 1) {
      const onlyChildX = childRootXs[0] ?? 0
      const dir =
        siblingCount > 1 && siblingIndex === 0
          ? 1
          : siblingCount > 1 && siblingIndex === siblingCount - 1
            ? -1
            : depth % 2 === 0
              ? -1
              : 1
      x = Math.round(onlyChildX + dir * SINGLE_BRANCH_OFFSET_DX)
    } else if (childRootXs.includes(x)) {
      x = Math.round(x + (depth % 2 === 0 ? -ODD_SIBLING_NUDGE_DX : ODD_SIBLING_NUDGE_DX))
    }

    mergedPositions.set(id, { x, y, depth })
    mergedContour.set(depth, { minLeft: x - meta.leftExtent, maxRight: x + meta.rightExtent })

    return {
      rootX: x,
      positions: mergedPositions,
      contour: mergedContour,
      minLeafX: mergedMinLeafX,
      maxLeafX: mergedMaxLeafX
    }
  }

  const fullTree = layoutSubtree(rootId, 0, 0, 1)
  let rawMinLeft = Number.POSITIVE_INFINITY
  let rawMaxRight = Number.NEGATIVE_INFINITY
  for (const span of fullTree.contour.values()) {
    rawMinLeft = Math.min(rawMinLeft, span.minLeft)
    rawMaxRight = Math.max(rawMaxRight, span.maxRight)
  }
  const offsetX =
    rawMaxRight - rawMinLeft <= viewportWidth - 24
      ? Math.round((viewportWidth - (rawMinLeft + rawMaxRight)) / 2)
      : Math.round(padX - rawMinLeft)

  const coords = new Map<string, { x: number; y: number; depth: number }>()
  const visitOrder = (id: string): void => {
    const point = fullTree.positions.get(id)
    if (!point) {
      return
    }
    coords.set(id, { x: point.x + offsetX, y: point.y, depth: point.depth })
    if (!collapsedIds.has(id)) {
      for (const childId of childrenById.get(id) ?? []) {
        visitOrder(childId)
      }
    }
  }
  visitOrder(rootId)
  return coords
}
