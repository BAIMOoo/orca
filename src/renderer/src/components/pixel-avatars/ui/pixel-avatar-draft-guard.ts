import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import type {
  CustomPixelAvatarItem,
  PixelAvatarStudioAdapter,
  PixelAvatarStudioLabels,
  PixelSpriteEntry
} from './pixel-avatar-studio-contract'
import { getPresetDisplayName, isChineseLocale } from './pixel-avatar-studio-labels'
import {
  createInitialEditorState,
  type PixelEditorAction,
  type PixelEditorState
} from './pixel-avatar-editor-history'
import { cloneMatrix, matricesEqual, spriteEntryToMatrix } from './pixel-matrix-operations'

export function initStudioEditorState(options: {
  readonly labels: PixelAvatarStudioLabels
  readonly locale: string | undefined
  readonly initialCustomItem: CustomPixelAvatarItem | null
  readonly initialRemixEntry: PixelSpriteEntry | null
}): PixelEditorState {
  const { labels, locale, initialCustomItem, initialRemixEntry } = options
  return createInitialEditorState({
    defaultName: labels.editorDefaultArtworkName,
    initialCustomItem,
    initialRemixPreset: initialRemixEntry
      ? {
          entry: initialRemixEntry,
          remixName: `${getPresetDisplayName(initialRemixEntry, locale)} ${labels.editorRemixNameSuffix}`
        }
      : null
  })
}

export type PendingDiscardAction =
  | { readonly kind: 'close_dialog' }
  | { readonly kind: 'reset_blank'; readonly onExecuted?: () => void }
  | { readonly kind: 'create_blank' }
  | {
      readonly kind: 'remix_preset'
      readonly entry: PixelSpriteEntry
      readonly onExecuted?: () => void
    }
  | { readonly kind: 'edit_custom'; readonly item: CustomPixelAvatarItem }
  | { readonly kind: 'apply_preset'; readonly entry: PixelSpriteEntry }
  | { readonly kind: 'apply_library_item'; readonly item: CustomPixelAvatarItem }
  | { readonly kind: 'reset_default' }

export function createEditorLoadActionForDiscard(
  action: Extract<
    PendingDiscardAction,
    { readonly kind: 'reset_blank' | 'create_blank' | 'remix_preset' | 'edit_custom' }
  >,
  labels: PixelAvatarStudioLabels,
  locale: string | undefined
): PixelEditorAction {
  if (action.kind === 'reset_blank' || action.kind === 'create_blank') {
    return { type: 'reset_blank', defaultName: labels.editorDefaultArtworkName }
  }
  if (action.kind === 'remix_preset') {
    return {
      type: 'load_preset_remix',
      preset: action.entry,
      remixName: `${getPresetDisplayName(action.entry, locale)} ${labels.editorRemixNameSuffix}`
    }
  }
  return { type: 'load_custom_item', item: action.item }
}

export function formatPendingDiscardActionSummary(
  action: PendingDiscardAction,
  labels: PixelAvatarStudioLabels,
  locale: string | undefined
): string {
  const sep = isChineseLocale(locale) ? '：' : ': '
  switch (action.kind) {
    case 'apply_preset':
      return `${labels.actionApplyToBot}${sep}${getPresetDisplayName(action.entry, locale)}`
    case 'apply_library_item':
      return `${labels.actionApplyToBot}${sep}${action.item.name}`
    case 'remix_preset':
      return `${labels.actionRemixInEditor}${sep}${getPresetDisplayName(action.entry, locale)}`
    case 'edit_custom':
      return `${labels.libraryActionEdit}${sep}${action.item.name}`
    case 'reset_blank':
      return labels.editorStartBlank
    case 'create_blank':
      return labels.libraryNewBlank
    case 'reset_default':
      return labels.actionResetDefault
    case 'close_dialog':
      return labels.actionClose
  }
}

export type ApplyPixelAvatarPayload = Parameters<PixelAvatarStudioAdapter['onApplyPixelAvatar']>[0]

