import { expect, it } from 'vitest'
import {
  createInitialEditorState,
  isEditorDraftDirty,
  pixelEditorReducer
} from './pixel-avatar-editor-history'
import { createBlankMatrix } from './pixel-matrix-operations'

it('records an undo snapshot and clears redo when a drag starts on an unchanged cell (B8)', () => {
  let state = createInitialEditorState({ defaultName: 'Draft' })
  state = pixelEditorReducer(state, { type: 'set_color', hex: '#2b3040' })

  // Stroke 1: paint (1,1)
  state = pixelEditorReducer(state, { type: 'paint', x: 1, y: 1, pushHistory: true })
  state = pixelEditorReducer(state, { type: 'end_stroke' })
  expect(state.past).toHaveLength(1)

  // Stroke 2: start on same-color (1,1) (no change yet), then drag to (2,1) and (3,1)
  state = pixelEditorReducer(state, { type: 'paint', x: 1, y: 1, pushHistory: true })
  expect(state.past).toHaveLength(1)
  state = pixelEditorReducer(state, {
    type: 'paint',
    x: 2,
    y: 1,
    fromX: 1,
    fromY: 1,
    pushHistory: false
  })
  state = pixelEditorReducer(state, {
    type: 'paint',
    x: 3,
    y: 1,
    fromX: 2,
    fromY: 1,
    pushHistory: false
  })
  state = pixelEditorReducer(state, { type: 'end_stroke' })

  expect(state.past).toHaveLength(2)
  expect(state.pixels[1]?.[1]).toBe('#2b3040')
  expect(state.pixels[1]?.[2]).toBe('#2b3040')
  expect(state.pixels[1]?.[3]).toBe('#2b3040')

  // First undo reverts only Stroke 2 while keeping Stroke 1 intact
  state = pixelEditorReducer(state, { type: 'undo' })
  expect(state.pixels[1]?.[1]).toBe('#2b3040')
  expect(state.pixels[1]?.[2]).toBe('#eef3fb')
  expect(state.pixels[1]?.[3]).toBe('#eef3fb')
  expect(state.future).toHaveLength(1)

  // Erase drag starting on already-transparent cell clears redo branch once it changes a cell
  state = pixelEditorReducer(state, { type: 'paint', x: 0, y: 1, erase: true, pushHistory: true })
  state = pixelEditorReducer(state, { type: 'end_stroke' })
  state = pixelEditorReducer(state, { type: 'undo' })
  expect(state.future.length).toBeGreaterThan(0)

  state = pixelEditorReducer(state, { type: 'paint', x: 0, y: 0, erase: true, pushHistory: true })
  state = pixelEditorReducer(state, { type: 'end_stroke' })
  state = pixelEditorReducer(state, { type: 'paint', x: 0, y: 1, pushHistory: true })
  state = pixelEditorReducer(state, { type: 'end_stroke' })
  state = pixelEditorReducer(state, { type: 'undo' })
  expect(state.future).toHaveLength(1)

  // Start erasing at transparent (0,0), drag across to colored (1,1)
  state = pixelEditorReducer(state, { type: 'paint', x: 0, y: 0, erase: true, pushHistory: true })
  state = pixelEditorReducer(state, {
    type: 'paint',
    x: 1,
    y: 1,
    fromX: 0,
    fromY: 0,
    erase: true,
    pushHistory: false
  })
  state = pixelEditorReducer(state, { type: 'end_stroke' })

  expect(state.pixels[1]?.[1]).toBeNull()
  expect(state.future).toHaveLength(0)

  // Undo restores (1,1)
  state = pixelEditorReducer(state, { type: 'undo' })
  expect(state.pixels[1]?.[1]).toBe('#2b3040')
})

