import type { GlobalCanvasNoteColor } from './global-canvas-ui-types'

export const CANVAS_MIN_ZOOM = 0.3
export const CANVAS_MAX_ZOOM = 1.8
export const CANVAS_ZOOM_STEP = 1.18
export const CANVAS_OVERVIEW_LOD_THRESHOLD = 0.58

export const CANVAS_HUB_WIDTH = 256
export const CANVAS_HUB_HEIGHT = 126
export const CANVAS_CARD_DEFAULT_WIDTH = 256
export const CANVAS_CARD_DEFAULT_HEIGHT = 144
export const CANVAS_NOTE_MIN_WIDTH = 248
export const CANVAS_NOTE_DEFAULT_WIDTH = 256
export const CANVAS_NOTE_DEFAULT_HEIGHT = 118

export const CANVAS_COLUMN_GAP = 48
export const CANVAS_CARD_VERTICAL_GAP = 160
export const CANVAS_FIT_PADDING = 48
export const CANVAS_DRAG_THRESHOLD_PX = 4
export const CANVAS_HIGH_CONTEXT_THRESHOLD = 75
export const CANVAS_WHEEL_COMMIT_DEBOUNCE_MS = 140
export const CANVAS_FOCUS_MIN_ZOOM = 0.85
export const CANVAS_FOCUS_NARROW_MIN_ZOOM = 0.6
export const CANVAS_VIEWPORT_TRANSITION_MS = 220
export const CANVAS_PEEK_DRAWER_WIDTH = 320
export const CANVAS_OVERLAY_MARGIN = 12

export const CANVAS_NOTE_COLORS: readonly GlobalCanvasNoteColor[] = [
  'amber',
  'sage',
  'sky',
  'lavender',
  'neutral'
]
