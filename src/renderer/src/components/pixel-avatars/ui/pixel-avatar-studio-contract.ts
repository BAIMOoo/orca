import type React from 'react'
import type { ForkPresenceState } from '@/components/fork-motion'

export type PixelGridSize = 12 | 16

export type PixelMatrix = readonly (readonly (string | null)[])[]

export type AnimePixelCategory = 'shonen' | 'hero' | 'heroine' | 'mascot' | 'classic'

export type ImageQuantizeMode = 'original' | '16' | '8'

export type PixelSpriteEntry = {
  readonly id: string
  readonly name: string
  readonly nameEn: string
  readonly series: string
  readonly seriesEn: string
  readonly category: AnimePixelCategory
  readonly gridSize: 12
  readonly palette: Readonly<Record<string, string>>
  readonly grid: readonly string[]
}

export type CustomPixelAvatarItem = {
  readonly id: string
  readonly name: string
  readonly gridSize: PixelGridSize
  readonly pixels: PixelMatrix
  readonly updatedAt: number
  readonly sourcePresetId?: string
}

export type BotPixelAvatarSource = {
  readonly kind: 'preset' | 'custom'
  readonly sourceId: string
  readonly gridSize: PixelGridSize
  readonly avatarVersion: string
  readonly updatedAt: number
}

export type PixelLibraryWriteError = 'quota_exceeded' | 'storage_unavailable' | 'validation_failed'

export type PixelLibraryWriteResult<T = void> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false
      readonly error: PixelLibraryWriteError
      readonly message: string
    }

export type ImageCropParams = {
  readonly zoom: number
  readonly offsetX: number
  readonly offsetY: number
}

export type ExportLibraryJsonOptions = {
  readonly extraDraft?: CustomPixelAvatarItem
}

export type PixelAvatarStudioAdapter = {
  readonly animePresets: readonly PixelSpriteEntry[]
  readonly classicPresets: readonly PixelSpriteEntry[]
  readonly customLibrary: readonly CustomPixelAvatarItem[]
  readonly currentBotAvatarSource?: BotPixelAvatarSource | null
  readonly canResetToDefault: boolean
  readonly isBotReadOnlyOrOffline?: boolean
  readonly onApplyPixelAvatar: (payload: {
    readonly gridSize: PixelGridSize
    readonly pixels: PixelMatrix
    readonly sourceKind: 'preset' | 'custom'
    readonly sourceId: string
  }) => Promise<{ readonly ok: boolean; readonly errorMessage?: string }>
  readonly onResetToDefault?: () => Promise<{
    readonly ok: boolean
    readonly errorMessage?: string
  }>
  readonly onSaveCustomAvatar: (item: {
    readonly id?: string
    readonly name: string
    readonly gridSize: PixelGridSize
    readonly pixels: PixelMatrix
    readonly sourcePresetId?: string
    readonly mode: 'create' | 'overwrite'
  }) => PixelLibraryWriteResult<CustomPixelAvatarItem>
  readonly onRenameCustomAvatar: (
    id: string,
    name: string
  ) => PixelLibraryWriteResult<CustomPixelAvatarItem>
  readonly onDeleteCustomAvatar: (id: string) => PixelLibraryWriteResult<void>
  readonly onExportLibraryJson: (options?: ExportLibraryJsonOptions) => Promise<void> | void
  readonly onImportLibraryJson: (
    file: File
  ) => Promise<PixelLibraryWriteResult<{ readonly imported: number; readonly skipped: number }>>
  readonly onExportSinglePng: (payload: {
    readonly name: string
    readonly gridSize: PixelGridSize
    readonly pixels: PixelMatrix
  }) => Promise<void> | void
  readonly onConvertImageToPixels?: (input: {
    readonly rgba: Uint8ClampedArray
    readonly width: number
    readonly height: number
    readonly gridSize: PixelGridSize
    readonly crop: ImageCropParams
    readonly quantizeMode: ImageQuantizeMode
  }) => PixelMatrix
  readonly onResizePixels?: (pixels: PixelMatrix, targetSize: PixelGridSize) => PixelMatrix
}

export type PixelAvatarStudioTab = 'gallery' | 'editor' | 'library'

export type PixelAvatarStudioTextResolver = (key: string, fallback: string) => string

