import type {
  AnimePixelCategory,
  PixelAvatarStudioLabels,
  PixelAvatarStudioTextResolver,
  PixelGridSize,
  PixelSpriteEntry
} from './pixel-avatar-studio-contract'
import {
  EN_PIXEL_AVATAR_STUDIO_LABELS,
  ZH_PIXEL_AVATAR_STUDIO_LABELS
} from './pixel-avatar-studio-default-copy'

export { EN_PIXEL_AVATAR_STUDIO_LABELS, ZH_PIXEL_AVATAR_STUDIO_LABELS }

export function isChineseLocale(locale: string | undefined): boolean {
  return typeof locale === 'string' && locale.toLowerCase().startsWith('zh')
}

export function resolvePixelAvatarStudioLabels(
  locale: string | undefined,
  overrides?: Partial<PixelAvatarStudioLabels>,
  resolveText?: PixelAvatarStudioTextResolver
): PixelAvatarStudioLabels {
  const base = isChineseLocale(locale)
    ? ZH_PIXEL_AVATAR_STUDIO_LABELS
    : EN_PIXEL_AVATAR_STUDIO_LABELS
  if (!overrides && !resolveText) {
    return base
  }
  const pick = <K extends keyof PixelAvatarStudioLabels>(
    field: K,
    keySuffix: string
  ): PixelAvatarStudioLabels[K] => {
    const override = overrides?.[field]
    if (override !== undefined) {
      return override
    }
    return resolveText ? resolveText(`pixelAvatars.studio.${keySuffix}`, base[field]) : base[field]
  }
  return {
    studioHeading: pick('studioHeading', 'heading'),
    studioSummary: pick('studioSummary', 'summary'),
    tabGallery: pick('tabGallery', 'tabGallery'),
    tabEditor: pick('tabEditor', 'tabEditor'),
    tabLibrary: pick('tabLibrary', 'tabLibrary'),
    actionEditCurrentCustom: pick('actionEditCurrentCustom', 'editCurrentCustom'),
    actionResetDefault: pick('actionResetDefault', 'resetDefault'),
    actionResetting: pick('actionResetting', 'resetting'),
    actionClose: pick('actionClose', 'close'),
    categoryAll: pick('categoryAll', 'categoryAll'),
    categoryShonen: pick('categoryShonen', 'categoryShonen'),
    categoryHero: pick('categoryHero', 'categoryHero'),
    categoryHeroine: pick('categoryHeroine', 'categoryHeroine'),
    categoryMascot: pick('categoryMascot', 'categoryMascot'),
    categoryClassic: pick('categoryClassic', 'categoryClassic'),
    activeOnBotTag: pick('activeOnBotTag', 'activeOnBotTag'),
    galleryEmptyNotice: pick('galleryEmptyNotice', 'galleryEmptyNotice'),
    previewHeading: pick('previewHeading', 'previewHeading'),
    previewSurfaceLight: pick('previewSurfaceLight', 'previewSurfaceLight'),
    previewSurfaceDark: pick('previewSurfaceDark', 'previewSurfaceDark'),
    previewShapeRounded: pick('previewShapeRounded', 'previewShapeRounded'),
    previewShapeCircle: pick('previewShapeCircle', 'previewShapeCircle'),
    actionApplyToBot: pick('actionApplyToBot', 'actionApplyToBot'),
    actionApplying: pick('actionApplying', 'actionApplying'),
    actionRemixInEditor: pick('actionRemixInEditor', 'actionRemixInEditor'),
    readOnlyOrOfflineNotice: pick('readOnlyOrOfflineNotice', 'readOnlyOrOfflineNotice'),
    applyFailedFallback: pick('applyFailedFallback', 'applyFailedFallback'),
    resetFailedFallback: pick('resetFailedFallback', 'resetFailedFallback'),
    resetSucceededNotice: pick('resetSucceededNotice', 'resetSucceededNotice'),
    editorGrid12: pick('editorGrid12', 'editorGrid12'),
    editorGrid16: pick('editorGrid16', 'editorGrid16'),
    editorStartBlank: pick('editorStartBlank', 'editorStartBlank'),
    editorLoadPresetHint: pick('editorLoadPresetHint', 'editorLoadPresetHint'),
    editorImportImage: pick('editorImportImage', 'editorImportImage'),
    editorToolBrush: pick('editorToolBrush', 'editorToolBrush'),
    editorToolEraser: pick('editorToolEraser', 'editorToolEraser'),
    editorToolFill: pick('editorToolFill', 'editorToolFill'),
    editorToolEyedropper: pick('editorToolEyedropper', 'editorToolEyedropper'),
    editorMirrorToggle: pick('editorMirrorToggle', 'editorMirrorToggle'),
    editorGridToggle: pick('editorGridToggle', 'editorGridToggle'),
    editorUndo: pick('editorUndo', 'editorUndo'),
    editorRedo: pick('editorRedo', 'editorRedo'),
    editorClearCanvas: pick('editorClearCanvas', 'editorClearCanvas'),
    editorFillPastelBg: pick('editorFillPastelBg', 'editorFillPastelBg'),
    editorRightClickHint: pick('editorRightClickHint', 'editorRightClickHint'),
    editorCanvasAria: pick('editorCanvasAria', 'editorCanvasAria'),
    editorCellTransparent: pick('editorCellTransparent', 'editorCellTransparent'),
    editorCellRowLabel: pick('editorCellRowLabel', 'editorCellRowLabel'),
    editorCellColumnLabel: pick('editorCellColumnLabel', 'editorCellColumnLabel'),
    editorCellPickedPrefix: pick('editorCellPickedPrefix', 'editorCellPickedPrefix'),
    editorPaletteHeading: pick('editorPaletteHeading', 'editorPaletteHeading'),
    editorCustomColorAria: pick('editorCustomColorAria', 'editorCustomColorAria'),
    editorCustomColorButton: pick('editorCustomColorButton', 'editorCustomColorButton'),
    editorCustomColorHexLabel: pick('editorCustomColorHexLabel', 'editorCustomColorHexLabel'),
    editorCustomColorInvalidHex: pick('editorCustomColorInvalidHex', 'editorCustomColorInvalidHex'),
    editorOriginBlankTag: pick('editorOriginBlankTag', 'editorOriginBlankTag'),
    editorOriginRemixTag: pick('editorOriginRemixTag', 'editorOriginRemixTag'),
    editorOriginCustomTag: pick('editorOriginCustomTag', 'editorOriginCustomTag'),
    editorRemixCreatesNewNote: pick('editorRemixCreatesNewNote', 'editorRemixCreatesNewNote'),
    editorArtworkNameField: pick('editorArtworkNameField', 'editorArtworkNameField'),
    editorArtworkNameHint: pick('editorArtworkNameHint', 'editorArtworkNameHint'),
    editorDefaultArtworkName: pick('editorDefaultArtworkName', 'editorDefaultArtworkName'),
    editorRemixNameSuffix: pick('editorRemixNameSuffix', 'editorRemixNameSuffix'),
    actionSaveToLibrary: pick('actionSaveToLibrary', 'actionSaveToLibrary'),
    actionSaveAndApply: pick('actionSaveAndApply', 'actionSaveAndApply'),
    actionSaveOverwrite: pick('actionSaveOverwrite', 'actionSaveOverwrite'),
    actionSaveAsNew: pick('actionSaveAsNew', 'actionSaveAsNew'),
    actionExportPng: pick('actionExportPng', 'actionExportPng'),
    savedToLibraryNotice: pick('savedToLibraryNotice', 'savedToLibraryNotice'),
    writeFailureHeading: pick('writeFailureHeading', 'writeFailureHeading'),
    writeFailureBackupHint: pick('writeFailureBackupHint', 'writeFailureBackupHint'),
    writeFailureExportJson: pick('writeFailureExportJson', 'writeFailureExportJson'),
    importPanelHeading: pick('importPanelHeading', 'importPanelHeading'),
    importPanelHint: pick('importPanelHint', 'importPanelHint'),
    importChooseImage: pick('importChooseImage', 'importChooseImage'),
    importChangeImage: pick('importChangeImage', 'importChangeImage'),
    importZoomField: pick('importZoomField', 'importZoomField'),
    importOffsetXField: pick('importOffsetXField', 'importOffsetXField'),
    importOffsetYField: pick('importOffsetYField', 'importOffsetYField'),
    importQuantizeHeading: pick('importQuantizeHeading', 'importQuantizeHeading'),
    importQuantizeOriginal: pick('importQuantizeOriginal', 'importQuantizeOriginal'),
    importQuantize16: pick('importQuantize16', 'importQuantize16'),
    importQuantize8: pick('importQuantize8', 'importQuantize8'),
    importPreviewHeading: pick('importPreviewHeading', 'importPreviewHeading'),
    importConfirmToCanvas: pick('importConfirmToCanvas', 'importConfirmToCanvas'),
    importCancel: pick('importCancel', 'importCancel'),
    importErrTooLarge: pick('importErrTooLarge', 'importErrTooLarge'),
    importErrDimensionsTooLarge: pick('importErrDimensionsTooLarge', 'importErrDimensionsTooLarge'),
    importErrSvgRejected: pick('importErrSvgRejected', 'importErrSvgRejected'),
    importErrInvalidType: pick('importErrInvalidType', 'importErrInvalidType'),
    importErrDecodeFailed: pick('importErrDecodeFailed', 'importErrDecodeFailed'),
    importDecodingNotice: pick('importDecodingNotice', 'importDecodingNotice'),
    unsavedDraftHeading: pick('unsavedDraftHeading', 'unsavedDraftHeading'),
    unsavedDraftBody: pick('unsavedDraftBody', 'unsavedDraftBody'),
    failedDraftDiscardHeading: pick('failedDraftDiscardHeading', 'failedDraftDiscardHeading'),
    failedDraftDiscardBody: pick('failedDraftDiscardBody', 'failedDraftDiscardBody'),
    actionKeepDraft: pick('actionKeepDraft', 'actionKeepDraft'),
    actionDiscardDraft: pick('actionDiscardDraft', 'actionDiscardDraft'),
    libraryHeading: pick('libraryHeading', 'libraryHeading'),
    libraryNewBlank: pick('libraryNewBlank', 'libraryNewBlank'),
    libraryExportJson: pick('libraryExportJson', 'libraryExportJson'),
    libraryImportJson: pick('libraryImportJson', 'libraryImportJson'),
    libraryEmptyHeading: pick('libraryEmptyHeading', 'libraryEmptyHeading'),
    libraryEmptyHint: pick('libraryEmptyHint', 'libraryEmptyHint'),
    libraryActionApply: pick('libraryActionApply', 'libraryActionApply'),
    libraryActionEdit: pick('libraryActionEdit', 'libraryActionEdit'),
    libraryActionRename: pick('libraryActionRename', 'libraryActionRename'),
    libraryActionSaveName: pick('libraryActionSaveName', 'libraryActionSaveName'),
    libraryActionCancelRename: pick('libraryActionCancelRename', 'libraryActionCancelRename'),
    libraryActionExportPng: pick('libraryActionExportPng', 'libraryActionExportPng'),
    libraryActionDelete: pick('libraryActionDelete', 'libraryActionDelete'),
    libraryRenameAria: pick('libraryRenameAria', 'libraryRenameAria'),
    libraryImportSuccessPrefix: pick('libraryImportSuccessPrefix', 'libraryImportSuccessPrefix'),
    libraryImportSkippedSeparator: pick(
      'libraryImportSkippedSeparator',
      'libraryImportSkippedSeparator'
    ),
    libraryImportSkippedSuffix: pick('libraryImportSkippedSuffix', 'libraryImportSkippedSuffix'),
    libraryImportFailedFallback: pick('libraryImportFailedFallback', 'libraryImportFailedFallback')
  }
}

