import { z } from 'zod'
import type { CanvasViewport } from '../../../../../shared/global-canvas/global-canvas-types'

export const GLOBAL_CANVAS_LAYOUT_STORAGE_KEY = 'orca.global-canvas.layout'
export const MAX_LAYOUT_KEYS = 6_000
export const MAX_LAYOUT_UNDO = 8
const MAX_LAYOUT_LENGTH = 4_000_000

const key = z.string().min(1).max(2_048)
const coordinate = z.number().min(-1e8).max(1e8)
const order = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const point = z.object({ x: coordinate, y: coordinate })
const viewport = z.object({
  panX: coordinate,
  panY: coordinate,
  zoom: z.number().positive().max(10)
})
const slot = z.object({ groupKey: key, slotOrder: order })
const mode = z.object({
  slots: z.record(key, slot),
  groupOrders: z.record(key, order),
  cardPositions: z.record(key, point),
  hostOffsets: z.record(key, point)
})

const layout = z.object({
  version: z.literal(1),
  viewport,
  groupingMode: z.enum(['host', 'project']),
  scope: z.enum(['active', '7d', 'with_settled']),
  modes: z.object({ host: mode, project: mode }),
  tray: z.array(key).max(MAX_LAYOUT_KEYS),
  undo: z
    .array(z.object({ groupingMode: z.enum(['host', 'project']), layout: mode }))
    .max(MAX_LAYOUT_UNDO)
})

export type CanvasPoint = z.infer<typeof point>
export type CanvasLayoutSlot = z.infer<typeof slot>
export type CanvasModeLayout = z.infer<typeof mode>
export type GlobalCanvasLayoutSnapshot = z.infer<typeof layout>

export function emptyCanvasModeLayout(): CanvasModeLayout {
  return { slots: {}, groupOrders: {}, cardPositions: {}, hostOffsets: {} }
}

export function emptyGlobalCanvasLayout(): GlobalCanvasLayoutSnapshot {
  return {
    version: 1,
    viewport: { panX: 0, panY: 0, zoom: 1 },
    groupingMode: 'host',
    scope: 'active',
    modes: { host: emptyCanvasModeLayout(), project: emptyCanvasModeLayout() },
    tray: [],
    undo: []
  }
}

export function validCanvasPoint(value: CanvasPoint): boolean {
  return point.safeParse(value).success
}

export function validCanvasViewport(value: CanvasViewport): boolean {
  return viewport.safeParse(value).success
}

export function validCanvasLayoutKey(value: string): boolean {
  return key.safeParse(value).success && value !== '__proto__'
}

export function decodeGlobalCanvasLayout(raw: string | null): GlobalCanvasLayoutSnapshot {
  if (raw && raw.length <= MAX_LAYOUT_LENGTH) {
    try {
      const result = layout.safeParse(JSON.parse(raw))
      if (result.success) {
        const modes = [
          ...Object.values(result.data.modes),
          ...result.data.undo.map((entry) => entry.layout)
        ]
        if (
          modes.every((entry) =>
            Object.values(entry).every((items) => Object.keys(items).length <= MAX_LAYOUT_KEYS)
          )
        ) {
          return result.data
        }
      }
    } catch {
      // A fresh layout can be rebuilt from the shared session projection.
    }
  }
  return emptyGlobalCanvasLayout()
}

export function encodeGlobalCanvasLayout(snapshot: GlobalCanvasLayoutSnapshot): string {
  const raw = JSON.stringify(snapshot)
  if (raw.length > MAX_LAYOUT_LENGTH) {
    throw new Error('Global Canvas layout storage limit exceeded.')
  }
  return raw
}