it('does not push history for a completely no-op drag stroke (B8)', () => {
  let state = createInitialEditorState({ defaultName: 'Draft' })
  state = pixelEditorReducer(state, { type: 'set_color', hex: '#eef3fb' })
  state = pixelEditorReducer(state, { type: 'paint', x: 0, y: 0, pushHistory: true })
  state = pixelEditorReducer(state, {
    type: 'paint',
    x: 2,
    y: 0,
    fromX: 0,
    fromY: 0,
    pushHistory: false
  })
  state = pixelEditorReducer(state, { type: 'end_stroke' })
  expect(state.past).toHaveLength(0)
  expect(isEditorDraftDirty(state)).toBe(false)
})

it('tracks unsaved dirty status across edits, undo, and saved custom baseline (B11/B12)', () => {
  const customItem = {
    id: 'custom-1',
    name: 'Star Cat',
    gridSize: 12 as const,
    pixels: createBlankMatrix(12, '#e4f4f2'),
    updatedAt: 1_765_800_000_000
  }
  let state = createInitialEditorState({ defaultName: 'Draft', initialCustomItem: customItem })
  expect(isEditorDraftDirty(state)).toBe(false)

  state = pixelEditorReducer(state, { type: 'paint', x: 0, y: 0, pushHistory: true })
  expect(isEditorDraftDirty(state)).toBe(true)

  state = pixelEditorReducer(state, { type: 'undo' })
  expect(isEditorDraftDirty(state)).toBe(false)

  state = pixelEditorReducer(state, { type: 'set_name', name: 'Star Cat Renamed' })
  expect(isEditorDraftDirty(state)).toBe(true)

  state = pixelEditorReducer(state, {
    type: 'mark_saved_custom',
    item: { ...customItem, name: 'Star Cat Renamed' }
  })
  expect(isEditorDraftDirty(state)).toBe(false)
})

it('terminates an active stroke on undo/redo so trailing moves cannot corrupt history (B16)', () => {
  let state = createInitialEditorState({ defaultName: 'Draft' })
  state = pixelEditorReducer(state, { type: 'set_color', hex: '#2b3040' })

  // Stroke 1: paint (0,0) and finish
  state = pixelEditorReducer(state, { type: 'paint', x: 0, y: 0, pushHistory: true })
  state = pixelEditorReducer(state, { type: 'end_stroke' })
  expect(state.past).toHaveLength(1)

  // Stroke 2 starts at (1,1), then undo fires before pointerup
  state = pixelEditorReducer(state, { type: 'paint', x: 1, y: 1, pushHistory: true })
  expect(state.past).toHaveLength(2)
  state = pixelEditorReducer(state, { type: 'undo' })
  expect(state.pixels[1]?.[1]).toBe('#eef3fb')
  expect(state.past).toHaveLength(1)
  expect(state.future).toHaveLength(1)

  // Trailing drag move after mid-stroke undo must be ignored completely
  const afterTrailingMove = pixelEditorReducer(state, {
    type: 'paint',
    x: 3,
    y: 1,
    fromX: 1,
    fromY: 1,
    pushHistory: false
  })
  expect(afterTrailingMove).toBe(state)
  expect(afterTrailingMove.pixels[1]?.[2]).toBe('#eef3fb')
  expect(afterTrailingMove.pixels[1]?.[3]).toBe('#eef3fb')
  expect(afterTrailingMove.future).toHaveLength(1)

  // Redo mid-stroke also terminates an uncommitted stroke and ignores trailing moves
  let redoState = pixelEditorReducer(afterTrailingMove, {
    type: 'paint',
    x: 0,
    y: 0,
    pushHistory: true
  })
  redoState = pixelEditorReducer(redoState, { type: 'redo' })
  expect(redoState.pixels[1]?.[1]).toBe('#2b3040')
  const afterRedoMove = pixelEditorReducer(redoState, {
    type: 'paint',
    x: 4,
    y: 1,
    fromX: 0,
    fromY: 0,
    pushHistory: false
  })
  expect(afterRedoMove).toBe(redoState)
})
