// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Popover, PopoverContent } from '@/components/ui/popover'
import type {
  CustomPixelAvatarItem,
  PixelAvatarStudioAdapter,
  PixelSpriteEntry
} from './pixel-avatar-studio-contract'
import { EN_PIXEL_AVATAR_STUDIO_LABELS } from './pixel-avatar-studio-labels'
import { createBlankMatrix } from './pixel-matrix-operations'
import { PixelAvatarStudioDialog } from './PixelAvatarStudioDialog'

afterEach(() => {
  cleanup()
})

function makePreset(id: string, nameEn: string): PixelSpriteEntry {
  return {
    id,
    name: nameEn,
    nameEn,
    series: `${nameEn} Series`,
    seriesEn: `${nameEn} Series`,
    category: 'shonen',
    gridSize: 12,
    palette: { '.': '#eef3fb', H: '#d44c59' },
    grid: Array.from({ length: 12 }, (_, y) => (y === 1 ? '...HHHHHH...' : '............'))
  }
}

function makeCustomItem(id: string, name: string): CustomPixelAvatarItem {
  return {
    id,
    name,
    gridSize: 12,
    pixels: createBlankMatrix(12, '#e4f4f2'),
    updatedAt: 1_765_800_000_000
  }
}

function createAdapter(
  overrides: Partial<PixelAvatarStudioAdapter> = {}
): PixelAvatarStudioAdapter {
  return {
    animePresets: [makePreset('luffy', 'Luffy'), makePreset('miku', 'Miku')],
    classicPresets: [],
    customLibrary: [],
    currentBotAvatarSource: null,
    canResetToDefault: true,
    isBotReadOnlyOrOffline: false,
    onApplyPixelAvatar: vi.fn<PixelAvatarStudioAdapter['onApplyPixelAvatar']>(async () => ({
      ok: true
    })),
    onResetToDefault: vi.fn<NonNullable<PixelAvatarStudioAdapter['onResetToDefault']>>(
      async () => ({ ok: true })
    ),
    onSaveCustomAvatar: vi.fn<PixelAvatarStudioAdapter['onSaveCustomAvatar']>((item) => ({
      ok: true,
      value: {
        id: item.id ?? 'custom-saved-1',
        name: item.name,
        gridSize: item.gridSize,
        pixels: item.pixels,
        updatedAt: 1_765_800_555_000,
        sourcePresetId: item.sourcePresetId
      }
    })),
    onRenameCustomAvatar: vi.fn<PixelAvatarStudioAdapter['onRenameCustomAvatar']>((id, name) => ({
      ok: true,
      value: makeCustomItem(id, name)
    })),
    onDeleteCustomAvatar: vi.fn<PixelAvatarStudioAdapter['onDeleteCustomAvatar']>(() => ({
      ok: true,
      value: undefined
    })),
    onExportLibraryJson: vi.fn<PixelAvatarStudioAdapter['onExportLibraryJson']>(),
    onImportLibraryJson: vi.fn<PixelAvatarStudioAdapter['onImportLibraryJson']>(async () => ({
      ok: true,
      value: { imported: 1, skipped: 0 }
    })),
    onExportSinglePng: vi.fn<PixelAvatarStudioAdapter['onExportSinglePng']>(),
    ...overrides
  }
}

function activateTab(testId: string): void {
  const trigger = screen.getByTestId(testId)
  fireEvent.mouseDown(trigger, { button: 0 })
  fireEvent.click(trigger)
}

it('scopes single-key shortcuts away from Close button and keeps tabs wrappable (B1/B4)', () => {
  render(
    <PixelAvatarStudioDialog
      open
      onOpenChange={() => {}}
      adapter={createAdapter()}
      initialTab="editor"
      locale="en"
    />
  )

  // B4: tabs list allows wrapping on 320px narrow viewports without fixed h-9 clipping
  const tabsList = screen.getByTestId('studio-tabs-list')
  expect(tabsList.className).toContain('flex-wrap')
  expect(tabsList.className).toContain('max-w-full')
  expect(tabsList.className).toContain('h-auto')
  expect(tabsList.className).not.toContain('h-9')

  // B1: focusing footer Close button must not toggle mirror on 'm'
  const closeButtons = screen.getAllByRole('button', {
    name: EN_PIXEL_AVATAR_STUDIO_LABELS.actionClose
  })
  const footerClose = closeButtons.at(-1)!
  footerClose.focus()
  fireEvent.keyDown(footerClose, { key: 'm' })
  expect(screen.getByTestId('editor-toggle-mirror').getAttribute('aria-pressed')).toBe('false')

  // Focusing canvas enables 'm'
  const canvas = screen.getByRole('grid', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.editorCanvasAria })
  canvas.focus()
  fireEvent.keyDown(canvas, { key: 'm' })
  expect(screen.getByTestId('editor-toggle-mirror').getAttribute('aria-pressed')).toBe('true')
})

