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
