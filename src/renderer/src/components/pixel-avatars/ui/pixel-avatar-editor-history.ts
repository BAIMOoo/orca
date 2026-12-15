import type {
  CustomPixelAvatarItem,
  PixelGridSize,
  PixelMatrix,
  PixelSpriteEntry
} from './pixel-avatar-studio-contract'
import { ANIME_EDITOR_PALETTE, SOFT_PASTEL_BACKGROUNDS } from './pixel-import-quantize'
import {
  applyPastelBackground,
  cloneMatrix,
  createBlankMatrix,
  floodFillMatrix,
  matricesEqual,
  paintLineOnMatrix,
  paintPointOnMatrix,
  resizeMatrixNearest,
  spriteEntryToMatrix
} from './pixel-matrix-operations'

export type EditorTool = 'brush' | 'eraser' | 'fill' | 'eyedropper'

export type EditorOrigin =
  | { readonly kind: 'blank' }
  | { readonly kind: 'remix'; readonly sourcePresetId: string }
  | { readonly kind: 'custom'; readonly customId: string; readonly sourcePresetId?: string }

export type EditorSnapshot = {
  readonly gridSize: PixelGridSize
  readonly pixels: PixelMatrix
}

export type PixelEditorState = {
  readonly gridSize: PixelGridSize
  readonly pixels: PixelMatrix
  readonly past: readonly EditorSnapshot[]
  readonly future: readonly EditorSnapshot[]
  readonly artworkName: string
  readonly origin: EditorOrigin
  readonly tool: EditorTool
  readonly activeColor: string
  readonly mirrorHorizontal: boolean
  readonly showGrid: boolean
}

export const MAX_EDITOR_HISTORY = 50

export type PixelEditorAction =
  | {
      readonly type: 'paint'
      readonly x: number
      readonly y: number
      readonly fromX?: number
      readonly fromY?: number
      readonly erase?: boolean
      readonly pushHistory: boolean
    }
  | { readonly type: 'fill'; readonly x: number; readonly y: number }
  | { readonly type: 'pick_color'; readonly hex: string }
  | { readonly type: 'set_tool'; readonly tool: EditorTool }
  | { readonly type: 'set_color'; readonly hex: string }
  | { readonly type: 'toggle_mirror' }
  | { readonly type: 'toggle_grid' }
  | { readonly type: 'undo' }
  | { readonly type: 'redo' }
  | { readonly type: 'clear' }
  | { readonly type: 'fill_pastel_bg' }
  | {
      readonly type: 'resize_grid'
      readonly targetSize: PixelGridSize
      readonly resizer?: (pixels: PixelMatrix, targetSize: PixelGridSize) => PixelMatrix
    }
  | { readonly type: 'apply_imported_pixels'; readonly pixels: PixelMatrix }
  | { readonly type: 'set_name'; readonly name: string }
  | { readonly type: 'reset_blank'; readonly defaultName: string }
  | {
      readonly type: 'load_preset_remix'
      readonly preset: PixelSpriteEntry
      readonly remixName: string
    }
  | { readonly type: 'load_custom_item'; readonly item: CustomPixelAvatarItem }
  | { readonly type: 'mark_saved_custom'; readonly item: CustomPixelAvatarItem }

function pushSnapshot(
  past: readonly EditorSnapshot[],
  snapshot: EditorSnapshot
): readonly EditorSnapshot[] {
  const next = [...past, snapshot]
  return next.length > MAX_EDITOR_HISTORY ? next.slice(next.length - MAX_EDITOR_HISTORY) : next
}

function commitCanvasChange(
  state: PixelEditorState,
  nextPixels: PixelMatrix,
  nextGridSize: PixelGridSize = state.gridSize,
  recordHistory = true
): PixelEditorState {
  return {
    ...state,
    gridSize: nextGridSize,
    pixels: nextPixels,
    past: recordHistory
      ? pushSnapshot(state.past, { gridSize: state.gridSize, pixels: state.pixels })
      : state.past,
    future: recordHistory ? [] : state.future
  }
}

export function createInitialEditorState(options: {
  readonly defaultName: string
  readonly initialCustomItem?: CustomPixelAvatarItem | null
  readonly initialRemixPreset?: {
    readonly entry: PixelSpriteEntry
    readonly remixName: string
  } | null
}): PixelEditorState {
  const base: Omit<PixelEditorState, 'gridSize' | 'pixels' | 'artworkName' | 'origin'> = {
    past: [],
    future: [],
    tool: 'brush',
    activeColor: ANIME_EDITOR_PALETTE[0]?.hex ?? '#2b3040',
    mirrorHorizontal: false,
    showGrid: true
  }
  if (options.initialCustomItem) {
    return {
      ...base,
      gridSize: options.initialCustomItem.gridSize,
      pixels: cloneMatrix(options.initialCustomItem.pixels),
      artworkName: options.initialCustomItem.name,
      origin: {
        kind: 'custom',
        customId: options.initialCustomItem.id,
        sourcePresetId: options.initialCustomItem.sourcePresetId
      }
    }
  }
  if (options.initialRemixPreset) {
    return {
      ...base,
      gridSize: 12,
      pixels: spriteEntryToMatrix(options.initialRemixPreset.entry),
      artworkName: options.initialRemixPreset.remixName,
      origin: { kind: 'remix', sourcePresetId: options.initialRemixPreset.entry.id }
    }
  }
  return {
    ...base,
    gridSize: 12,
    pixels: createBlankMatrix(12, SOFT_PASTEL_BACKGROUNDS[0] ?? '#eef3fb'),
    artworkName: options.defaultName,
    origin: { kind: 'blank' }
  }
}