it('renders custom color picker inline inside z-[65] Dialog when opened from a Popover (B5)', () => {
  render(
    <Popover open>
      <PopoverContent>
        <PixelAvatarStudioDialog
          open
          onOpenChange={() => {}}
          adapter={createAdapter()}
          initialTab="editor"
          locale="en"
        />
      </PopoverContent>
    </Popover>
  )

  const dialogContent = document.querySelector('[data-slot="dialog-content"]')
  expect(dialogContent).toBeTruthy()
  expect(dialogContent?.className).toContain('z-[65]')

  fireEvent.click(screen.getByTestId('editor-custom-color-trigger'))
  const colorPanel = screen.getByTestId('editor-custom-color-panel')

  // Must live directly inside the Dialog surface, never behind it in a separate z-[60] popover portal
  expect(dialogContent?.contains(colorPanel)).toBe(true)

  const hexInput = screen.getByTestId('editor-custom-color-hex-input')
  fireEvent.focus(hexInput)
  fireEvent.change(hexInput, { target: { value: '#12ab34' } })
  fireEvent.blur(hexInput)

  fireEvent.pointerDown(screen.getByTestId('pixel-cell-0-0'), { button: 0, buttons: 1 })
  fireEvent.pointerUp(window)
  expect(screen.getByTestId('pixel-cell-0-0').getAttribute('data-color')).toBe('#12ab34')
})

it('protects unsaved/failed drafts with confirmation and freezes editing while busy (B11)', async () => {
  let resolveReset!: (value: { readonly ok: boolean }) => void
  const onOpenChange = vi.fn()
  const adapter = createAdapter({
    onSaveCustomAvatar: vi.fn<PixelAvatarStudioAdapter['onSaveCustomAvatar']>(() => ({
      ok: false,
      error: 'quota_exceeded',
      message: 'Quota exceeded.'
    })),
    onResetToDefault: vi.fn(
      () =>
        new Promise<{ readonly ok: boolean }>((resolve) => {
          resolveReset = resolve
        })
    )
  })

  render(
    <PixelAvatarStudioDialog
      open
      onOpenChange={onOpenChange}
      adapter={adapter}
      initialTab="editor"
      locale="en"
    />
  )

  // Paint a pixel, rename, and fail save
  fireEvent.click(screen.getByRole('button', { name: '#d44c59' }))
  fireEvent.pointerDown(screen.getByTestId('pixel-cell-1-1'), { button: 0, buttons: 1 })
  fireEvent.pointerUp(window)
  const nameInput = screen.getByLabelText(EN_PIXEL_AVATAR_STUDIO_LABELS.editorArtworkNameField)
  fireEvent.change(nameInput, { target: { value: 'Unsaved Hero' } })
  fireEvent.click(
    screen.getByRole('button', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.actionSaveToLibrary })
  )

  // B3: write failure banner uses high-contrast foreground text (no opacity-90 / low-contrast red body)
  const writeBanner = screen.getByTestId('pixel-write-failure-banner')
  expect(writeBanner.className).toContain('text-foreground')
  expect(writeBanner.innerHTML).not.toContain('opacity-90')

  // Attempting to close must prompt instead of silently closing
  const footerClose = screen
    .getAllByRole('button', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.actionClose })
    .at(-1)!
  fireEvent.click(footerClose)
  expect(onOpenChange).not.toHaveBeenCalled()
  expect(screen.getByTestId('pixel-unsaved-draft-confirm')).toBeTruthy()

  // Keeping draft cancels confirmation and preserves canvas + name
  fireEvent.click(screen.getByTestId('pixel-discard-cancel'))
  expect(screen.queryByTestId('pixel-unsaved-draft-confirm')).toBeNull()
  expect(screen.getByTestId('pixel-cell-1-1').getAttribute('data-color')).toBe('#d44c59')

  // Switching to Gallery and attempting to remix another preset also prompts instead of wiping draft
  activateTab('studio-tab-gallery')
  fireEvent.click(screen.getByTestId('gallery-card-luffy'))
  fireEvent.click(
    screen.getByRole('button', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.actionRemixInEditor })
  )
  expect(screen.getByTestId('pixel-unsaved-draft-confirm')).toBeTruthy()
  fireEvent.click(screen.getByTestId('pixel-discard-cancel'))
  activateTab('studio-tab-editor')
  expect(screen.getByTestId('pixel-cell-1-1').getAttribute('data-color')).toBe('#d44c59')
  expect(
    screen.getByLabelText(EN_PIXEL_AVATAR_STUDIO_LABELS.editorArtworkNameField)
  ).toHaveProperty('value', 'Unsaved Hero')

  // Attempting to start blank also prompts; confirming discards draft
  fireEvent.click(
    screen.getByRole('button', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.editorStartBlank })
  )
  expect(screen.getByTestId('pixel-unsaved-draft-confirm')).toBeTruthy()
  fireEvent.click(screen.getByTestId('pixel-discard-confirm'))
  expect(screen.getByTestId('pixel-cell-1-1').getAttribute('data-color')).toBe('#eef3fb')

  // Now draft is clean: trigger async reset and verify tabs, name input, and canvas are frozen while pending
  fireEvent.click(screen.getByTestId('studio-reset-default-button'))
  await waitFor(() =>
    expect(screen.getByTestId('studio-tab-gallery')).toHaveProperty('disabled', true)
  )
  expect(screen.getByTestId('studio-tab-library')).toHaveProperty('disabled', true)
  expect(
    screen.getByLabelText(EN_PIXEL_AVATAR_STUDIO_LABELS.editorArtworkNameField)
  ).toHaveProperty('disabled', true)
  expect(screen.getByTestId('editor-grid-16')).toHaveProperty('disabled', true)

  resolveReset({ ok: true })
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
})

