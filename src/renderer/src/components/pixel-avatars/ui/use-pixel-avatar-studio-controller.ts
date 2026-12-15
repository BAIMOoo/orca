import { useMemo, useReducer, useState } from 'react'
import { useIntlLocale } from '@/i18n/use-translate'
import type {
  CustomPixelAvatarItem,
  PixelAvatarStudioDialogProps,
  PixelAvatarStudioTab,
  PixelLibraryWriteError,
  PixelLibraryWriteResult,
  PixelSpriteEntry
} from './pixel-avatar-studio-contract'
import { getPresetDisplayName, resolvePixelAvatarStudioLabels } from './pixel-avatar-studio-labels'
import { createInitialEditorState, pixelEditorReducer } from './pixel-avatar-editor-history'
import { spriteEntryToMatrix } from './pixel-matrix-operations'

export function usePixelAvatarStudioController({
  onOpenChange,
  adapter,
  initialTab,
  initialEditCustomId,
  initialRemixPresetId,
  locale: localeProp,
  labels: labelOverrides,
  t: resolveText
}: PixelAvatarStudioDialogProps) {
  const intlLocale = useIntlLocale()
  const activeLocale = localeProp ?? intlLocale
  const labels = useMemo(
    () => resolvePixelAvatarStudioLabels(activeLocale, labelOverrides, resolveText),
    [activeLocale, labelOverrides, resolveText]
  )
  const allPresets = useMemo(
    () => [...adapter.animePresets, ...adapter.classicPresets],
    [adapter.animePresets, adapter.classicPresets]
  )

  const initialCustomItem = initialEditCustomId
    ? (adapter.customLibrary.find((item) => item.id === initialEditCustomId) ?? null)
    : null
  const initialRemixEntry = initialRemixPresetId
    ? (allPresets.find((entry) => entry.id === initialRemixPresetId) ?? null)
    : null

  const [activeTab, setActiveTab] = useState<PixelAvatarStudioTab>(() => {
    if (initialTab) {
      return initialTab
    }
    return initialCustomItem || initialRemixEntry ? 'editor' : 'gallery'
  })

  const [editorState, dispatchEditor] = useReducer(pixelEditorReducer, undefined, () =>
    createInitialEditorState({
      defaultName: labels.editorDefaultArtworkName,
      initialCustomItem,
      initialRemixPreset: initialRemixEntry
        ? {
            entry: initialRemixEntry,
            remixName: `${getPresetDisplayName(initialRemixEntry, activeLocale)} ${labels.editorRemixNameSuffix}`
          }
        : null
    })
  )

  const [isApplying, setIsApplying] = useState(false)
  const [isResetting, setIsResetting] = useState(false)
  const [galleryError, setGalleryError] = useState<string | null>(null)
  const [libraryApplyError, setLibraryApplyError] = useState<string | null>(null)
  const [editorApplyError, setEditorApplyError] = useState<string | null>(null)
  const [editorWriteError, setEditorWriteError] = useState<{
    readonly error: PixelLibraryWriteError
    readonly message: string
  } | null>(null)
  const [editorStatus, setEditorStatus] = useState<string | null>(null)
  const [resetError, setResetError] = useState<string | null>(null)
  const [resetStatus, setResetStatus] = useState<string | null>(null)

  const isReadOnlyOrOffline = Boolean(adapter.isBotReadOnlyOrOffline)
  const isBusy = isApplying || isResetting
  const currentCustomAvatar =
    adapter.currentBotAvatarSource?.kind === 'custom'
      ? (adapter.customLibrary.find(
          (item) => item.id === adapter.currentBotAvatarSource?.sourceId
        ) ?? null)
      : null

  const resolveArtworkName = (): string => {
    const trimmed = editorState.artworkName.trim()
    return trimmed.length > 0 ? trimmed : labels.editorDefaultArtworkName
  }

  const clearEditorNotices = (): void => {
    setEditorWriteError(null)
    setEditorApplyError(null)
    setEditorStatus(null)
  }

  const runSaveCustom = (
    mode: 'create' | 'overwrite'
  ): PixelLibraryWriteResult<CustomPixelAvatarItem> => {
    setEditorApplyError(null)
    const origin = editorState.origin
    const sourcePresetId = origin.kind === 'blank' ? undefined : origin.sourcePresetId
    const targetId = mode === 'overwrite' && origin.kind === 'custom' ? origin.customId : undefined
    const result = adapter.onSaveCustomAvatar({
      id: targetId,
      name: resolveArtworkName(),
      gridSize: editorState.gridSize,
      pixels: editorState.pixels,
      sourcePresetId,
      mode
    })
    if (!result.ok) {
      setEditorStatus(null)
      setEditorWriteError({ error: result.error, message: result.message })
      return result
    }
    setEditorWriteError(null)
    setEditorStatus(labels.savedToLibraryNotice)
    dispatchEditor({ type: 'mark_saved_custom', item: result.value })
    return result
  }

  const runApply = async (
    payload: Parameters<typeof adapter.onApplyPixelAvatar>[0],
    setError: (message: string | null) => void
  ): Promise<void> => {
    if (isReadOnlyOrOffline || isBusy) {
      return
    }
    setError(null)
    setIsApplying(true)
    try {
      const result = await adapter.onApplyPixelAvatar(payload)
      if (!result.ok) {
        setError(result.errorMessage || labels.applyFailedFallback)
        return
      }
      onOpenChange(false)
    } catch {
      setError(labels.applyFailedFallback)
    } finally {
      setIsApplying(false)
    }
  }

  const handleApplyPreset = (entry: PixelSpriteEntry): Promise<void> =>
    runApply(
      {
        gridSize: entry.gridSize,
        pixels: spriteEntryToMatrix(entry),
        sourceKind: 'preset',
        sourceId: entry.id
      },
      setGalleryError
    )

  const handleRemixPreset = (entry: PixelSpriteEntry): void => {
    clearEditorNotices()
    dispatchEditor({
      type: 'load_preset_remix',
      preset: entry,
      remixName: `${getPresetDisplayName(entry, activeLocale)} ${labels.editorRemixNameSuffix}`
    })
    setActiveTab('editor')
  }

  const handleSaveAndApply = async (): Promise<void> => {
    if (isReadOnlyOrOffline || isBusy) {
      return
    }
    const saved = runSaveCustom('create')
    if (!saved.ok) {
      return
    }
    await runApply(
      {
        gridSize: saved.value.gridSize,
        pixels: saved.value.pixels,
        sourceKind: 'custom',
        sourceId: saved.value.id
      },
      setEditorApplyError
    )
  }

  const handleApplyCurrentCustom = async (): Promise<void> => {
    if (editorState.origin.kind !== 'custom') {
      return
    }
    await runApply(
      {
        gridSize: editorState.gridSize,
        pixels: editorState.pixels,
        sourceKind: 'custom',
        sourceId: editorState.origin.customId
      },
      setEditorApplyError
    )
  }

  const handleApplyLibraryItem = (item: CustomPixelAvatarItem): Promise<void> =>
    runApply(
      {
        gridSize: item.gridSize,
        pixels: item.pixels,
        sourceKind: 'custom',
        sourceId: item.id
      },
      setLibraryApplyError
    )

  const handleEditCustomItem = (item: CustomPixelAvatarItem): void => {
    clearEditorNotices()
    dispatchEditor({ type: 'load_custom_item', item })
    setActiveTab('editor')
  }

  const handleCreateBlank = (): void => {
    clearEditorNotices()
    dispatchEditor({ type: 'reset_blank', defaultName: labels.editorDefaultArtworkName })
    setActiveTab('editor')
  }

  const handleResetToDefault = async (): Promise<void> => {
    if (!adapter.canResetToDefault || isReadOnlyOrOffline || !adapter.onResetToDefault || isBusy) {
      return
    }
    setResetError(null)
    setResetStatus(null)
    setIsResetting(true)
    try {
      const result = await adapter.onResetToDefault()
      if (!result.ok) {
        setResetError(result.errorMessage || labels.resetFailedFallback)
        return
      }
      setResetStatus(labels.resetSucceededNotice)
      onOpenChange(false)
    } catch {
      setResetError(labels.resetFailedFallback)
    } finally {
      setIsResetting(false)
    }
  }

  return {
    activeLocale,
    labels,
    allPresets,
    activeTab,
    setActiveTab,
    editorState,
    dispatchEditor,
    isReadOnlyOrOffline,
    isBusy,
    isResetting,
    currentCustomAvatar,
    galleryError,
    libraryApplyError,
    editorApplyError,
    editorWriteError,
    editorStatus,
    resetError,
    resetStatus,
    resolveArtworkName,
    runSaveCustom,
    handleApplyPreset,
    handleRemixPreset,
    handleSaveAndApply,
    handleApplyCurrentCustom,
    handleApplyLibraryItem,
    handleEditCustomItem,
    handleCreateBlank,
    handleResetToDefault
  }
}
