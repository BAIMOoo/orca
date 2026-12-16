import { useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { PixelAvatarStudioLabels } from './ui/pixel-avatar-studio-contract'

export function usePixelAvatarStudioLabels(): PixelAvatarStudioLabels {
  const t = useTranslate()
  return useMemo(
    () => ({
      studioHeading: t('pixelAvatars.studio.heading', 'Pixel Avatar Studio'),
      studioSummary: t(
        'pixelAvatars.studio.summary',
        'Pick an anime pixel character, paint on a 12×12 or 16×16 canvas, or manage your personal drawn library.'
      ),
      tabGallery: t('pixelAvatars.studio.tabGallery', 'Pixel Gallery'),
      tabEditor: t('pixelAvatars.studio.tabEditor', 'Pixel Editor'),
      tabLibrary: t('pixelAvatars.studio.tabLibrary', 'My Drawn Library'),
      actionEditCurrentCustom: t(
        'pixelAvatars.studio.editCurrentCustom',
        'Edit current pixel avatar'
      ),
      actionResetDefault: t('pixelAvatars.studio.resetDefault', 'Reset to default avatar'),
      actionResetting: t('pixelAvatars.studio.resetting', 'Resetting…'),
      actionClose: t('pixelAvatars.studio.close', 'Close'),
      categoryAll: t('pixelAvatars.studio.categoryAll', 'All'),
      categoryShonen: t('pixelAvatars.studio.categoryShonen', 'Shonen'),
      categoryHero: t('pixelAvatars.studio.categoryHero', 'Heroes'),
      categoryHeroine: t('pixelAvatars.studio.categoryHeroine', 'Heroines'),
      categoryMascot: t('pixelAvatars.studio.categoryMascot', 'Mascots'),
      categoryClassic: t('pixelAvatars.studio.categoryClassic', 'Classic'),
      activeOnBotTag: t('pixelAvatars.studio.activeOnBotTag', 'Active'),
      galleryEmptyNotice: t(
        'pixelAvatars.studio.galleryEmptyNotice',
        'No pixel characters in this category.'
      ),
      previewHeading: t('pixelAvatars.studio.previewHeading', 'Live Multi-Size Preview'),
      previewSurfaceLight: t('pixelAvatars.studio.previewSurfaceLight', 'Light'),
      previewSurfaceDark: t('pixelAvatars.studio.previewSurfaceDark', 'Dark'),
      previewShapeRounded: t('pixelAvatars.studio.previewShapeRounded', 'Rounded'),
      previewShapeCircle: t('pixelAvatars.studio.previewShapeCircle', 'Circle'),
      actionApplyToBot: t('pixelAvatars.studio.actionApplyToBot', 'Apply to current Bot'),
      actionApplying: t('pixelAvatars.studio.actionApplying', 'Applying…'),
      actionRemixInEditor: t('pixelAvatars.studio.actionRemixInEditor', 'Remix in Editor'),
      readOnlyOrOfflineNotice: t(
        'pixelAvatars.studio.readOnlyOrOfflineNotice',
        'This Bot is offline or read-only. You can still draw and save locally to My Drawn Library.'
      ),
      applyFailedFallback: t(
        'pixelAvatars.studio.applyFailedFallback',
        'Could not apply pixel avatar. Try again.'
      ),
      resetFailedFallback: t(
        'pixelAvatars.studio.resetFailedFallback',
        'Could not reset to default avatar. Try again.'
      ),
      resetSucceededNotice: t(
        'pixelAvatars.studio.resetSucceededNotice',
        'Reset to default avatar.'
      ),
      editorGrid12: t('pixelAvatars.studio.editorGrid12', '12×12 (Default)'),
      editorGrid16: t('pixelAvatars.studio.editorGrid16', '16×16 (Fine)'),
      editorStartBlank: t('pixelAvatars.studio.editorStartBlank', 'Blank canvas'),
      editorLoadPresetHint: t('pixelAvatars.studio.editorLoadPresetHint', 'Remix a preset…'),
      editorImportImage: t('pixelAvatars.studio.editorImportImage', 'Image to pixel'),
      editorToolBrush: t('pixelAvatars.studio.editorToolBrush', 'Brush (B)'),
      editorToolEraser: t('pixelAvatars.studio.editorToolEraser', 'Eraser (E)'),
      editorToolFill: t('pixelAvatars.studio.editorToolFill', 'Bucket fill (G)'),
      editorToolEyedropper: t('pixelAvatars.studio.editorToolEyedropper', 'Eyedropper (I)'),
      editorMirrorToggle: t('pixelAvatars.studio.editorMirrorToggle', 'Horizontal mirror (M)'),
      editorGridToggle: t('pixelAvatars.studio.editorGridToggle', 'Toggle grid lines'),
      editorUndo: t('pixelAvatars.studio.editorUndo', 'Undo'),
      editorRedo: t('pixelAvatars.studio.editorRedo', 'Redo'),
      editorClearCanvas: t('pixelAvatars.studio.editorClearCanvas', 'Clear canvas'),
      editorFillPastelBg: t(
        'pixelAvatars.studio.editorFillPastelBg',
        'Fill soft pastel background'
      ),
      editorRightClickHint: t(
        'pixelAvatars.studio.editorRightClickHint',
        'Drag to draw, right-click to erase; arrow keys move cell focus'
      ),
      editorCanvasAria: t('pixelAvatars.studio.editorCanvasAria', 'Pixel avatar drawing canvas'),
      editorCellTransparent: t('pixelAvatars.studio.editorCellTransparent', 'transparent'),
      editorCellRowLabel: t('pixelAvatars.studio.editorCellRowLabel', 'Row'),
      editorCellColumnLabel: t('pixelAvatars.studio.editorCellColumnLabel', 'Column'),
      editorCellPickedPrefix: t('pixelAvatars.studio.editorCellPickedPrefix', 'Picked color'),
      editorPaletteHeading: t('pixelAvatars.studio.editorPaletteHeading', 'Anime Palette'),
      editorCustomColorAria: t('pixelAvatars.studio.editorCustomColorAria', 'Custom Hex color'),
      editorCustomColorButton: t('pixelAvatars.studio.editorCustomColorButton', 'Custom'),
      editorCustomColorHexLabel: t('pixelAvatars.studio.editorCustomColorHexLabel', 'Hex'),
      editorCustomColorInvalidHex: t(
        'pixelAvatars.studio.editorCustomColorInvalidHex',
        'Enter a valid 6-digit hex color (e.g. #2b3040).'
      ),
      editorOriginBlankTag: t('pixelAvatars.studio.editorOriginBlankTag', 'New blank artwork'),
      editorOriginRemixTag: t(
        'pixelAvatars.studio.editorOriginRemixTag',
        'Gallery remix (saves as new)'
      ),
      editorOriginCustomTag: t(
        'pixelAvatars.studio.editorOriginCustomTag',
        'Editing library artwork'
      ),
      editorRemixCreatesNewNote: t(
        'pixelAvatars.studio.editorRemixCreatesNewNote',
        'Remixing a preset always saves a new item in My Drawn Library and never overwrites built-ins.'
      ),
      editorArtworkNameField: t('pixelAvatars.studio.editorArtworkNameField', 'Artwork name'),
      editorArtworkNameHint: t(
        'pixelAvatars.studio.editorArtworkNameHint',
        'e.g. Cyber Twintails Remix'
      ),
      editorDefaultArtworkName: t(
        'pixelAvatars.studio.editorDefaultArtworkName',
        'Untitled Pixel Avatar'
      ),
      editorRemixNameSuffix: t('pixelAvatars.studio.editorRemixNameSuffix', 'Remix'),
      actionSaveToLibrary: t('pixelAvatars.studio.actionSaveToLibrary', 'Save to My Library'),
      actionSaveAndApply: t('pixelAvatars.studio.actionSaveAndApply', 'Save & Apply to Bot'),
      actionSaveOverwrite: t('pixelAvatars.studio.actionSaveOverwrite', 'Save Overwrite'),
      actionSaveAsNew: t('pixelAvatars.studio.actionSaveAsNew', 'Save as New'),
      actionExportPng: t('pixelAvatars.studio.actionExportPng', 'Export 576×576 PNG'),
      savedToLibraryNotice: t(
        'pixelAvatars.studio.savedToLibraryNotice',
        'Saved to My Drawn Library.'
      ),
      writeFailureHeading: t(
        'pixelAvatars.studio.writeFailureHeading',
        'Could not save to library — your canvas draft is still intact'
      ),
      writeFailureBackupHint: t(
        'pixelAvatars.studio.writeFailureBackupHint',
        'Export a 576×576 PNG or JSON backup now to keep your work safe.'
      ),
      writeFailureExportJson: t('pixelAvatars.studio.writeFailureExportJson', 'Export JSON backup'),
      importPanelHeading: t('pixelAvatars.studio.importPanelHeading', 'Image to Pixel Import'),
      importPanelHint: t(
        'pixelAvatars.studio.importPanelHint',
        'PNG / JPEG / WebP / GIF up to 10 MiB (SVG blocked). Crop square and refine on canvas.'
      ),
      importChooseImage: t('pixelAvatars.studio.importChooseImage', 'Choose local image'),
      importChangeImage: t('pixelAvatars.studio.importChangeImage', 'Choose another image'),
      importZoomField: t('pixelAvatars.studio.importZoomField', 'Zoom'),
      importOffsetXField: t('pixelAvatars.studio.importOffsetXField', 'Horizontal offset'),
      importOffsetYField: t('pixelAvatars.studio.importOffsetYField', 'Vertical offset'),
      importQuantizeHeading: t('pixelAvatars.studio.importQuantizeHeading', 'Color style'),
      importQuantizeOriginal: t('pixelAvatars.studio.importQuantizeOriginal', 'Original'),
      importQuantize16: t('pixelAvatars.studio.importQuantize16', '16-Color Anime'),
      importQuantize8: t('pixelAvatars.studio.importQuantize8', '8-Color Retro'),
      importPreviewHeading: t('pixelAvatars.studio.importPreviewHeading', 'Live Pixel Preview'),
      importConfirmToCanvas: t('pixelAvatars.studio.importConfirmToCanvas', 'Load into Editor'),
      importCancel: t('pixelAvatars.studio.importCancel', 'Back to Editor'),
      importErrTooLarge: t(
        'pixelAvatars.studio.importErrTooLarge',
        'Image exceeds the 10 MiB limit. Choose a smaller bitmap.'
      ),
      importErrDimensionsTooLarge: t(
        'pixelAvatars.studio.importErrDimensionsTooLarge',
        'Image dimensions exceed the safety limit (max 32,768px per side and 32M pixels). Resize the image and try again.'
      ),
      importErrSvgRejected: t(
        'pixelAvatars.studio.importErrSvgRejected',
        'SVG files are blocked for safety. Choose a PNG, JPEG, or WebP bitmap.'
      ),
      importErrInvalidType: t(
        'pixelAvatars.studio.importErrInvalidType',
        'Unsupported image format. Choose PNG, JPEG, WebP, GIF, or BMP.'
      ),
      importErrDecodeFailed: t(
        'pixelAvatars.studio.importErrDecodeFailed',
        'Could not decode image. Verify the file is intact.'
      ),
      importDecodingNotice: t('pixelAvatars.studio.importDecodingNotice', 'Decoding image…'),
      unsavedDraftHeading: t(
        'pixelAvatars.studio.unsavedDraftHeading',
        'You have unsaved editor changes'
      ),
      unsavedDraftBody: t(
        'pixelAvatars.studio.unsavedDraftBody',
        'Continuing will discard your unsaved pixels and artwork name.'
      ),
      failedDraftDiscardHeading: t(
        'pixelAvatars.studio.failedDraftDiscardHeading',
        'Your draft could not be saved yet'
      ),
      failedDraftDiscardBody: t(
        'pixelAvatars.studio.failedDraftDiscardBody',
        'Continuing will discard this canvas draft. Keep editing to retry or export a backup first.'
      ),
      actionKeepDraft: t('pixelAvatars.studio.actionKeepDraft', 'Keep draft'),
      actionDiscardDraft: t('pixelAvatars.studio.actionDiscardDraft', 'Discard and continue'),
      libraryHeading: t('pixelAvatars.studio.libraryHeading', 'My Drawn Artworks'),
      libraryNewBlank: t('pixelAvatars.studio.libraryNewBlank', 'New blank canvas'),
      libraryExportJson: t('pixelAvatars.studio.libraryExportJson', 'Export JSON backup'),
      libraryImportJson: t('pixelAvatars.studio.libraryImportJson', 'Import JSON backup'),
      libraryEmptyHeading: t(
        'pixelAvatars.studio.libraryEmptyHeading',
        'No saved pixel artworks yet'
      ),
      libraryEmptyHint: t(
        'pixelAvatars.studio.libraryEmptyHint',
        'Start from a blank canvas, remix a gallery preset, or import a JSON backup.'
      ),
      libraryActionApply: t('pixelAvatars.studio.libraryActionApply', 'Apply to Bot'),
      libraryActionEdit: t('pixelAvatars.studio.libraryActionEdit', 'Edit'),
      libraryActionRename: t('pixelAvatars.studio.libraryActionRename', 'Rename'),
      libraryActionSaveName: t('pixelAvatars.studio.libraryActionSaveName', 'Save'),
      libraryActionCancelRename: t('pixelAvatars.studio.libraryActionCancelRename', 'Cancel'),
      libraryActionExportPng: t('pixelAvatars.studio.libraryActionExportPng', 'Export PNG'),
      libraryActionDelete: t('pixelAvatars.studio.libraryActionDelete', 'Delete'),
      libraryRenameAria: t('pixelAvatars.studio.libraryRenameAria', 'Rename artwork input'),
      libraryImportSuccessPrefix: t('pixelAvatars.studio.libraryImportSuccessPrefix', 'Imported'),
      libraryImportSkippedSeparator: t(
        'pixelAvatars.studio.libraryImportSkippedSeparator',
        'items, skipped'
      ),
      libraryImportSkippedSuffix: t('pixelAvatars.studio.libraryImportSkippedSuffix', 'items'),
      libraryImportFailedFallback: t(
        'pixelAvatars.studio.libraryImportFailedFallback',
        'Could not import JSON backup.'
      )
    }),
    [t]
  )
}