it('saves modified custom artwork before applying and aborts apply on save failure (B12)', async () => {
  const existing = makeCustomItem('custom-42', 'Star Cat')
  const callOrder: string[] = []
  const adapter = createAdapter({
    customLibrary: [existing],
    onSaveCustomAvatar: vi.fn<PixelAvatarStudioAdapter['onSaveCustomAvatar']>((item) => {
      callOrder.push('save')
      return {
        ok: true,
        value: {
          id: 'custom-42-persisted',
          name: item.name,
          gridSize: item.gridSize,
          pixels: item.pixels,
          updatedAt: 1_765_800_999_000,
          sourcePresetId: item.sourcePresetId
        }
      }
    }),
    onApplyPixelAvatar: vi.fn<PixelAvatarStudioAdapter['onApplyPixelAvatar']>(async () => {
      callOrder.push('apply')
      return { ok: true }
    })
  })

  render(
    <PixelAvatarStudioDialog
      open
      onOpenChange={() => {}}
      adapter={adapter}
      initialEditCustomId="custom-42"
      locale="en"
    />
  )

  // Modify pixel (0,0) and resize to 16x16 without manual save
  fireEvent.pointerDown(screen.getByTestId('pixel-cell-0-0'), { button: 0, buttons: 1 })
  fireEvent.pointerUp(window)
  fireEvent.click(screen.getByTestId('editor-grid-16'))

  fireEvent.click(screen.getByTestId('editor-primary-apply-button'))

  await waitFor(() => expect(adapter.onApplyPixelAvatar).toHaveBeenCalledTimes(1))
  expect(callOrder).toEqual(['save', 'apply'])
  expect(adapter.onSaveCustomAvatar).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'custom-42', mode: 'overwrite', gridSize: 16 })
  )
  expect(adapter.onApplyPixelAvatar).toHaveBeenCalledWith(
    expect.objectContaining({
      sourceKind: 'custom',
      sourceId: 'custom-42-persisted',
      gridSize: 16
    })
  )

  // Save failure must block apply completely
  cleanup()
  const failingAdapter = createAdapter({
    customLibrary: [existing],
    onSaveCustomAvatar: vi.fn<PixelAvatarStudioAdapter['onSaveCustomAvatar']>(() => ({
      ok: false,
      error: 'quota_exceeded',
      message: 'Quota exceeded.'
    }))
  })
  render(
    <PixelAvatarStudioDialog
      open
      onOpenChange={() => {}}
      adapter={failingAdapter}
      initialEditCustomId="custom-42"
      locale="en"
    />
  )
  fireEvent.pointerDown(screen.getByTestId('pixel-cell-0-0'), { button: 0, buttons: 1 })
  fireEvent.pointerUp(window)
  fireEvent.click(screen.getByTestId('editor-primary-apply-button'))

  expect(failingAdapter.onSaveCustomAvatar).toHaveBeenCalledTimes(1)
  expect(failingAdapter.onApplyPixelAvatar).not.toHaveBeenCalled()
  expect(screen.getByTestId('pixel-write-failure-banner')).toBeTruthy()
})

