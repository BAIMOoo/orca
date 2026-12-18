// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useReducer } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { PixelGridSize, PixelMatrix } from './pixel-avatar-studio-contract'
import { EN_PIXEL_AVATAR_STUDIO_LABELS } from './pixel-avatar-studio-labels'
import { createInitialEditorState, pixelEditorReducer } from './pixel-avatar-editor-history'
import { PixelAvatarEditorTab } from './PixelAvatarEditorTab'

afterEach(() => {
  cleanup()
})

function EditorHarness({
  onResizePixels
}: {
  readonly onResizePixels?: (pixels: PixelMatrix, targetSize: PixelGridSize) => PixelMatrix
}): React.JSX.Element {
  const [state, dispatch] = useReducer(pixelEditorReducer, undefined, () =>
    createInitialEditorState({
      defaultName: EN_PIXEL_AVATAR_STUDIO_LABELS.editorDefaultArtworkName
    })
  )

  return (
    <TooltipProvider>
      <button type="button" data-testid="outside-close-button">
        Close
      </button>
      <PixelAvatarEditorTab
        state={state}
        dispatch={dispatch}
        allPresets={[]}
        isBotReadOnlyOrOffline={false}
        isBusy={false}
        locale="en"
        labels={EN_PIXEL_AVATAR_STUDIO_LABELS}
        writeError={null}
        applyError={null}
        statusMessage={null}
        onResizePixels={onResizePixels}
        onSaveCreateOnly={() => {}}
        onSaveAndApply={async () => {}}
        onSaveOverwrite={() => {}}
        onSaveAsNew={() => {}}
        onApplyCustom={async () => {}}
        onExportPng={() => {}}
        onExportFailedDraftJson={() => {}}
      />
    </TooltipProvider>
  )
}

it('mirror-stroke-and-undo', () => {
  render(<EditorHarness />)

  const cellLeft = screen.getByTestId('pixel-cell-2-3')
  const cellRight = screen.getByTestId('pixel-cell-9-3')
  expect(cellLeft.getAttribute('data-color')).toBe('#eef3fb')
  expect(cellRight.getAttribute('data-color')).toBe('#eef3fb')

  fireEvent.click(screen.getByTestId('editor-toggle-mirror'))
  expect(screen.getByTestId('mirror-symmetry-axis')).toBeTruthy()

  fireEvent.pointerDown(cellLeft, { button: 0, buttons: 1 })
  fireEvent.pointerUp(window)

  expect(cellLeft.getAttribute('data-color')).toBe('#2b3040')
  expect(cellRight.getAttribute('data-color')).toBe('#2b3040')

  fireEvent.click(screen.getByTestId('editor-action-undo'))

  expect(cellLeft.getAttribute('data-color')).toBe('#eef3fb')
  expect(cellRight.getAttribute('data-color')).toBe('#eef3fb')

  fireEvent.click(screen.getByTestId('editor-action-redo'))

  expect(cellLeft.getAttribute('data-color')).toBe('#2b3040')
  expect(cellRight.getAttribute('data-color')).toBe('#2b3040')
})