export type PixelAvatarStudioLabels = {
  readonly studioHeading: string
  readonly studioSummary: string
  readonly tabGallery: string
  readonly tabEditor: string
  readonly tabLibrary: string
  readonly actionEditCurrentCustom: string
  readonly actionResetDefault: string
  readonly actionResetting: string
  readonly actionClose: string
  readonly categoryAll: string
  readonly categoryShonen: string
  readonly categoryHero: string
  readonly categoryHeroine: string
  readonly categoryMascot: string
  readonly categoryClassic: string
  readonly activeOnBotTag: string
  readonly galleryEmptyNotice: string
  readonly previewHeading: string
  readonly previewSurfaceLight: string
  readonly previewSurfaceDark: string
  readonly previewShapeRounded: string
  readonly previewShapeCircle: string
  readonly actionApplyToBot: string
  readonly actionApplying: string
  readonly actionRemixInEditor: string
  readonly readOnlyOrOfflineNotice: string
  readonly applyFailedFallback: string
  readonly resetFailedFallback: string
  readonly resetSucceededNotice: string
  readonly editorGrid12: string
  readonly editorGrid16: string
  readonly editorStartBlank: string
  readonly editorLoadPresetHint: string
  readonly editorImportImage: string
  readonly editorToolBrush: string
  readonly editorToolEraser: string
  readonly editorToolFill: string
  readonly editorToolEyedropper: string
  readonly editorMirrorToggle: string
  readonly editorGridToggle: string
  readonly editorUndo: string
  readonly editorRedo: string
  readonly editorClearCanvas: string
  readonly editorFillPastelBg: string
  readonly editorRightClickHint: string
  readonly editorCanvasAria: string
  readonly editorCellTransparent: string
  readonly editorCellRowLabel: string
  readonly editorCellColumnLabel: string
  readonly editorCellPickedPrefix: string
  readonly editorPaletteHeading: string
  readonly editorCustomColorAria: string
  readonly editorCustomColorButton: string
  readonly editorCustomColorHexLabel: string
  readonly editorCustomColorInvalidHex: string
  readonly editorOriginBlankTag: string
  readonly editorOriginRemixTag: string
  readonly editorOriginCustomTag: string
  readonly editorRemixCreatesNewNote: string
  readonly editorArtworkNameField: string
  readonly editorArtworkNameHint: string
  readonly editorDefaultArtworkName: string
  readonly editorRemixNameSuffix: string
  readonly actionSaveToLibrary: string
  readonly actionSaveAndApply: string
  readonly actionSaveOverwrite: string
  readonly actionSaveAsNew: string
  readonly actionExportPng: string
  readonly savedToLibraryNotice: string
  readonly writeFailureHeading: string
  readonly writeFailureBackupHint: string
  readonly writeFailureExportJson: string
  readonly importPanelHeading: string
  readonly importPanelHint: string
  readonly importChooseImage: string
  readonly importChangeImage: string
  readonly importZoomField: string
  readonly importOffsetXField: string
  readonly importOffsetYField: string
  readonly importQuantizeHeading: string
  readonly importQuantizeOriginal: string
  readonly importQuantize16: string
  readonly importQuantize8: string
  readonly importPreviewHeading: string
  readonly importConfirmToCanvas: string
  readonly importCancel: string
  readonly importErrTooLarge: string
  readonly importErrDimensionsTooLarge: string
  readonly importErrSvgRejected: string
  readonly importErrInvalidType: string
  readonly importErrDecodeFailed: string
  readonly importDecodingNotice: string
  readonly unsavedDraftHeading: string
  readonly unsavedDraftBody: string
  readonly failedDraftDiscardHeading: string
  readonly failedDraftDiscardBody: string
  readonly actionKeepDraft: string
  readonly actionDiscardDraft: string
  readonly libraryHeading: string
  readonly libraryNewBlank: string
  readonly libraryExportJson: string
  readonly libraryImportJson: string
  readonly libraryEmptyHeading: string
  readonly libraryEmptyHint: string
  readonly libraryActionApply: string
  readonly libraryActionEdit: string
  readonly libraryActionRename: string
  readonly libraryActionSaveName: string
  readonly libraryActionCancelRename: string
  readonly libraryActionExportPng: string
  readonly libraryActionDelete: string
  readonly libraryRenameAria: string
  readonly libraryImportSuccessPrefix: string
  readonly libraryImportSkippedSeparator: string
  readonly libraryImportSkippedSuffix: string
  readonly libraryImportFailedFallback: string
}

export type PixelAvatarStudioDialogProps = {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly adapter: PixelAvatarStudioAdapter
  readonly botName?: string
  readonly initialTab?: PixelAvatarStudioTab
  readonly initialEditCustomId?: string | null
  readonly initialRemixPresetId?: string | null
  readonly locale?: string
  readonly labels?: Partial<PixelAvatarStudioLabels>
  readonly t?: PixelAvatarStudioTextResolver
  readonly presenceState?: ForkPresenceState
  readonly onExitAnimationEnd?: (event: React.AnimationEvent<HTMLDivElement>) => void
  readonly sessionKey?: string
  readonly returnFocusManagedByHost?: boolean
}