it('exports failed draft metadata and pixels in JSON backup even when library is empty (B13)', () => {
  const exportSpy = vi.fn<PixelAvatarStudioAdapter['onExportLibraryJson']>()
  const adapter = createAdapter({
    customLibrary: [],
    onExportLibraryJson: exportSpy,
    onSaveCustomAvatar: vi.fn<PixelAvatarStudioAdapter['onSaveCustomAvatar']>(() => ({
      ok: false,
      error: 'quota_exceeded',
      message: 'Quota exceeded.'
    }))
  })

  render(
    <PixelAvatarStudioDialog
      open
      onOpenChange={() => {}}
      adapter={adapter}
      initialRemixPresetId="luffy"
      locale="en"
    />
  )

  fireEvent.click(screen.getByRole('button', { name: '#d44c59' }))
  fireEvent.pointerDown(screen.getByTestId('pixel-cell-0-0'), { button: 0, buttons: 1 })
  fireEvent.pointerUp(window)
  fireEvent.change(screen.getByLabelText(EN_PIXEL_AVATAR_STUDIO_LABELS.editorArtworkNameField), {
    target: { value: 'Emergency Luffy Draft' }
  })
  fireEvent.click(
    screen.getByRole('button', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.actionSaveToLibrary })
  )

  fireEvent.click(screen.getByTestId('pixel-write-failure-export-json'))
  expect(exportSpy).toHaveBeenCalledTimes(1)
  const passedDraft = exportSpy.mock.calls[0]?.[0]?.extraDraft
  expect(passedDraft).toEqual(
    expect.objectContaining({
      name: 'Emergency Luffy Draft',
      gridSize: 12,
      sourcePresetId: 'luffy'
    })
  )
  expect(passedDraft?.pixels[0]?.[0]).toBe('#d44c59')

  // Switching to empty Library tab also keeps JSON backup enabled for the failed draft
  activateTab('studio-tab-library')
  expect(document.querySelector('[data-slot="pixel-avatar-library-tab"]')).toBeTruthy()
  const libraryExportButton = screen.getByRole('button', {
    name: EN_PIXEL_AVATAR_STUDIO_LABELS.libraryExportJson
  })
  expect(libraryExportButton).toHaveProperty('disabled', false)
  fireEvent.click(libraryExportButton)
  expect(exportSpy).toHaveBeenCalledTimes(2)
  expect(exportSpy.mock.calls[1]?.[0]?.extraDraft?.name).toBe('Emergency Luffy Draft')
})

it('uses wrappable save actions for custom artworks on narrow viewports (B4)', () => {
  const existing = makeCustomItem('custom-42', 'Star Cat')
  render(
    <PixelAvatarStudioDialog
      open
      onOpenChange={() => {}}
      adapter={createAdapter({ customLibrary: [existing] })}
      initialEditCustomId="custom-42"
      locale="en"
    />
  )

  const saveActions = screen.getByTestId('editor-custom-save-actions')
  expect(saveActions.className).toContain('flex-wrap')
  expect(saveActions.className).not.toContain('grid-cols-2')

  const overwriteBtn = screen.getByRole('button', {
    name: EN_PIXEL_AVATAR_STUDIO_LABELS.actionSaveOverwrite
  })
  const saveAsNewBtn = screen.getByRole('button', {
    name: EN_PIXEL_AVATAR_STUDIO_LABELS.actionSaveAsNew
  })
  expect(overwriteBtn.className).toContain('whitespace-normal')
  expect(saveAsNewBtn.className).toContain('whitespace-normal')
})

it('closes only the custom color picker on Escape and restores trigger focus without closing Studio (B14)', () => {
  const onOpenChange = vi.fn()
  render(
    <Popover open>
      <PopoverContent>
        <PixelAvatarStudioDialog
          open
          onOpenChange={onOpenChange}
          adapter={createAdapter()}
          initialTab="editor"
          locale="en"
        />
      </PopoverContent>
    </Popover>
  )

  // Clean editor: Escape from Hex input closes picker, restores focus to trigger, leaves Studio open
  const trigger = screen.getByTestId('editor-custom-color-trigger')
  fireEvent.click(trigger)
  const hexInput = screen.getByTestId('editor-custom-color-hex-input')
  hexInput.focus()
  fireEvent.keyDown(hexInput, { key: 'Escape' })

  expect(screen.queryByTestId('editor-custom-color-panel')).toBeNull()
  expect(document.activeElement).toBe(trigger)
  expect(onOpenChange).not.toHaveBeenCalled()
  expect(screen.queryByTestId('pixel-unsaved-draft-confirm')).toBeNull()

  // Dirty editor: Escape from Hex input still only closes picker without triggering discard confirm
  fireEvent.pointerDown(screen.getByTestId('pixel-cell-0-0'), { button: 0, buttons: 1 })
  fireEvent.pointerUp(window)
  fireEvent.click(trigger)
  const dirtyHexInput = screen.getByTestId('editor-custom-color-hex-input')
  dirtyHexInput.focus()
  fireEvent.keyDown(dirtyHexInput, { key: 'Escape' })

  expect(screen.queryByTestId('editor-custom-color-panel')).toBeNull()
  expect(document.activeElement).toBe(trigger)
  expect(screen.queryByTestId('pixel-unsaved-draft-confirm')).toBeNull()
  expect(onOpenChange).not.toHaveBeenCalled()
})