it('supports drag brush stroke, right-click erase, flood fill, eyedropper, and grid resize with undo', () => {
  const resizeSpy = vi.fn((pixels: PixelMatrix, targetSize: PixelGridSize): PixelMatrix =>
    Array.from({ length: targetSize }, (_, y) =>
      Array.from(
        { length: targetSize },
        (_, x) => pixels[Math.min(pixels.length - 1, y)]?.[Math.min(pixels.length - 1, x)] ?? null
      )
    )
  )

  render(<EditorHarness onResizePixels={resizeSpy} />)

  const canvas = screen.getByRole('grid', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.editorCanvasAria })
  Object.defineProperty(canvas, 'getBoundingClientRect', {
    value: () => ({
      left: 0,
      top: 0,
      width: 240,
      height: 240,
      right: 240,
      bottom: 240,
      x: 0,
      y: 0,
      toJSON: () => ({})
    }),
    configurable: true
  })

  // Pick a distinct swatch color and drag paint from (1,1) to (3,1) via board pointermove
  fireEvent.click(screen.getByRole('button', { name: '#d44c59' }))
  fireEvent.pointerDown(screen.getByTestId('pixel-cell-1-1'), {
    button: 0,
    buttons: 1,
    pointerId: 1,
    clientX: 30,
    clientY: 30
  })
  fireEvent.pointerMove(canvas, {
    buttons: 1,
    pointerId: 1,
    clientX: 70,
    clientY: 30
  })
  fireEvent.pointerUp(window, { pointerId: 1 })

  expect(screen.getByTestId('pixel-cell-1-1').getAttribute('data-color')).toBe('#d44c59')
  expect(screen.getByTestId('pixel-cell-2-1').getAttribute('data-color')).toBe('#d44c59')
  expect(screen.getByTestId('pixel-cell-3-1').getAttribute('data-color')).toBe('#d44c59')

  // Right-click quick erase clears (2,1) without changing tool
  fireEvent.pointerDown(screen.getByTestId('pixel-cell-2-1'), { button: 2, buttons: 2 })
  fireEvent.pointerUp(window)
  expect(screen.getByTestId('pixel-cell-2-1').getAttribute('data-color')).toBe('')

  // Eyedropper picks color from (1,1) and auto-switches back to brush
  fireEvent.click(screen.getByRole('button', { name: '#3ec2b2' }))
  fireEvent.click(screen.getByTestId('editor-tool-eyedropper'))
  fireEvent.pointerDown(screen.getByTestId('pixel-cell-1-1'), { button: 0, buttons: 1 })
  expect(screen.getByTestId('editor-tool-brush').getAttribute('aria-pressed')).toBe('true')

  // Paint (0,0) using picked #d44c59 via bucket fill on connected background
  fireEvent.click(screen.getByTestId('editor-tool-fill'))
  fireEvent.pointerDown(screen.getByTestId('pixel-cell-0-0'), { button: 0, buttons: 1 })
  expect(screen.getByTestId('pixel-cell-0-0').getAttribute('data-color')).toBe('#d44c59')
  expect(screen.getByTestId('pixel-cell-11-11').getAttribute('data-color')).toBe('#d44c59')

  // Resize from 12x12 to 16x16 via adapter resizer and undo back to 12x12
  fireEvent.click(screen.getByTestId('editor-grid-16'))
  expect(resizeSpy).toHaveBeenCalledTimes(1)
  expect(screen.getByTestId('pixel-cell-15-15')).toBeTruthy()

  fireEvent.click(screen.getByTestId('editor-action-undo'))
  expect(screen.queryByTestId('pixel-cell-15-15')).toBeNull()
})

it('handles single-key shortcuts on canvas and ignores them on external controls or text inputs (B1)', () => {
  render(<EditorHarness />)

  const outsideButton = screen.getByTestId('outside-close-button')
  outsideButton.focus()
  fireEvent.keyDown(outsideButton, { key: 'e' })
  fireEvent.keyDown(outsideButton, { key: 'm' })
  expect(screen.getByTestId('editor-tool-eraser').getAttribute('aria-pressed')).toBe('false')
  expect(screen.getByTestId('editor-toggle-mirror').getAttribute('aria-pressed')).toBe('false')

  const canvas = screen.getByRole('grid', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.editorCanvasAria })
  canvas.focus()
  fireEvent.keyDown(canvas, { key: 'e' })
  expect(screen.getByTestId('editor-tool-eraser').getAttribute('aria-pressed')).toBe('true')

  fireEvent.keyDown(canvas, { key: 'm' })
  expect(screen.getByTestId('editor-toggle-mirror').getAttribute('aria-pressed')).toBe('true')

  const nameInput = screen.getByLabelText(EN_PIXEL_AVATAR_STUDIO_LABELS.editorArtworkNameField)
  nameInput.focus()
  fireEvent.keyDown(nameInput, { key: 'b' })
  fireEvent.keyDown(nameInput, { key: 'm' })

  expect(screen.getByTestId('editor-tool-eraser').getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByTestId('editor-toggle-mirror').getAttribute('aria-pressed')).toBe('true')
})