export function createPresetApplyPayload(entry: PixelSpriteEntry): ApplyPixelAvatarPayload {
  return {
    gridSize: entry.gridSize,
    pixels: spriteEntryToMatrix(entry),
    sourceKind: 'preset',
    sourceId: entry.id
  }
}

export function createCustomApplyPayload(item: CustomPixelAvatarItem): ApplyPixelAvatarPayload {
  return {
    gridSize: item.gridSize,
    pixels: item.pixels,
    sourceKind: 'custom',
    sourceId: item.id
  }
}

export function buildSaveCustomInput(
  editorState: PixelEditorState,
  resolvedName: string,
  mode: 'create' | 'overwrite'
): Parameters<PixelAvatarStudioAdapter['onSaveCustomAvatar']>[0] {
  const { origin } = editorState
  return {
    id: mode === 'overwrite' && origin.kind === 'custom' ? origin.customId : undefined,
    name: resolvedName,
    gridSize: editorState.gridSize,
    pixels: editorState.pixels,
    sourcePresetId: origin.kind === 'blank' ? undefined : origin.sourcePresetId,
    mode
  }
}

export async function runAsyncBotMutation(
  run: () => Promise<{ readonly ok: boolean; readonly errorMessage?: string }>,
  fallbackError: string
): Promise<{ readonly ok: true } | { readonly ok: false; readonly errorMessage: string }> {
  try {
    const result = await run()
    if (!result.ok) {
      return { ok: false, errorMessage: result.errorMessage || fallbackError }
    }
    return { ok: true }
  } catch {
    return { ok: false, errorMessage: fallbackError }
  }
}

export type CustomApplyDecision =
  | { readonly kind: 'save_then_apply'; readonly mode: 'create' | 'overwrite' }
  | { readonly kind: 'apply_existing'; readonly item: CustomPixelAvatarItem }

export function resolveCustomApplyDecision(
  editorState: PixelEditorState,
  customLibrary: readonly CustomPixelAvatarItem[],
  hasUnsavedDraft: boolean
): CustomApplyDecision | null {
  if (editorState.origin.kind !== 'custom') {
    return null
  }
  const editingCustomId = editorState.origin.customId
  const latestLibraryItem = customLibrary.find((item) => item.id === editingCustomId) ?? null
  const { savedBaseline } = editorState
  const changedExternally =
    latestLibraryItem === null ||
    latestLibraryItem.gridSize !== savedBaseline.gridSize ||
    !matricesEqual(latestLibraryItem.pixels, savedBaseline.pixels) ||
    latestLibraryItem.name.trim() !== savedBaseline.artworkName.trim()
  if (changedExternally) {
    return { kind: 'save_then_apply', mode: 'create' }
  }
  return hasUnsavedDraft
    ? { kind: 'save_then_apply', mode: 'overwrite' }
    : { kind: 'apply_existing', item: latestLibraryItem }
}

function createDraftBackupId(blockedIds: ReadonlySet<string>): string {
  for (;;) {
    const candidate = `draft-${createNonSecureContextUuid()}`
    if (!blockedIds.has(candidate)) {
      return candidate
    }
  }
}

/** Always assign a fresh recovery ID so importing back into the original library is never skipped as a duplicate. */
export function buildDraftBackupItem(
  editorState: PixelEditorState,
  resolvedName: string,
  existingIds?: ReadonlySet<string>
): CustomPixelAvatarItem {
  const { origin } = editorState
  const now = Date.now()
  const blockedIds = new Set(existingIds)
  if (origin.kind === 'custom') {
    blockedIds.add(origin.customId)
  }
  const id = createDraftBackupId(blockedIds)
  const sourcePresetId = origin.kind === 'blank' ? undefined : origin.sourcePresetId
  return {
    id,
    name: resolvedName,
    gridSize: editorState.gridSize,
    pixels: cloneMatrix(editorState.pixels),
    updatedAt: now,
    ...(sourcePresetId ? { sourcePresetId } : {})
  }
}