it('preserves loaded image crop panel when Keep draft cancels Blank canvas on a dirty editor (B11)', async () => {
  const origImage = globalThis.Image
  const origCreateObjectUrl = URL.createObjectURL
  const origRevokeObjectUrl = URL.revokeObjectURL
  const origGetContext = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'getContext')
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    value: () => ({
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      putImageData: vi.fn(),
      getImageData: vi.fn(() => ({
        data: new Uint8ClampedArray(4 * 4 * 4).fill(200),
        width: 4,
        height: 4
      })),
      imageSmoothingEnabled: true
    }),
    configurable: true
  })

  class FakeImage {
    naturalWidth = 4
    naturalHeight = 4
    width = 4
    height = 4
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    set src(_value: string) {
      queueMicrotask(() => this.onload?.())
    }
  }
  vi.stubGlobal('Image', FakeImage)
  URL.createObjectURL = vi.fn(() => 'blob:mock-image')
  URL.revokeObjectURL = vi.fn()

  try {
    render(
      <PixelAvatarStudioDialog
        open
        onOpenChange={() => {}}
        adapter={createAdapter()}
        initialTab="editor"
        locale="en"
      />
    )

    // Make canvas dirty, open image import, and load a valid small PNG
    fireEvent.pointerDown(screen.getByTestId('pixel-cell-0-0'), { button: 0, buttons: 1 })
    fireEvent.pointerUp(window)
    fireEvent.click(
      screen.getByRole('button', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.editorImportImage })
    )

    const pngHeader = new Uint8Array(24)
    pngHeader.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82], 0)
    new DataView(pngHeader.buffer).setUint32(16, 4, false)
    new DataView(pngHeader.buffer).setUint32(20, 4, false)
    const file = new File([pngHeader], 'sample.png', { type: 'image/png' })
    fireEvent.change(screen.getByTestId('pixel-image-import-input'), { target: { files: [file] } })

    const loadButton = screen.getByRole('button', {
      name: EN_PIXEL_AVATAR_STUDIO_LABELS.importConfirmToCanvas
    })
    await waitFor(() => expect(loadButton).toHaveProperty('disabled', false))

    // Trigger Blank canvas -> choose Keep draft -> crop panel and loaded image stay intact
    fireEvent.click(
      screen.getByRole('button', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.editorStartBlank })
    )
    expect(screen.getByTestId('pixel-unsaved-draft-confirm')).toBeTruthy()
    fireEvent.click(screen.getByTestId('pixel-discard-cancel'))

    expect(document.querySelector('[data-slot="pixel-avatar-image-import-panel"]')).toBeTruthy()
    expect(
      screen.getByRole('button', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.importConfirmToCanvas })
    ).toHaveProperty('disabled', false)

    // Confirming Discard and continue closes the image import panel and resets canvas
    fireEvent.click(
      screen.getByRole('button', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.editorStartBlank })
    )
    fireEvent.click(screen.getByTestId('pixel-discard-confirm'))
    expect(document.querySelector('[data-slot="pixel-avatar-image-import-panel"]')).toBeNull()
  } finally {
    if (origGetContext) {
      Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', origGetContext)
    }
    vi.stubGlobal('Image', origImage)
    URL.createObjectURL = origCreateObjectUrl
    URL.revokeObjectURL = origRevokeObjectUrl
  }
})

function renderEditCatDialog(overrides: Partial<PixelAvatarStudioAdapter>): React.JSX.Element {
  return (
    <PixelAvatarStudioDialog
      open
      onOpenChange={() => {}}
      adapter={createAdapter(overrides)}
      initialEditCustomId="cat"
      locale="en"
    />
  )
}