it('exposes ARIA gridcell semantics, live announcements, and dual-tone focus ring for keyboard navigation (B2/B3)', () => {
  render(<EditorHarness />)

  const canvas = screen.getByRole('grid', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.editorCanvasAria })
  const liveStatus = screen.getByTestId('pixel-canvas-live-status')
  expect(liveStatus.getAttribute('aria-live')).toBe('polite')

  canvas.focus()
  fireEvent.focus(canvas)
  const cell00 = screen.getByTestId('pixel-cell-0-0')
  expect(cell00.getAttribute('role')).toBe('gridcell')
  expect(canvas.getAttribute('aria-activedescendant')).toBe(cell00.id)
  expect(liveStatus.textContent).toContain('Row 1, Column 1, #eef3fb')

  // Dual-tone high-contrast focus ring overlay (black + white bands, not low-contrast ring-ring)
  const focusRing = screen.getByTestId('pixel-cell-focus-ring')
  expect(focusRing.className).toContain('ring-brand-mark-foreground')
  expect(focusRing.className).toContain('after:ring-brand-mark')

  fireEvent.keyDown(canvas, { key: 'ArrowRight' })
  fireEvent.keyDown(canvas, { key: 'ArrowDown' })
  const cell11 = screen.getByTestId('pixel-cell-1-1')
  expect(canvas.getAttribute('aria-activedescendant')).toBe(cell11.id)
  expect(cell11.getAttribute('aria-selected')).toBe('true')
  expect(liveStatus.textContent).toContain('Row 2, Column 2, #eef3fb')

  fireEvent.keyDown(canvas, { key: ' ' })
  expect(cell11.getAttribute('data-color')).toBe('#2b3040')
  expect(cell11.getAttribute('aria-label')).toContain('Row 2, Column 2, #2b3040')
  expect(liveStatus.textContent).toContain('Row 2, Column 2, #2b3040')

  // Eyedropper keyboard pick announces picked hex color
  fireEvent.keyDown(canvas, { key: 'i' })
  fireEvent.keyDown(canvas, { key: ' ' })
  expect(liveStatus.textContent).toContain('#2b3040')

  fireEvent.keyDown(canvas, { key: 'Delete' })
  expect(cell11.getAttribute('data-color')).toBe('')
  expect(cell11.getAttribute('aria-label')).toContain('transparent')
  expect(liveStatus.textContent).toContain('Row 2, Column 2, transparent')
})