export function getPresetDisplayName(entry: PixelSpriteEntry, locale: string | undefined): string {
  return isChineseLocale(locale) ? entry.name : entry.nameEn
}

export function getPresetDisplaySeries(
  entry: PixelSpriteEntry,
  locale: string | undefined
): string {
  return isChineseLocale(locale) ? entry.series : entry.seriesEn
}

export function getCategoryLabel(
  category: AnimePixelCategory | 'all',
  labels: PixelAvatarStudioLabels
): string {
  switch (category) {
    case 'all':
      return labels.categoryAll
    case 'shonen':
      return labels.categoryShonen
    case 'hero':
      return labels.categoryHero
    case 'heroine':
      return labels.categoryHeroine
    case 'mascot':
      return labels.categoryMascot
    case 'classic':
      return labels.categoryClassic
  }
}

export function formatGridBadge(gridSize: PixelGridSize): string {
  return `${gridSize}×${gridSize}`
}

export function formatImportResultSummary(
  labels: PixelAvatarStudioLabels,
  imported: number,
  skipped: number
): string {
  return `${labels.libraryImportSuccessPrefix} ${imported} ${labels.libraryImportSkippedSeparator} ${skipped} ${labels.libraryImportSkippedSuffix}`
}

export function formatPixelCellLabel(
  labels: PixelAvatarStudioLabels,
  x: number,
  y: number,
  color: string | null
): string {
  const value = color ?? labels.editorCellTransparent
  if (labels.editorCellRowLabel === '第') {
    return `第 ${y + 1} 行，第 ${x + 1} ${labels.editorCellColumnLabel}，${value}`
  }
  return `${labels.editorCellRowLabel} ${y + 1}, ${labels.editorCellColumnLabel} ${x + 1}, ${value}`
}

export function formatPixelColorPickedLabel(
  labels: PixelAvatarStudioLabels,
  x: number,
  y: number,
  color: string
): string {
  if (labels.editorCellRowLabel === '第') {
    return `第 ${y + 1} 行，第 ${x + 1} ${labels.editorCellColumnLabel}，${labels.editorCellPickedPrefix} ${color}`
  }
  return `${labels.editorCellRowLabel} ${y + 1}, ${labels.editorCellColumnLabel} ${x + 1}, ${labels.editorCellPickedPrefix} ${color}`
}

export function formatLibraryTimestamp(timestamp: number, locale: string | undefined): string {
  try {
    return new Intl.DateTimeFormat(locale || undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    }).format(new Date(timestamp))
  } catch {
    return ''
  }
}