it('re-saves via create before applying when library item was deleted or replaced (B12)', async () => {
  const cat = makeCustomItem('cat', 'Cat')
  const saveDeletedSpy = vi.fn<PixelAvatarStudioAdapter['onSaveCustomAvatar']>((item) => ({
    ok: true,
    value: {
      id: 'cat-recreated',
      name: item.name,
      gridSize: item.gridSize,
      pixels: item.pixels,
      updatedAt: 1_765_801_000_000
    }
  }))
  const applyDeletedSpy = vi.fn<PixelAvatarStudioAdapter['onApplyPixelAvatar']>(async () => ({
    ok: true
  }))

  const { rerender } = render(
    renderEditCatDialog({
      customLibrary: [cat],
      onSaveCustomAvatar: saveDeletedSpy,
      onApplyPixelAvatar: applyDeletedSpy
    })
  )

  // Delete Cat from library while editor remains clean, then apply
  rerender(
    renderEditCatDialog({
      customLibrary: [],
      onSaveCustomAvatar: saveDeletedSpy,
      onApplyPixelAvatar: applyDeletedSpy
    })
  )

  fireEvent.click(screen.getByTestId('editor-primary-apply-button'))
  await waitFor(() => expect(applyDeletedSpy).toHaveBeenCalledTimes(1))
  expect(saveDeletedSpy).toHaveBeenCalledWith(
    expect.objectContaining({ id: undefined, mode: 'create', name: 'Cat' })
  )
  expect(applyDeletedSpy).toHaveBeenCalledWith(
    expect.objectContaining({ sourceKind: 'custom', sourceId: 'cat-recreated' })
  )

  // Replace Cat in library with different pixels while editor stays clean -> must create a new copy (never overwrite)
  cleanup()
  const saveReplacedSpy = vi.fn<PixelAvatarStudioAdapter['onSaveCustomAvatar']>((item) => ({
    ok: true,
    value: {
      id: item.id ?? 'cat-copy-1',
      name: item.name,
      gridSize: item.gridSize,
      pixels: item.pixels,
      updatedAt: 1_765_802_000_000
    }
  }))
  const applyReplacedSpy = vi.fn<PixelAvatarStudioAdapter['onApplyPixelAvatar']>(async () => ({
    ok: true
  }))

  const replaced = render(
    renderEditCatDialog({
      customLibrary: [cat],
      onSaveCustomAvatar: saveReplacedSpy,
      onApplyPixelAvatar: applyReplacedSpy
    })
  )
  replaced.rerender(
    renderEditCatDialog({
      customLibrary: [{ ...cat, pixels: createBlankMatrix(12, '#ff0000') }],
      onSaveCustomAvatar: saveReplacedSpy,
      onApplyPixelAvatar: applyReplacedSpy
    })
  )

  fireEvent.click(screen.getByTestId('editor-primary-apply-button'))
  await waitFor(() => expect(applyReplacedSpy).toHaveBeenCalledTimes(1))
  expect(saveReplacedSpy).toHaveBeenCalledWith(
    expect.objectContaining({ id: undefined, mode: 'create' })
  )
  expect(applyReplacedSpy).toHaveBeenCalledWith(
    expect.objectContaining({ sourceKind: 'custom', sourceId: 'cat-copy-1' })
  )
  expect(applyReplacedSpy.mock.calls[0]?.[0]?.pixels[0]?.[0]).toBe('#e4f4f2')

  // Save failure on a deleted library item aborts apply completely
  cleanup()
  const applyAbortedSpy = vi.fn<PixelAvatarStudioAdapter['onApplyPixelAvatar']>(async () => ({
    ok: true
  }))
  const failSave = vi.fn<PixelAvatarStudioAdapter['onSaveCustomAvatar']>(() => ({
    ok: false,
    error: 'quota_exceeded',
    message: 'Quota exceeded.'
  }))
  const failDeleted = render(
    renderEditCatDialog({
      customLibrary: [cat],
      onSaveCustomAvatar: failSave,
      onApplyPixelAvatar: applyAbortedSpy
    })
  )
  failDeleted.rerender(
    renderEditCatDialog({
      customLibrary: [],
      onSaveCustomAvatar: failSave,
      onApplyPixelAvatar: applyAbortedSpy
    })
  )
  fireEvent.click(screen.getByTestId('editor-primary-apply-button'))
  expect(applyAbortedSpy).not.toHaveBeenCalled()
  expect(screen.getByTestId('pixel-write-failure-banner')).toBeTruthy()
})