it('draws continuous touch/pen strokes via board pointermove hit-testing and pointer capture (B9/B8/B4)', () => {
  render(<EditorHarness />)

  // B4: responsive auto-fill palette grid (no fixed 12-col overflow on narrow viewports)
  const paletteGrid = screen.getByTestId('editor-palette-grid')
  expect(paletteGrid.className).not.toContain('grid-cols-12')
  expect(paletteGrid.className).toContain('auto-fill')

  const canvas = screen.getByRole('grid', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.editorCanvasAria })
  const captureSpy = vi.fn()
  Object.defineProperty(canvas, 'setPointerCapture', { value: captureSpy, configurable: true })
  Object.defineProperty(canvas, 'getBoundingClientRect', {
    value: () => ({
      left: 0,
      top: 0,
      width: 240,
      height: 240,
      right: 240,
      bottom: 240,
      x: 0,
      y: 0,
      toJSON: () => ({})
    }),
    configurable: true
  })

  // Stroke 1: single pixel at (1,2)
  fireEvent.click(screen.getByRole('button', { name: '#d44c59' }))
  const startCell = screen.getByTestId('pixel-cell-1-2')
  fireEvent.pointerDown(startCell, {
    button: 0,
    buttons: 1,
    pointerId: 7,
    pointerType: 'touch',
    clientX: 30,
    clientY: 50
  })
  fireEvent.pointerUp(canvas, { pointerId: 7, pointerType: 'touch' })
  expect(captureSpy).toHaveBeenCalledWith(7)
  expect(startCell.getAttribute('data-color')).toBe('#d44c59')

  // Stroke 2 (B8 + B9): touch drag starting on same-color (1,2) and sliding across to (4,2)
  // without dispatching pointerEnter on intermediate cells (implicit touch capture)
  fireEvent.pointerDown(startCell, {
    button: 0,
    buttons: 1,
    pointerId: 8,
    pointerType: 'pen',
    clientX: 30,
    clientY: 50
  })
  fireEvent.pointerMove(startCell, {
    buttons: 1,
    pointerId: 8,
    pointerType: 'pen',
    clientX: 90,
    clientY: 50
  })
  fireEvent.pointerUp(canvas, { pointerId: 8, pointerType: 'pen' })

  expect(screen.getByTestId('pixel-cell-2-2').getAttribute('data-color')).toBe('#d44c59')
  expect(screen.getByTestId('pixel-cell-3-2').getAttribute('data-color')).toBe('#d44c59')
  expect(screen.getByTestId('pixel-cell-4-2').getAttribute('data-color')).toBe('#d44c59')

  // Undo reverts Stroke 2 independently while Stroke 1's (1,2) stays painted
  fireEvent.click(screen.getByTestId('editor-action-undo'))
  expect(screen.getByTestId('pixel-cell-1-2').getAttribute('data-color')).toBe('#d44c59')
  expect(screen.getByTestId('pixel-cell-2-2').getAttribute('data-color')).toBe('#eef3fb')
  expect(screen.getByTestId('pixel-cell-4-2').getAttribute('data-color')).toBe('#eef3fb')
})

it('restores dual-tone keyboard cell cursor on Tab re-entry after two canvas clicks (B3)', () => {
  render(<EditorHarness />)

  const canvas = screen.getByRole('grid', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.editorCanvasAria })
  const outsideButton = screen.getByTestId('outside-close-button')

  // First click focuses the board via pointer (suppresses keyboard cell ring)
  fireEvent.pointerDown(screen.getByTestId('pixel-cell-0-0'), { button: 0, buttons: 1 })
  fireEvent.pointerUp(window)
  expect(document.activeElement).toBe(canvas)
  expect(screen.queryByTestId('pixel-cell-focus-ring')).toBeNull()

  // Second click while already focused must not leak pointerFocusRef into the next keyboard focus
  fireEvent.pointerDown(screen.getByTestId('pixel-cell-2-3'), { button: 0, buttons: 1 })
  fireEvent.pointerUp(window)
  expect(screen.queryByTestId('pixel-cell-focus-ring')).toBeNull()

  // Tab away and Tab back to canvas -> dual-tone focus ring appears immediately on (2,3)
  fireEvent.blur(canvas)
  outsideButton.focus()
  canvas.focus()
  fireEvent.focus(canvas)

  expect(screen.getByTestId('pixel-cell-focus-ring')).toBeTruthy()
  expect(screen.getByTestId('pixel-cell-2-3').getAttribute('data-keyboard-focused')).toBe('true')
})

