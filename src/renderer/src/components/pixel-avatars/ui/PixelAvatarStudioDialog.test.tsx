// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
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

function makePreset(
  id: string,
  nameEn: string,
  category: PixelSpriteEntry['category']
): PixelSpriteEntry {
  return {
    id,
    name: nameEn,
    nameEn,
    series: `${nameEn} Series`,
    seriesEn: `${nameEn} Series`,
    category,
    gridSize: 12,
    palette: { '.': '#eef3fb', H: '#d44c59', S: '#fde2cc' },
    grid: [
      '............',
      '...HHHHHH...',
      '..HHHHHHHH..',
      '..HSSSSSSH..',
      '..HSSSSSSH..',
      '..HSSSSSSH..',
      '...SSSSSS...',
      '............',
      '............',
      '............',
      '............',
      '............'
    ]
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
  const animePresets = [
    makePreset('luffy', 'Luffy', 'shonen'),
    makePreset('miku', 'Miku', 'heroine')
  ]
  const classicPresets = [makePreset('cyber-twintails', 'Cyber Twintails', 'classic')]
  return {
    animePresets,
    classicPresets,
    customLibrary: [],
    currentBotAvatarSource: null,
    canResetToDefault: true,
    isBotReadOnlyOrOffline: false,
    onApplyPixelAvatar: vi.fn<PixelAvatarStudioAdapter['onApplyPixelAvatar']>(async () => ({
      ok: true
    })),
    onResetToDefault: vi.fn<NonNullable<PixelAvatarStudioAdapter['onResetToDefault']>>(
      async () => ({
        ok: true
      })
    ),
    onSaveCustomAvatar: vi.fn<PixelAvatarStudioAdapter['onSaveCustomAvatar']>((item) => ({
      ok: true,
      value: {
        id: item.id ?? 'custom-new-1',
        name: item.name,
        gridSize: item.gridSize,
        pixels: item.pixels,
        updatedAt: 1_765_800_123_000,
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
      value: { imported: 2, skipped: 1 }
    })),
    onExportSinglePng: vi.fn<PixelAvatarStudioAdapter['onExportSinglePng']>(),
    ...overrides
  }
}

it('remix-creates-new-library-item', () => {
  const adapter = createAdapter()
  render(<PixelAvatarStudioDialog open onOpenChange={() => {}} adapter={adapter} locale="en" />)

  fireEvent.click(screen.getByTestId('gallery-card-luffy'))
  fireEvent.click(
    screen.getByRole('button', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.actionRemixInEditor })
  )

  // Remix mode must never offer overwrite for a built-in preset
  expect(
    screen.queryByRole('button', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.actionSaveOverwrite })
  ).toBeNull()

  fireEvent.click(
    screen.getByRole('button', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.actionSaveToLibrary })
  )

  expect(adapter.onSaveCustomAvatar).toHaveBeenCalledTimes(1)
  expect(adapter.onSaveCustomAvatar).toHaveBeenCalledWith(
    expect.objectContaining({
      id: undefined,
      mode: 'create',
      sourcePresetId: 'luffy',
      gridSize: 12
    })
  )
})

it('shows-error-and-keeps-draft-on-write-failure', () => {
  const adapter = createAdapter({
    onSaveCustomAvatar: vi.fn<PixelAvatarStudioAdapter['onSaveCustomAvatar']>(() => ({
      ok: false,
      error: 'quota_exceeded',
      message: 'Local storage quota exceeded (5 MiB).'
    }))
  })

  render(
    <PixelAvatarStudioDialog
      open
      onOpenChange={() => {}}
      adapter={adapter}
      initialTab="editor"
      locale="en"
    />
  )

  // Paint a pixel and set a custom artwork name before triggering failed save
  fireEvent.click(screen.getByRole('button', { name: '#d44c59' }))
  fireEvent.pointerDown(screen.getByTestId('pixel-cell-1-1'), { button: 0, buttons: 1 })
  fireEvent.pointerUp(window)

  const nameInput = screen.getByLabelText(EN_PIXEL_AVATAR_STUDIO_LABELS.editorArtworkNameField)
  fireEvent.change(nameInput, { target: { value: 'Preserved Draft Hero' } })

  fireEvent.click(
    screen.getByRole('button', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.actionSaveToLibrary })
  )

  const banner = screen.getByTestId('pixel-write-failure-banner')
  expect(banner.textContent).toContain('Local storage quota exceeded (5 MiB).')

  // Canvas draft and name must remain completely intact and dialog stays open
  expect(screen.getByRole('dialog')).toBeTruthy()
  expect(screen.getByTestId('pixel-cell-1-1').getAttribute('data-color')).toBe('#d44c59')
  expect(nameInput).toHaveProperty('value', 'Preserved Draft Hero')
})

it('disables-bot-writes-when-offline-or-readonly', () => {
  const adapter = createAdapter({
    isBotReadOnlyOrOffline: true,
    canResetToDefault: true
  })

  render(<PixelAvatarStudioDialog open onOpenChange={() => {}} adapter={adapter} locale="en" />)

  const applyGalleryButton = screen.getByRole('button', {
    name: EN_PIXEL_AVATAR_STUDIO_LABELS.actionApplyToBot
  })
  const resetButton = screen.getByTestId('studio-reset-default-button')
  expect(applyGalleryButton).toHaveProperty('disabled', true)
  expect(resetButton).toHaveProperty('disabled', true)

  // Still allows remixing / offline drawing and saving to local library
  fireEvent.click(
    screen.getByRole('button', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.actionRemixInEditor })
  )

  const saveAndApplyButton = screen.getByRole('button', {
    name: EN_PIXEL_AVATAR_STUDIO_LABELS.actionSaveAndApply
  })
  const saveLocalButton = screen.getByRole('button', {
    name: EN_PIXEL_AVATAR_STUDIO_LABELS.actionSaveToLibrary
  })
  expect(saveAndApplyButton).toHaveProperty('disabled', true)
  expect(saveLocalButton).toHaveProperty('disabled', false)

  fireEvent.click(saveLocalButton)
  expect(adapter.onSaveCustomAvatar).toHaveBeenCalledTimes(1)
  expect(adapter.onApplyPixelAvatar).not.toHaveBeenCalled()
})

