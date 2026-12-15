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
import { isEditorDraftDirty, pixelEditorReducer } from './pixel-avatar-editor-history'
import {
  buildDraftBackupItem,
  buildSaveCustomInput,
  createCustomApplyPayload,
  createPresetApplyPayload,
  initStudioEditorState,
  runAsyncBotMutation,
  type ApplyPixelAvatarPayload,
  type PendingDiscardAction
} from './pixel-avatar-draft-guard'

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

  const [activeTab, setActiveTabState] = useState<PixelAvatarStudioTab>(
    () => initialTab ?? (initialCustomItem || initialRemixEntry ? 'editor' : 'gallery')
  )
  const [editorState, dispatchEditor] = useReducer(pixelEditorReducer, undefined, () =>
    initStudioEditorState({
      labels,
      locale: activeLocale,
      initialCustomItem,
      initialRemixEntry
    })
  )

  const [isApplying, setIsApplying] = useState(false)
  const [isResetting, setIsResetting] = useState(false)
  const [pendingDiscardAction, setPendingDiscardAction] = useState<PendingDiscardAction | null>(
    null
  )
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
  const hasUnsavedDraft = isEditorDraftDirty(editorState) || editorWriteError !== null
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
    const result = adapter.onSaveCustomAvatar(
      buildSaveCustomInput(editorState, resolveArtworkName(), mode)
    )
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
    payload: ApplyPixelAvatarPayload,
    setError: (message: string | null) => void
  ): Promise<void> => {
    if (isReadOnlyOrOffline || isBusy) {
      return
    }
    setError(null)
    setIsApplying(true)
    const outcome = await runAsyncBotMutation(
      () => adapter.onApplyPixelAvatar(payload),
      labels.applyFailedFallback
    )
    setIsApplying(false)
    if (!outcome.ok) {
      setError(outcome.errorMessage)
      return
    }
    onOpenChange(false)
  }

  const performResetToDefault = async (): Promise<void> => {
    if (!adapter.canResetToDefault || isReadOnlyOrOffline || !adapter.onResetToDefault || isBusy) {
      return
    }
    setResetError(null)
    setResetStatus(null)
    setIsResetting(true)
    const outcome = await runAsyncBotMutation(adapter.onResetToDefault, labels.resetFailedFallback)
    setIsResetting(false)
    if (!outcome.ok) {
      setResetError(outcome.errorMessage)
      return
    }
    setResetStatus(labels.resetSucceededNotice)
    onOpenChange(false)
  }

  const executeDiscardAction = async (action: PendingDiscardAction): Promise<void> => {
    if (action.kind === 'close_dialog') {
      onOpenChange(false)
      return
    }
    if (action.kind === 'apply_preset') {
      await runApply(createPresetApplyPayload(action.entry), setGalleryError)
      return
    }
    if (action.kind === 'apply_library_item') {
      await runApply(createCustomApplyPayload(action.item), setLibraryApplyError)
      return
    }
    if (action.kind === 'reset_default') {
      await performResetToDefault()
      return
    }
    clearEditorNotices()
    if (action.kind === 'reset_blank' || action.kind === 'create_blank') {
      dispatchEditor({ type: 'reset_blank', defaultName: labels.editorDefaultArtworkName })
    } else if (action.kind === 'remix_preset') {
      dispatchEditor({
        type: 'load_preset_remix',
        preset: action.entry,
        remixName: `${getPresetDisplayName(action.entry, activeLocale)} ${labels.editorRemixNameSuffix}`
      })
    } else {
      dispatchEditor({ type: 'load_custom_item', item: action.item })
    }
    if (action.kind !== 'reset_blank') {
      setActiveTabState('editor')
    }
  }

  const requestGuardedAction = async (action: PendingDiscardAction): Promise<void> => {
    if (isBusy) {
      return
    }
    if (hasUnsavedDraft) {
      setPendingDiscardAction(action)
      return
    }
    await executeDiscardAction(action)
  }

  const handleSaveAndApply = async (): Promise<void> => {
    if (isReadOnlyOrOffline || isBusy) {
      return
    }
    const saved = runSaveCustom('create')
    if (saved.ok) {
      await runApply(createCustomApplyPayload(saved.value), setEditorApplyError)
    }
  }

  const handleApplyCurrentCustom = async (): Promise<void> => {
    if (isReadOnlyOrOffline || isBusy || editorState.origin.kind !== 'custom') {
      return
    }
    if (hasUnsavedDraft) {
      const saved = runSaveCustom('overwrite')
      if (saved.ok) {
        await runApply(createCustomApplyPayload(saved.value), setEditorApplyError)
      }
      return
    }
    await runApply(
      {
        gridSize: editorState.savedBaseline.gridSize,
        pixels: editorState.savedBaseline.pixels,
        sourceKind: 'custom',
        sourceId: editorState.origin.customId
      },
      setEditorApplyError
    )
  }

  const handleExportFailedDraftJson = (): Promise<void> | void =>
    adapter.onExportLibraryJson({
      extraDraft: buildDraftBackupItem(editorState, resolveArtworkName())
    })

  return {
    activeLocale,
    labels,
    allPresets,
    activeTab,
    setActiveTab: (nextTab: PixelAvatarStudioTab) => {
      if (!isBusy) {
        setActiveTabState(nextTab)
      }
    },
    editorState,
    dispatchEditor,
    isReadOnlyOrOffline,
    isBusy,
    isResetting,
    hasUnsavedDraft,
    pendingDiscardAction,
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
    handleApplyPreset: (entry: PixelSpriteEntry) =>
      isReadOnlyOrOffline
        ? Promise.resolve()
        : requestGuardedAction({ kind: 'apply_preset', entry }),
    handleRemixPreset: (entry: PixelSpriteEntry) =>
      void requestGuardedAction({ kind: 'remix_preset', entry }),
    handleSaveAndApply,
    handleApplyCurrentCustom,
    handleApplyLibraryItem: (item: CustomPixelAvatarItem) =>
      isReadOnlyOrOffline
        ? Promise.resolve()
        : requestGuardedAction({ kind: 'apply_library_item', item }),
    handleEditCustomItem: (item: CustomPixelAvatarItem) =>
      void requestGuardedAction({ kind: 'edit_custom', item }),
    handleCreateBlank: () => void requestGuardedAction({ kind: 'create_blank' }),
    handleResetBlankInEditor: () => void requestGuardedAction({ kind: 'reset_blank' }),
    handleResetToDefault: () =>
      !adapter.canResetToDefault || isReadOnlyOrOffline || !adapter.onResetToDefault
        ? Promise.resolve()
        : requestGuardedAction({ kind: 'reset_default' }),
    handleDialogOpenChange: (nextOpen: boolean) => {
      if (nextOpen) {
        onOpenChange(true)
        return
      }
      void requestGuardedAction({ kind: 'close_dialog' })
    },
    handleExportFailedDraftJson,
    handleExportLibraryJson: () =>
      editorWriteError ? handleExportFailedDraftJson() : adapter.onExportLibraryJson(),
    handleConfirmDiscard: () => {
      const action = pendingDiscardAction
      if (!action || isBusy) {
        return
      }
      setPendingDiscardAction(null)
      void executeDiscardAction(action)
    },
    handleCancelDiscard: () => setPendingDiscardAction(null)
  }
}