it('ignores second pointers and terminates an active drag stroke on mid-drag Ctrl+Z (B16)', () => {
  render(<EditorHarness />)

  const canvas = screen.getByRole('grid', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.editorCanvasAria })
  Object.defineProperty(canvas, 'getBoundingClientRect', {
    value: () => ({
      left: 0,
      top: 0,
      width: 240,
      height: 240,
      right: 240,
      bottom: 240,
      x: 0,
      y: 0,
      toJSON: () => ({})
    }),
    configurable: true
  })

  // Stroke 1: paint (0,0)
  fireEvent.click(screen.getByRole('button', { name: '#d44c59' }))
  fireEvent.pointerDown(screen.getByTestId('pixel-cell-0-0'), {
    button: 0,
    buttons: 1,
    pointerId: 1,
    pointerType: 'pen',
    clientX: 10,
    clientY: 10
  })
  fireEvent.pointerUp(canvas, { pointerId: 1, pointerType: 'pen' })
  expect(screen.getByTestId('pixel-cell-0-0').getAttribute('data-color')).toBe('#d44c59')

  // Stroke 2: pen starts at (1,2), second finger attempts enter/down/move on (5,2)
  fireEvent.pointerDown(screen.getByTestId('pixel-cell-1-2'), {
    button: 0,
    buttons: 1,
    pointerId: 1,
    pointerType: 'pen',
    clientX: 30,
    clientY: 50
  })
  fireEvent.pointerEnter(screen.getByTestId('pixel-cell-5-2'), {
    pointerId: 2,
    pointerType: 'touch'
  })
  fireEvent.pointerDown(screen.getByTestId('pixel-cell-5-2'), {
    button: 0,
    buttons: 1,
    pointerId: 2,
    pointerType: 'touch',
    clientX: 110,
    clientY: 50
  })
  fireEvent.pointerMove(canvas, {
    buttons: 1,
    pointerId: 2,
    pointerType: 'touch',
    clientX: 110,
    clientY: 50
  })
  expect(screen.getByTestId('pixel-cell-3-2').getAttribute('data-color')).toBe('#eef3fb')
  expect(screen.getByTestId('pixel-cell-5-2').getAttribute('data-color')).toBe('#eef3fb')

  // Press Ctrl+Z mid-drag before releasing pen, then move pen and release
  fireEvent.keyDown(canvas, { key: 'z', ctrlKey: true })
  fireEvent.pointerMove(canvas, {
    buttons: 1,
    pointerId: 1,
    pointerType: 'pen',
    clientX: 90,
    clientY: 50
  })
  fireEvent.pointerUp(canvas, { pointerId: 1, pointerType: 'pen' })

  // Stroke 2 was reverted and trailing move painted nothing; Stroke 1 stays intact and redo works
  expect(screen.getByTestId('pixel-cell-0-0').getAttribute('data-color')).toBe('#d44c59')
  expect(screen.getByTestId('pixel-cell-1-2').getAttribute('data-color')).toBe('#eef3fb')
  expect(screen.getByTestId('pixel-cell-4-2').getAttribute('data-color')).toBe('#eef3fb')
  expect(screen.getByTestId('editor-action-redo')).toHaveProperty('disabled', false)

  // Next undo reverts only Stroke 1
  fireEvent.click(screen.getByTestId('editor-action-undo'))
  expect(screen.getByTestId('pixel-cell-0-0').getAttribute('data-color')).toBe('#eef3fb')
})

it('avoids removing DOM nodes on canvas blur so Radix FocusScope never hijacks Tab (B3)', () => {
  const { container } = render(<EditorHarness />)
  const canvas = screen.getByRole('grid', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.editorCanvasAria })
  const removedOnBlur: Node[] = []
  const observer = new MutationObserver(() => {})
  observer.observe(container, { childList: true, subtree: true })

  try {
    // Two pointer clicks focus canvas and populate live status without showing keyboard cell ring
    fireEvent.pointerDown(screen.getByTestId('pixel-cell-0-0'), { button: 0, buttons: 1 })
    fireEvent.pointerUp(window)
    fireEvent.pointerDown(screen.getByTestId('pixel-cell-2-3'), { button: 0, buttons: 1 })
    fireEvent.pointerUp(window)
    observer.takeRecords()

    // First blur (pointer-focused state) must emit zero removedNodes
    fireEvent.blur(canvas)
    for (const record of observer.takeRecords()) {
      removedOnBlur.push(...record.removedNodes)
    }
    expect(removedOnBlur).toHaveLength(0)

    // Keyboard re-focus shows dual-tone ring on (2,3); second blur must also emit zero removedNodes
    canvas.focus()
    fireEvent.focus(canvas)
    expect(screen.getByTestId('pixel-cell-focus-ring')).toBeTruthy()
    expect(screen.getByTestId('pixel-cell-2-3').getAttribute('data-keyboard-focused')).toBe('true')
    observer.takeRecords()

    fireEvent.blur(canvas)
    for (const record of observer.takeRecords()) {
      removedOnBlur.push(...record.removedNodes)
    }
    expect(removedOnBlur).toHaveLength(0)
    expect(screen.queryByTestId('pixel-cell-focus-ring')).toBeNull()
  } finally {
    observer.disconnect()
  }
})

