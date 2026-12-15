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
        onExportLibraryJson={() => {}}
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

  // Pick a distinct swatch color and drag paint from (1,1) to (3,1)
  fireEvent.click(screen.getByRole('button', { name: '#d44c59' }))
  fireEvent.pointerDown(screen.getByTestId('pixel-cell-1-1'), { button: 0, buttons: 1 })
  fireEvent.pointerEnter(screen.getByTestId('pixel-cell-3-1'))
  fireEvent.pointerUp(window)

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

it('handles single-key shortcuts on canvas and ignores them while typing in the artwork name input', () => {
  render(<EditorHarness />)

  fireEvent.keyDown(window, { key: 'e' })
  expect(screen.getByTestId('editor-tool-eraser').getAttribute('aria-pressed')).toBe('true')

  fireEvent.keyDown(window, { key: 'm' })
  expect(screen.getByTestId('editor-toggle-mirror').getAttribute('aria-pressed')).toBe('true')

  const nameInput = screen.getByLabelText(EN_PIXEL_AVATAR_STUDIO_LABELS.editorArtworkNameField)
  nameInput.focus()
  fireEvent.keyDown(nameInput, { key: 'b' })
  fireEvent.keyDown(nameInput, { key: 'm' })

  // Tool and mirror stay unchanged when keydown originated inside the text input
  expect(screen.getByTestId('editor-tool-eraser').getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByTestId('editor-toggle-mirror').getAttribute('aria-pressed')).toBe('true')
})
