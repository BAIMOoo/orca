import { useCallback, useMemo, useReducer, useRef, useState } from 'react'
import { useIntlLocale } from '@/i18n/use-translate'
import type {
  CustomPixelAvatarItem,
  PixelAvatarStudioDialogProps,
  PixelAvatarStudioTab,
  PixelLibraryWriteError,
  PixelLibraryWriteResult,
  PixelSpriteEntry
} from './pixel-avatar-studio-contract'
import { resolvePixelAvatarStudioLabels } from './pixel-avatar-studio-labels'
import { isEditorDraftDirty, pixelEditorReducer } from './pixel-avatar-editor-history'
import {
  buildDraftBackupItem,
  buildSaveCustomInput,
  createCustomApplyPayload,
  createEditorLoadActionForDiscard,
  createPresetApplyPayload,
  initStudioEditorState,
  resolveCustomApplyDecision,
  runAsyncBotMutation,
  type ApplyPixelAvatarPayload,
  type PendingDiscardAction
} from './pixel-avatar-draft-guard'

export function usePixelAvatarStudioController({
  open,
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
  const discardReturnFocusRef = useRef<HTMLElement | null>(null)
  const loadedUpdatedAtRef = useRef<number | null>(initialCustomItem?.updatedAt ?? null)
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
      ? (adapter.customLibrary.find((i) => i.id === adapter.currentBotAvatarSource?.sourceId) ??
        null)
      : null

  const resolveArtworkName = (): string =>
    editorState.artworkName.trim() || labels.editorDefaultArtworkName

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
    loadedUpdatedAtRef.current = result.value.updatedAt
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
    switch (action.kind) {
      case 'close_dialog':
        onOpenChange(false)
        return
      case 'apply_preset':
        await runApply(createPresetApplyPayload(action.entry), setGalleryError)
        return
      case 'apply_library_item':
        await runApply(createCustomApplyPayload(action.item), setLibraryApplyError)
        return
      case 'reset_default':
        await performResetToDefault()
        return
      case 'reset_blank':
      case 'create_blank':
      case 'remix_preset':
      case 'edit_custom':
        clearEditorNotices()
        loadedUpdatedAtRef.current = action.kind === 'edit_custom' ? action.item.updatedAt : null
        dispatchEditor(createEditorLoadActionForDiscard(action, labels, activeLocale))
        if (action.kind === 'reset_blank' || action.kind === 'remix_preset') {
          action.onExecuted?.()
        }
        if (action.kind !== 'reset_blank') {
          setActiveTabState('editor')
        }
    }
  }

  const requestGuardedAction = async (action: PendingDiscardAction): Promise<void> => {
    if (!open || isBusy || pendingDiscardAction !== null) {
      return
    }
    if (hasUnsavedDraft) {
      discardReturnFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null
      setPendingDiscardAction(action)
      return
    }
    await executeDiscardAction(action)
  }

  const consumeDiscardReturnFocus = useCallback((): HTMLElement | null => {
    const target = discardReturnFocusRef.current
    discardReturnFocusRef.current = null
    return target
  }, [])

  const saveAndApplyWithMode = async (mode: 'create' | 'overwrite'): Promise<void> => {
    const saved = runSaveCustom(mode)
    if (saved.ok) {
      await runApply(createCustomApplyPayload(saved.value), setEditorApplyError)
    }
  }

  const handleSaveAndApply = async (): Promise<void> => {
    if (!isReadOnlyOrOffline && !isBusy) {
      await saveAndApplyWithMode('create')
    }
  }

  const handleApplyCurrentCustom = async (): Promise<void> => {
    if (isReadOnlyOrOffline || isBusy || editorState.origin.kind !== 'custom') {
      return
    }
    const { customId } = editorState.origin
    const lib = adapter.customLibrary
    const base = loadedUpdatedAtRef.current
    const stale = base !== null && lib.find((i) => i.id === customId)?.updatedAt !== base
    const d = stale ? null : resolveCustomApplyDecision(editorState, lib, hasUnsavedDraft)
    await (stale || d?.kind === 'save_then_apply'
      ? saveAndApplyWithMode(d?.kind === 'save_then_apply' ? d.mode : 'create')
      : d && runApply(createCustomApplyPayload(d.item), setEditorApplyError))
  }

  const handleExportFailedDraftJson = (): Promise<void> | void =>
    adapter.onExportLibraryJson({
      extraDraft: buildDraftBackupItem(
        editorState,
        resolveArtworkName(),
        new Set(adapter.customLibrary.map((item) => item.id))
      )
    })

  const handleExportLibraryJson = (): Promise<void> | void =>
    editorWriteError ? handleExportFailedDraftJson() : adapter.onExportLibraryJson()

  const handleDialogOpenChange = (nextOpen: boolean): void => {
    if (nextOpen) {
      onOpenChange(true)
    } else if (open) {
      void requestGuardedAction({ kind: 'close_dialog' })
    }
  }

  const handleConfirmDiscard = (): void => {
    const action = pendingDiscardAction
    if (!open || !action || isBusy) {
      return
    }
    discardReturnFocusRef.current = null
    setPendingDiscardAction(null)
    void executeDiscardAction(action)
  }

  return {
    activeLocale,
    labels,
    allPresets,
    activeTab,
    setActiveTab: (nextTab: PixelAvatarStudioTab) => {
      if (!isBusy && pendingDiscardAction === null) {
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
    handleRemixPreset: (entry: PixelSpriteEntry, onExecuted?: () => void) =>
      void requestGuardedAction({ kind: 'remix_preset', entry, onExecuted }),
    handleSaveAndApply,
    handleApplyCurrentCustom,
    handleApplyLibraryItem: (item: CustomPixelAvatarItem) =>
      isReadOnlyOrOffline
        ? Promise.resolve()
        : requestGuardedAction({ kind: 'apply_library_item', item }),
    handleEditCustomItem: (item: CustomPixelAvatarItem) =>
      void requestGuardedAction({ kind: 'edit_custom', item }),
    handleCreateBlank: () => void requestGuardedAction({ kind: 'create_blank' }),
    handleResetBlankInEditor: (onExecuted?: () => void) =>
      void requestGuardedAction({ kind: 'reset_blank', onExecuted }),
    handleResetToDefault: () =>
      !adapter.canResetToDefault || isReadOnlyOrOffline || !adapter.onResetToDefault
        ? Promise.resolve()
        : requestGuardedAction({ kind: 'reset_default' }),
    handleDialogOpenChange,
    handleExportFailedDraftJson,
    handleExportLibraryJson,
    consumeDiscardReturnFocus,
    handleConfirmDiscard,
    handleCancelDiscard: () => setPendingDiscardAction(null)
  }
}