it('deregisters cancelled pointer stroke on Ctrl+Z so keyboard paint does not resurrect held drag (B16)', () => {
  render(<EditorHarness />)

  const canvas = screen.getByRole('grid', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.editorCanvasAria })
  const captured = new Set<number>()
  const releaseSpy = vi.fn((id: number) => {
    captured.delete(id)
  })
  Object.defineProperty(canvas, 'setPointerCapture', {
    value: (id: number) => captured.add(id),
    configurable: true
  })
  Object.defineProperty(canvas, 'hasPointerCapture', {
    value: (id: number) => captured.has(id),
    configurable: true
  })
  Object.defineProperty(canvas, 'releasePointerCapture', { value: releaseSpy, configurable: true })
  Object.defineProperty(canvas, 'getBoundingClientRect', {
    value: () => ({
      left: 0,
      top: 0,
      width: 240,
      height: 240,
      right: 240,
      bottom: 240,
      x: 0,
      y: 0,
      toJSON: () => ({})
    }),
    configurable: true
  })

  // Hold mouse pointerId=1 from (0,0) to (2,0), then undo mid-drag without releasing pointer
  fireEvent.pointerDown(screen.getByTestId('pixel-cell-0-0'), {
    button: 0,
    buttons: 1,
    pointerId: 1,
    clientX: 10,
    clientY: 10
  })
  fireEvent.pointerMove(canvas, { buttons: 1, pointerId: 1, clientX: 50, clientY: 10 })
  expect(screen.getByTestId('pixel-cell-2-0').getAttribute('data-color')).toBe('#2b3040')

  fireEvent.keyDown(canvas, { key: 'z', ctrlKey: true })
  expect(releaseSpy).toHaveBeenCalledWith(1)
  expect(screen.getByTestId('pixel-cell-0-0').getAttribute('data-color')).toBe('#eef3fb')
  expect(screen.getByTestId('pixel-cell-2-0').getAttribute('data-color')).toBe('#eef3fb')

  // Paint (0,1) via keyboard Space, then move still-held pointerId=1 to (4,0) -> must not resurrect stroke
  fireEvent.keyDown(canvas, { key: 'ArrowDown' })
  fireEvent.keyDown(canvas, { key: ' ' })
  expect(screen.getByTestId('pixel-cell-0-1').getAttribute('data-color')).toBe('#2b3040')

  fireEvent.pointerMove(canvas, { buttons: 1, pointerId: 1, clientX: 90, clientY: 10 })
  expect(screen.getByTestId('pixel-cell-2-0').getAttribute('data-color')).toBe('#eef3fb')
  expect(screen.getByTestId('pixel-cell-3-0').getAttribute('data-color')).toBe('#eef3fb')
  expect(screen.getByTestId('pixel-cell-4-0').getAttribute('data-color')).toBe('#eef3fb')

  // Erase (0,1) via Delete, then move still-held pointerId=1 to (5,0) -> still ignored
  fireEvent.keyDown(canvas, { key: 'Delete' })
  expect(screen.getByTestId('pixel-cell-0-1').getAttribute('data-color')).toBe('')
  fireEvent.pointerMove(canvas, { buttons: 1, pointerId: 1, clientX: 110, clientY: 10 })
  expect(screen.getByTestId('pixel-cell-5-0').getAttribute('data-color')).toBe('#eef3fb')

  // After pointerUp, a fresh pointerDown with pointerId=1 starts a normal stroke
  fireEvent.pointerUp(window, { pointerId: 1 })
  fireEvent.pointerDown(screen.getByTestId('pixel-cell-5-5'), {
    button: 0,
    buttons: 1,
    pointerId: 1,
    clientX: 110,
    clientY: 110
  })
  fireEvent.pointerMove(canvas, { buttons: 1, pointerId: 1, clientX: 130, clientY: 110 })
  fireEvent.pointerUp(window, { pointerId: 1 })
  expect(screen.getByTestId('pixel-cell-5-5').getAttribute('data-color')).toBe('#2b3040')
  expect(screen.getByTestId('pixel-cell-6-5').getAttribute('data-color')).toBe('#2b3040')
})

