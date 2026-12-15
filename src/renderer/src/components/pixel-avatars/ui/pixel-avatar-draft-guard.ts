import type {
  CustomPixelAvatarItem,
  PixelAvatarStudioAdapter,
  PixelAvatarStudioLabels,
  PixelSpriteEntry
} from './pixel-avatar-studio-contract'
import { getPresetDisplayName } from './pixel-avatar-studio-labels'
import { createInitialEditorState, type PixelEditorState } from './pixel-avatar-editor-history'
import { cloneMatrix, spriteEntryToMatrix } from './pixel-matrix-operations'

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
  | { readonly kind: 'reset_blank' }
  | { readonly kind: 'create_blank' }
  | { readonly kind: 'remix_preset'; readonly entry: PixelSpriteEntry }
  | { readonly kind: 'edit_custom'; readonly item: CustomPixelAvatarItem }
  | { readonly kind: 'apply_preset'; readonly entry: PixelSpriteEntry }
  | { readonly kind: 'apply_library_item'; readonly item: CustomPixelAvatarItem }
  | { readonly kind: 'reset_default' }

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

export function buildDraftBackupItem(
  editorState: PixelEditorState,
  resolvedName: string
): CustomPixelAvatarItem {
  const { origin } = editorState
  const now = Date.now()
  const id = origin.kind === 'custom' ? origin.customId : `draft-${now}`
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
