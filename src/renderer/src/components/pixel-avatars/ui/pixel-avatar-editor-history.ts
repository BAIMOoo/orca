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
import {
  MAX_EDITOR_HISTORY,
  type EditorActiveStroke,
  type EditorOrigin,
  type EditorSnapshot,
  type PixelEditorAction,
  type PixelEditorState
} from './pixel-avatar-editor-types'

export * from './pixel-avatar-editor-types'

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
  recordHistory = true,
  snapshotPixels: PixelMatrix = state.pixels,
  activeStroke: EditorActiveStroke | null = null
): PixelEditorState {
  return {
    ...state,
    gridSize: nextGridSize,
    pixels: nextPixels,
    activeStroke,
    past: recordHistory
      ? pushSnapshot(state.past, { gridSize: state.gridSize, pixels: snapshotPixels })
      : state.past,
    future: recordHistory ? [] : state.future
  }
}

function withLoadedArtwork(
  state: Pick<PixelEditorState, 'tool' | 'activeColor' | 'mirrorHorizontal' | 'showGrid'>,
  gridSize: PixelGridSize,
  pixels: PixelMatrix,
  artworkName: string,
  origin: EditorOrigin
): PixelEditorState {
  return {
    ...state,
    gridSize,
    pixels,
    past: [],
    future: [],
    activeStroke: null,
    savedBaseline: { gridSize, pixels, artworkName },
    artworkName,
    origin
  }
}

export function isEditorDraftDirty(state: PixelEditorState): boolean {
  return (
    state.gridSize !== state.savedBaseline.gridSize ||
    state.artworkName.trim() !== state.savedBaseline.artworkName.trim() ||
    !matricesEqual(state.pixels, state.savedBaseline.pixels)
  )
}

export function createInitialEditorState(options: {
  readonly defaultName: string
  readonly initialCustomItem?: CustomPixelAvatarItem | null
  readonly initialRemixPreset?: {
    readonly entry: PixelSpriteEntry
    readonly remixName: string
  } | null
}): PixelEditorState {
  const toolDefaults = {
    tool: 'brush' as const,
    activeColor: ANIME_EDITOR_PALETTE[0]?.hex ?? '#2b3040',
    mirrorHorizontal: false,
    showGrid: true
  }
  if (options.initialCustomItem) {
    return withLoadedArtwork(
      toolDefaults,
      options.initialCustomItem.gridSize,
      cloneMatrix(options.initialCustomItem.pixels),
      options.initialCustomItem.name,
      {
        kind: 'custom',
        customId: options.initialCustomItem.id,
        sourcePresetId: options.initialCustomItem.sourcePresetId
      }
    )
  }
  if (options.initialRemixPreset) {
    return withLoadedArtwork(
      toolDefaults,
      12,
      spriteEntryToMatrix(options.initialRemixPreset.entry),
      options.initialRemixPreset.remixName,
      { kind: 'remix', sourcePresetId: options.initialRemixPreset.entry.id }
    )
  }
  return withLoadedArtwork(
    toolDefaults,
    12,
    createBlankMatrix(12, SOFT_PASTEL_BACKGROUNDS[0] ?? '#eef3fb'),
    options.defaultName,
    { kind: 'blank' }
  )
}

export function pixelEditorReducer(
  state: PixelEditorState,
  action: PixelEditorAction
): PixelEditorState {
  switch (action.type) {
    case 'paint': {
      // Ignore stray pointermove continuations after undo/redo/end_stroke terminated the stroke.
      if (!action.pushHistory && state.activeStroke === null) {
        return state
      }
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
      if (action.pushHistory) {
        return updated === state.pixels
          ? { ...state, activeStroke: { committed: false, startPixels: state.pixels } }
          : commitCanvasChange(state, updated, state.gridSize, true, state.pixels, {
              committed: true
            })
      }
      if (updated === state.pixels) {
        return state
      }
      if (state.activeStroke && !state.activeStroke.committed) {
        return commitCanvasChange(
          state,
          updated,
          state.gridSize,
          true,
          state.activeStroke.startPixels,
          { committed: true }
        )
      }
      return commitCanvasChange(state, updated, state.gridSize, false, state.pixels, {
        committed: true
      })
    }
    case 'end_stroke':
      return state.activeStroke === null ? state : { ...state, activeStroke: null }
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
      return { ...state, activeColor: action.hex, tool: 'brush', activeStroke: null }
    case 'set_tool':
      return { ...state, tool: action.tool, activeStroke: null }
    case 'set_color':
      return { ...state, activeColor: action.hex }
    case 'toggle_mirror':
      return { ...state, mirrorHorizontal: !state.mirrorHorizontal }
    case 'toggle_grid':
      return { ...state, showGrid: !state.showGrid }
    case 'undo': {
      const previous = state.past.at(-1)
      if (!previous) {
        return state.activeStroke === null ? state : { ...state, activeStroke: null }
      }
      return {
        ...state,
        gridSize: previous.gridSize,
        pixels: previous.pixels,
        activeStroke: null,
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
        return state.activeStroke === null ? state : { ...state, activeStroke: null }
      }
      return {
        ...state,
        gridSize: next.gridSize,
        pixels: next.pixels,
        activeStroke: null,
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
      return withLoadedArtwork(
        state,
        12,
        createBlankMatrix(12, SOFT_PASTEL_BACKGROUNDS[0] ?? '#eef3fb'),
        action.defaultName,
        { kind: 'blank' }
      )
    case 'load_preset_remix':
      return withLoadedArtwork(state, 12, spriteEntryToMatrix(action.preset), action.remixName, {
        kind: 'remix',
        sourcePresetId: action.preset.id
      })
    case 'load_custom_item':
      return withLoadedArtwork(
        state,
        action.item.gridSize,
        cloneMatrix(action.item.pixels),
        action.item.name,
        {
          kind: 'custom',
          customId: action.item.id,
          sourcePresetId: action.item.sourcePresetId
        }
      )
    case 'mark_saved_custom': {
      const savedPixels = cloneMatrix(action.item.pixels)
      return {
        ...state,
        artworkName: action.item.name,
        activeStroke: null,
        savedBaseline: {
          gridSize: action.item.gridSize,
          pixels: savedPixels,
          artworkName: action.item.name
        },
        origin: {
          kind: 'custom',
          customId: action.item.id,
          sourcePresetId: action.item.sourcePresetId
        }
      }
    }
  }
}