export function pixelEditorReducer(
  state: PixelEditorState,
  action: PixelEditorAction
): PixelEditorState {
  switch (action.type) {
    case 'paint': {
      const color = action.erase || state.tool === 'eraser' ? null : state.activeColor
      const updated =
        action.fromX !== undefined && action.fromY !== undefined
          ? paintLineOnMatrix(
              state.pixels,
              action.fromX,
              action.fromY,
              action.x,
              action.y,
              color,
              state.mirrorHorizontal
            )
          : paintPointOnMatrix(state.pixels, action.x, action.y, color, state.mirrorHorizontal)
      return updated === state.pixels
        ? state
        : commitCanvasChange(state, updated, state.gridSize, action.pushHistory)
    }
    case 'fill': {
      const updated = floodFillMatrix(
        state.pixels,
        action.x,
        action.y,
        state.activeColor,
        state.mirrorHorizontal
      )
      return updated === state.pixels ? state : commitCanvasChange(state, updated)
    }
    case 'pick_color':
      return { ...state, activeColor: action.hex, tool: 'brush' }
    case 'set_tool':
      return { ...state, tool: action.tool }
    case 'set_color':
      return { ...state, activeColor: action.hex }
    case 'toggle_mirror':
      return { ...state, mirrorHorizontal: !state.mirrorHorizontal }
    case 'toggle_grid':
      return { ...state, showGrid: !state.showGrid }
    case 'undo': {
      const previous = state.past.at(-1)
      if (!previous) {
        return state
      }
      return {
        ...state,
        gridSize: previous.gridSize,
        pixels: previous.pixels,
        past: state.past.slice(0, -1),
        future: [{ gridSize: state.gridSize, pixels: state.pixels }, ...state.future].slice(
          0,
          MAX_EDITOR_HISTORY
        )
      }
    }
    case 'redo': {
      const next = state.future[0]
      if (!next) {
        return state
      }
      return {
        ...state,
        gridSize: next.gridSize,
        pixels: next.pixels,
        past: pushSnapshot(state.past, { gridSize: state.gridSize, pixels: state.pixels }),
        future: state.future.slice(1)
      }
    }
    case 'clear': {
      const cleared = createBlankMatrix(state.gridSize, null)
      return matricesEqual(cleared, state.pixels) ? state : commitCanvasChange(state, cleared)
    }
    case 'fill_pastel_bg': {
      const filled = applyPastelBackground(state.pixels, SOFT_PASTEL_BACKGROUNDS)
      return matricesEqual(filled, state.pixels) ? state : commitCanvasChange(state, filled)
    }
    case 'resize_grid': {
      if (action.targetSize === state.gridSize) {
        return state
      }
      const resized = action.resizer
        ? action.resizer(state.pixels, action.targetSize)
        : resizeMatrixNearest(state.pixels, action.targetSize)
      return commitCanvasChange(state, resized, action.targetSize)
    }
    case 'apply_imported_pixels':
      return matricesEqual(action.pixels, state.pixels)
        ? state
        : commitCanvasChange(state, action.pixels)
    case 'set_name':
      return { ...state, artworkName: action.name }
    case 'reset_blank':
      return {
        ...state,
        gridSize: 12,
        pixels: createBlankMatrix(12, SOFT_PASTEL_BACKGROUNDS[0] ?? '#eef3fb'),
        past: [],
        future: [],
        artworkName: action.defaultName,
        origin: { kind: 'blank' }
      }
    case 'load_preset_remix':
      return {
        ...state,
        gridSize: 12,
        pixels: spriteEntryToMatrix(action.preset),
        past: [],
        future: [],
        artworkName: action.remixName,
        origin: { kind: 'remix', sourcePresetId: action.preset.id }
      }
    case 'load_custom_item':
      return {
        ...state,
        gridSize: action.item.gridSize,
        pixels: cloneMatrix(action.item.pixels),
        past: [],
        future: [],
        artworkName: action.item.name,
        origin: {
          kind: 'custom',
          customId: action.item.id,
          sourcePresetId: action.item.sourcePresetId
        }
      }
    case 'mark_saved_custom':
      return {
        ...state,
        artworkName: action.item.name,
        origin: {
          kind: 'custom',
          customId: action.item.id,
          sourcePresetId: action.item.sourcePresetId
        }
      }
  }
}
