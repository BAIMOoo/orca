import type { ChatMarginTreeNode } from './chat-margins-contracts'
import type { PositionedTreeNode, SessionTreeLayoutResult } from './chat-margins-tree-layout'

export type SessionTreeCamera = {
  x: number
  y: number
  scale: number
}

export const TREE_CAMERA_MIN_SCALE = 0.25
export const TREE_CAMERA_MAX_SCALE = 2
export const TREE_SMART_INITIAL_FIT_THRESHOLD = 0.72
export const TREE_SMART_INITIAL_FOCUS_SCALE = 0.92
export const TREE_FOCUS_CURRENT_MIN_SCALE = 0.92

export function clampTreeCameraScale(scale: number): number {
  if (!Number.isFinite(scale)) {
    return 1
  }
  return Math.max(TREE_CAMERA_MIN_SCALE, Math.min(TREE_CAMERA_MAX_SCALE, scale))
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

/** Zooms strictly around viewport cursor coordinates so the world point under the pointer stays pinned. */
export function zoomTreeCameraAtPoint(
  camera: SessionTreeCamera,
  cursorX: number,
  cursorY: number,
  factor: number
): SessionTreeCamera {
  if (
    !Number.isFinite(factor) ||
    factor <= 0 ||
    camera.scale <= 0 ||
    !Number.isFinite(cursorX) ||
    !Number.isFinite(cursorY)
  ) {
    return camera
  }
  const nextScale = clampTreeCameraScale(camera.scale * factor)
  if (nextScale === camera.scale) {
    return camera
  }
  const worldX = (cursorX - camera.x) / camera.scale
  const worldY = (cursorY - camera.y) / camera.scale
  return {
    x: cursorX - worldX * nextScale,
    y: cursorY - worldY * nextScale,
    scale: nextScale
  }
}

export function computeFocusNodeCamera(
  layout: SessionTreeLayoutResult,
  nodeId: string,
  viewWidth: number,
  viewHeight: number,
  options?: { minScale?: number; currentScale?: number }
): SessionTreeCamera {
  if (layout.nodes.length === 0 || viewWidth <= 0 || viewHeight <= 0) {
    return { x: 0, y: 0, scale: 1 }
  }
  const target =
    layout.nodes.find((item) => item.node.id === nodeId) ??
    layout.nodes.find((item) => item.isActive) ??
    layout.nodes[0]!
  const minScale = options?.minScale ?? TREE_FOCUS_CURRENT_MIN_SCALE
  const baseScale = options?.currentScale !== undefined ? options.currentScale : minScale
  const scale = clampTreeCameraScale(Math.max(baseScale, minScale))
  const centerX = target.x + target.width / 2
  const centerY = target.y + target.height / 2
  const usableHeight = Math.max(120, viewHeight - 36)
  return {
    x: viewWidth / 2 - centerX * scale,
    y: usableHeight / 2 - centerY * scale,
    scale
  }
}

/** Fits visible cards in viewport; on huge trees with `smartInitial`, prefers readable focus around current node. */
export function computeFitTreeCamera(
  layout: SessionTreeLayoutResult,
  viewWidth: number,
  viewHeight: number,
  options?: { smartInitial?: boolean }
): SessionTreeCamera {
  if (layout.nodes.length === 0 || viewWidth <= 0 || viewHeight <= 0) {
    return { x: 0, y: 0, scale: 1 }
  }
  const padX = 28
  const padTop = 24
  const padBottom = 56
  const usableW = Math.max(80, viewWidth - padX * 2)
  const usableH = Math.max(80, viewHeight - padTop - padBottom)
  const { minX, minY, maxX, maxY } = layout.bounds
  const bw = Math.max(1, maxX - minX)
  const bh = Math.max(1, maxY - minY)
  const rawFitScale = Math.min(usableW / bw, usableH / bh, 1)

  if (options?.smartInitial && rawFitScale < TREE_SMART_INITIAL_FIT_THRESHOLD) {
    return computeFocusNodeCamera(layout, layout.currentNodeId, viewWidth, viewHeight, {
      minScale: TREE_SMART_INITIAL_FOCUS_SCALE
    })
  }

  const scale = clampTreeCameraScale(rawFitScale)
  return {
    x: (viewWidth - bw * scale) / 2 - minX * scale,
    y: padTop + (usableH - bh * scale) / 2 - minY * scale,
    scale
  }
}

/** Minimally shifts camera so a keyboard-focused card sits comfortably inside the visible viewport. */
export function computePanToRevealNode(
  item: PositionedTreeNode,
  camera: SessionTreeCamera,
  viewWidth: number,
  viewHeight: number
): SessionTreeCamera {
  if (viewWidth <= 0 || viewHeight <= 0) {
    return camera
  }
  const pad = 16
  const padBottom = 54
  const left = item.x * camera.scale + camera.x
  const right = (item.x + item.width) * camera.scale + camera.x
  const top = item.y * camera.scale + camera.y
  const bottom = (item.y + item.height) * camera.scale + camera.y

  let nextX = camera.x
  let nextY = camera.y
  if (left < pad) {
    nextX += pad - left
  } else if (right > viewWidth - pad) {
    nextX -= right - (viewWidth - pad)
  }
  if (top < pad) {
    nextY += pad - top
  } else if (bottom > viewHeight - padBottom) {
    nextY -= bottom - (viewHeight - padBottom)
  }
  return nextX === camera.x && nextY === camera.y ? camera : { ...camera, x: nextX, y: nextY }
}