it('does not overwrite a newly clicked swatch when focusing/blurring Hex after slider edits (B17)', () => {
  render(<EditorHarness />)

  fireEvent.click(screen.getByTestId('editor-custom-color-trigger'))
  const panel = screen.getByTestId('editor-custom-color-panel')
  const sliders = panel.querySelectorAll<HTMLElement>('[role="slider"]')
  expect(sliders.length).toBeGreaterThan(0)

  // Adjust color via the interactive slider keyboard control
  sliders[0]!.focus()
  fireEvent.keyDown(sliders[0]!, { key: 'ArrowRight' })

  // Select palette swatch #d44c59 -> Hex input immediately reflects #d44c59
  fireEvent.click(screen.getByRole('button', { name: '#d44c59' }))
  const hexInput = screen.getByTestId('editor-custom-color-hex-input')
  expect(hexInput).toHaveProperty('value', '#d44c59')

  // Focus and blur Hex without typing must not revert color back to old slider value
  fireEvent.focus(hexInput)
  fireEvent.blur(hexInput)
  fireEvent.pointerDown(screen.getByTestId('pixel-cell-0-0'), { button: 0, buttons: 1 })
  fireEvent.pointerUp(window)
  expect(screen.getByTestId('pixel-cell-0-0').getAttribute('data-color')).toBe('#d44c59')

  // Typing an invalid hex shows alert and reverts on blur without overwriting #d44c59
  fireEvent.focus(hexInput)
  fireEvent.change(hexInput, { target: { value: '#abc' } })
  fireEvent.blur(hexInput)
  expect(hexInput).toHaveProperty('value', '#d44c59')

  // Typing a valid 6-digit hex without '#' commits #12ab34
  fireEvent.focus(hexInput)
  fireEvent.change(hexInput, { target: { value: '12ab34' } })
  fireEvent.blur(hexInput)
  fireEvent.pointerDown(screen.getByTestId('pixel-cell-1-0'), { button: 0, buttons: 1 })
  fireEvent.pointerUp(window)
  expect(screen.getByTestId('pixel-cell-1-0').getAttribute('data-color')).toBe('#12ab34')
})

it('keeps 144 and 256 pixel grid cells free of background-color transitions for 0ms painting', () => {
  render(<EditorHarness />)

  const assertZeroTransitionCells = (expectedCount: number): void => {
    const cells = screen.getAllByRole('gridcell')
    expect(cells).toHaveLength(expectedCount)
    for (const cell of cells) {
      expect(cell.className).not.toMatch(/transition|duration|animate/)
      expect(cell.style.transition).toBe('')
    }
  }

  assertZeroTransitionCells(144)
  fireEvent.pointerDown(screen.getByTestId('pixel-cell-3-4'), { button: 0, buttons: 1 })
  expect(screen.getByTestId('pixel-cell-3-4').getAttribute('data-color')).toBe('#2b3040')
  fireEvent.pointerUp(window)

  fireEvent.click(screen.getByTestId('editor-grid-16'))
  assertZeroTransitionCells(256)
  fireEvent.pointerDown(screen.getByTestId('pixel-cell-15-15'), { button: 0, buttons: 1 })
  expect(screen.getByTestId('pixel-cell-15-15').getAttribute('data-color')).toBe('#2b3040')
  fireEvent.pointerUp(window)
})