it('preserves newer cross-window library edits by creating an independent copy instead of overwriting (B12)', async () => {
  const originalCat = makeCustomItem('cat', 'Star Cat')
  const newerCat: CustomPixelAvatarItem = {
    id: 'cat',
    name: 'Star Cat',
    gridSize: 16,
    pixels: createBlankMatrix(16, '#d44c59'),
    updatedAt: originalCat.updatedAt + 5_000
  }

  // Case 1: clean old 12x12 editor sees newer 16x16 version -> creates new item, preserves 16x16 cat
  const libraryStore: CustomPixelAvatarItem[] = [originalCat]
  const saveSpy = vi.fn<PixelAvatarStudioAdapter['onSaveCustomAvatar']>((item) => {
    const saved: CustomPixelAvatarItem = {
      id: item.mode === 'overwrite' && item.id ? item.id : 'cat-independent-1',
      name: item.name,
      gridSize: item.gridSize,
      pixels: item.pixels,
      updatedAt: originalCat.updatedAt + 10_000
    }
    if (item.mode === 'overwrite') {
      const idx = libraryStore.findIndex((entry) => entry.id === saved.id)
      if (idx !== -1) {
        libraryStore[idx] = saved
      }
    } else {
      libraryStore.unshift(saved)
    }
    return { ok: true, value: saved }
  })
  const applySpy = vi.fn<PixelAvatarStudioAdapter['onApplyPixelAvatar']>(async () => ({ ok: true }))
  const view = render(
    renderEditCatDialog({
      customLibrary: [...libraryStore],
      onSaveCustomAvatar: saveSpy,
      onApplyPixelAvatar: applySpy
    })
  )
  libraryStore[0] = newerCat
  view.rerender(
    renderEditCatDialog({
      customLibrary: [...libraryStore],
      onSaveCustomAvatar: saveSpy,
      onApplyPixelAvatar: applySpy
    })
  )
  fireEvent.click(screen.getByTestId('editor-primary-apply-button'))
  await waitFor(() => expect(applySpy).toHaveBeenCalledTimes(1))
  expect(saveSpy).toHaveBeenCalledWith(
    expect.objectContaining({ id: undefined, mode: 'create', gridSize: 12 })
  )
  expect(applySpy).toHaveBeenCalledWith(
    expect.objectContaining({ sourceKind: 'custom', sourceId: 'cat-independent-1', gridSize: 12 })
  )
  expect(applySpy.mock.calls[0]?.[0]?.pixels[0]?.[0]).toBe('#e4f4f2')
  const preservedCat = libraryStore.find((entry) => entry.id === 'cat')
  expect(preservedCat?.gridSize).toBe(16)
  expect(preservedCat?.pixels[0]?.[0]).toBe('#d44c59')

  // Case 2: dirty editor + external updatedAt bump -> creates new copy, never overwrites liveItem
  cleanup()
  const saveBumpedSpy = vi.fn<PixelAvatarStudioAdapter['onSaveCustomAvatar']>((item) => ({
    ok: true,
    value: {
      id: item.id ?? 'cat-independent-2',
      name: item.name,
      gridSize: item.gridSize,
      pixels: item.pixels,
      updatedAt: originalCat.updatedAt + 20_000
    }
  }))
  const applyBumpedSpy = vi.fn<PixelAvatarStudioAdapter['onApplyPixelAvatar']>(async () => ({
    ok: true
  }))
  const dirtyView = render(
    renderEditCatDialog({
      customLibrary: [originalCat],
      onSaveCustomAvatar: saveBumpedSpy,
      onApplyPixelAvatar: applyBumpedSpy
    })
  )
  fireEvent.pointerDown(screen.getByTestId('pixel-cell-0-0'), { button: 0, buttons: 1 })
  fireEvent.pointerUp(window)
  dirtyView.rerender(
    renderEditCatDialog({
      customLibrary: [{ ...originalCat, updatedAt: originalCat.updatedAt + 1_000 }],
      onSaveCustomAvatar: saveBumpedSpy,
      onApplyPixelAvatar: applyBumpedSpy
    })
  )
  fireEvent.click(screen.getByTestId('editor-primary-apply-button'))
  await waitFor(() => expect(applyBumpedSpy).toHaveBeenCalledTimes(1))
  expect(saveBumpedSpy).toHaveBeenCalledWith(
    expect.objectContaining({ id: undefined, mode: 'create' })
  )
  expect(applyBumpedSpy).toHaveBeenCalledWith(
    expect.objectContaining({ sourceKind: 'custom', sourceId: 'cat-independent-2' })
  )

  // Case 3: clean editor + unchanged library item -> applies existing directly without saving
  cleanup()
  const saveCleanSpy = vi.fn<PixelAvatarStudioAdapter['onSaveCustomAvatar']>()
  const applyCleanSpy = vi.fn<PixelAvatarStudioAdapter['onApplyPixelAvatar']>(async () => ({
    ok: true
  }))
  render(
    renderEditCatDialog({
      customLibrary: [originalCat],
      onSaveCustomAvatar: saveCleanSpy,
      onApplyPixelAvatar: applyCleanSpy
    })
  )
  fireEvent.click(screen.getByTestId('editor-primary-apply-button'))
  await waitFor(() => expect(applyCleanSpy).toHaveBeenCalledTimes(1))
  expect(saveCleanSpy).not.toHaveBeenCalled()
  expect(applyCleanSpy).toHaveBeenCalledWith(
    expect.objectContaining({ sourceKind: 'custom', sourceId: 'cat', gridSize: 12 })
  )
})