it('filters gallery categories, applies selected preset, and highlights active bot avatar', async () => {
  const onOpenChange = vi.fn()
  const adapter = createAdapter({
    currentBotAvatarSource: {
      kind: 'preset',
      sourceId: 'miku',
      gridSize: 12,
      avatarVersion: 'v1',
      updatedAt: 1_765_800_000_000
    }
  })

  render(<PixelAvatarStudioDialog open onOpenChange={onOpenChange} adapter={adapter} locale="en" />)

  expect(screen.getByTestId('gallery-card-miku').getAttribute('data-active-bot')).toBe('true')

  fireEvent.click(screen.getByTestId('gallery-category-classic'))
  expect(screen.queryByTestId('gallery-card-luffy')).toBeNull()
  expect(screen.getByTestId('gallery-card-cyber-twintails')).toBeTruthy()

  fireEvent.click(
    screen.getByRole('button', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.actionApplyToBot })
  )

  await waitFor(() =>
    expect(adapter.onApplyPixelAvatar).toHaveBeenCalledWith(
      expect.objectContaining({
        gridSize: 12,
        sourceKind: 'preset',
        sourceId: 'cyber-twintails'
      })
    )
  )
  expect(onOpenChange).toHaveBeenCalledWith(false)
})

it('offers overwrite and save-as-new when editing an existing custom artwork', () => {
  const savedItem = makeCustomItem('custom-42', 'Star Cat')
  const adapter = createAdapter({ customLibrary: [savedItem] })

  render(
    <PixelAvatarStudioDialog
      open
      onOpenChange={() => {}}
      adapter={adapter}
      initialEditCustomId="custom-42"
      locale="en"
    />
  )

  fireEvent.click(
    screen.getByRole('button', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.actionSaveOverwrite })
  )
  expect(adapter.onSaveCustomAvatar).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({
      id: 'custom-42',
      mode: 'overwrite',
      name: 'Star Cat'
    })
  )

  fireEvent.click(
    screen.getByRole('button', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.actionSaveAsNew })
  )
  expect(adapter.onSaveCustomAvatar).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({
      id: undefined,
      mode: 'create',
      name: 'Star Cat'
    })
  )
})

it('supports library inline rename, delete, JSON import feedback, and reset-to-default error handling', async () => {
  const savedItem = makeCustomItem('custom-7', 'Retro Bot')
  const adapter = createAdapter({
    customLibrary: [savedItem],
    onResetToDefault: vi.fn(async () => ({ ok: false, errorMessage: 'Host unreachable' }))
  })

  render(
    <PixelAvatarStudioDialog
      open
      onOpenChange={() => {}}
      adapter={adapter}
      initialTab="library"
      locale="en"
    />
  )

  // Inline rename
  fireEvent.click(
    screen.getByRole('button', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.libraryActionRename })
  )
  const renameInput = screen.getByLabelText(EN_PIXEL_AVATAR_STUDIO_LABELS.libraryRenameAria)
  fireEvent.change(renameInput, { target: { value: 'Neon Bot' } })
  fireEvent.click(
    screen.getByRole('button', { name: EN_PIXEL_AVATAR_STUDIO_LABELS.libraryActionSaveName })
  )
  expect(adapter.onRenameCustomAvatar).toHaveBeenCalledWith('custom-7', 'Neon Bot')

  // Import JSON backup shows imported/skipped counts
  const fileInput = screen.getByTestId('pixel-library-import-input')
  const jsonFile = new File(['{}'], 'backup.json', { type: 'application/json' })
  fireEvent.change(fileInput, { target: { files: [jsonFile] } })
  await waitFor(() => expect(screen.getByText(/Imported 2 items, skipped 1 items/)).toBeTruthy())

  // Delete item requires hold confirmation (accidental click or early release must not delete)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const deleteBtn = screen.getByRole('button', {
      name: EN_PIXEL_AVATAR_STUDIO_LABELS.libraryActionDelete
    })
    fireEvent.click(deleteBtn)
    expect(adapter.onDeleteCustomAvatar).not.toHaveBeenCalled()

    const pointer = { button: 0, pointerId: 1, isPrimary: true }
    fireEvent.pointerDown(deleteBtn, pointer)
    act(() => {
      vi.advanceTimersByTime(400)
    })
    fireEvent.pointerUp(deleteBtn, pointer)
    expect(adapter.onDeleteCustomAvatar).not.toHaveBeenCalled()

    fireEvent.pointerDown(deleteBtn, pointer)
    act(() => {
      vi.advanceTimersByTime(800)
    })
    expect(adapter.onDeleteCustomAvatar).toHaveBeenCalledWith('custom-7')
  } finally {
    vi.useRealTimers()
  }

  // Reset to default error shows inline alert
  fireEvent.click(screen.getByTestId('studio-reset-default-button'))
  await waitFor(() => expect(screen.getByText('Host unreachable')).toBeTruthy())
})