it('assigns a fresh independent recovery ID when exporting a failed overwrite draft (B13)', () => {
  const existing = makeCustomItem('custom-42', 'Star Cat')
  const exportSpy = vi.fn<PixelAvatarStudioAdapter['onExportLibraryJson']>()
  render(
    <PixelAvatarStudioDialog
      open
      onOpenChange={() => {}}
      adapter={createAdapter({
        customLibrary: [existing],
        onExportLibraryJson: exportSpy,
        onSaveCustomAvatar: vi.fn<PixelAvatarStudioAdapter['onSaveCustomAvatar']>(() => ({
          ok: false,
          error: 'quota_exceeded',
          message: 'Quota exceeded.'
        }))
      })}
      initialEditCustomId="custom-42"
      locale="en"
    />
  )

  fireEvent.click(screen.getByRole('button', { name: '#d44c59' }))
  fireEvent.pointerDown(screen.getByTestId('pixel-cell-0-0'), { button: 0, buttons: 1 })
  fireEvent.pointerUp(window)
  fireEvent.click(
    screen.getByRole('button', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.actionSaveOverwrite })
  )

  fireEvent.click(screen.getByTestId('pixel-write-failure-export-json'))
  fireEvent.click(screen.getByTestId('pixel-write-failure-export-json'))

  const firstDraft = exportSpy.mock.calls[0]?.[0]?.extraDraft
  const secondDraft = exportSpy.mock.calls[1]?.[0]?.extraDraft
  expect(firstDraft?.id).toMatch(/^draft-/)
  expect(firstDraft?.id).not.toBe('custom-42')
  expect(secondDraft?.id).not.toBe('custom-42')
  expect(secondDraft?.id).not.toBe(firstDraft?.id)
  expect(firstDraft?.pixels[0]?.[0]).toBe('#d44c59')
})

it('locks background workspace, names the pending target, and manages focus during discard confirm (B15)', () => {
  render(
    <PixelAvatarStudioDialog
      open
      onOpenChange={() => {}}
      adapter={createAdapter()}
      initialTab="editor"
      locale="en"
    />
  )

  // Dirty the canvas then switch to Gallery and request Apply on Luffy
  fireEvent.pointerDown(screen.getByTestId('pixel-cell-0-0'), { button: 0, buttons: 1 })
  fireEvent.pointerUp(window)
  activateTab('studio-tab-gallery')
  fireEvent.click(screen.getByTestId('gallery-card-luffy'))

  const applyButton = screen.getByRole('button', {
    name: EN_PIXEL_AVATAR_STUDIO_LABELS.actionApplyToBot
  })
  applyButton.focus()
  fireEvent.click(applyButton)

  // Confirmation describes action & target and receives focus
  expect(screen.getByTestId('pixel-discard-action-target').textContent).toContain(
    `${EN_PIXEL_AVATAR_STUDIO_LABELS.actionApplyToBot}: Luffy`
  )
  const keepDraftButton = screen.getByTestId('pixel-discard-cancel')
  expect(document.activeElement).toBe(keepDraftButton)

  // Background workspace is locked so selecting Miku cannot change selection behind the confirm bar
  const mikuCard = screen.getByTestId('gallery-card-miku')
  expect(mikuCard).toHaveProperty('disabled', true)
  fireEvent.click(mikuCard)
  expect(mikuCard.getAttribute('aria-pressed')).toBe('false')
  expect(screen.getByTestId('gallery-card-luffy').getAttribute('aria-pressed')).toBe('true')

  // Cancelling restores focus to the Apply trigger and unlocks selection
  fireEvent.click(keepDraftButton)
  expect(screen.queryByTestId('pixel-unsaved-draft-confirm')).toBeNull()
  expect(document.activeElement).toBe(applyButton)
  expect(mikuCard).toHaveProperty('disabled', false)

  // Triggering discard confirm from footer Close moves focus into confirm and Escape restores it
  const footerClose = screen.getByTestId('studio-footer-close-button')
  footerClose.focus()
  fireEvent.click(footerClose)
  expect(document.activeElement).toBe(screen.getByTestId('pixel-discard-cancel'))
  fireEvent.keyDown(screen.getByTestId('pixel-discard-cancel'), { key: 'Escape' })
  expect(screen.queryByTestId('pixel-unsaved-draft-confirm')).toBeNull()
  expect(document.activeElement).toBe(footerClose)

  // Top-right dialog Close button also stays mounted, disables during confirm, and regains focus on cancel
  const dialogClose = document.querySelector<HTMLButtonElement>(
    '[data-slot="dialog-content"] > [data-slot="dialog-close"]'
  )!
  dialogClose.focus()
  fireEvent.click(dialogClose)
  expect(dialogClose.disabled).toBe(true)
  expect(document.activeElement).toBe(screen.getByTestId('pixel-discard-cancel'))
  fireEvent.click(screen.getByTestId('pixel-discard-cancel'))
  expect(dialogClose.disabled).toBe(false)
  expect(document.activeElement).toBe(dialogClose)
})
