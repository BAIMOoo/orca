import type {
  CustomPixelAvatarItem,
  PixelGridSize,
  PixelMatrix,
  PixelSpriteEntry
} from './pixel-avatar-studio-contract'

export type EditorTool = 'brush' | 'eraser' | 'fill' | 'eyedropper'

export type EditorOrigin =
  | { readonly kind: 'blank' }
  | { readonly kind: 'remix'; readonly sourcePresetId: string }
  | { readonly kind: 'custom'; readonly customId: string; readonly sourcePresetId?: string }

export type EditorSnapshot = {
  readonly gridSize: PixelGridSize
  readonly pixels: PixelMatrix
}

export type EditorSavedBaseline = {
  readonly gridSize: PixelGridSize
  readonly pixels: PixelMatrix
  readonly artworkName: string
}

export type EditorActiveStroke =
  | { readonly committed: true }
  | { readonly committed: false; readonly startPixels: PixelMatrix }

export type PixelEditorState = {
  readonly gridSize: PixelGridSize
  readonly pixels: PixelMatrix
  readonly past: readonly EditorSnapshot[]
  readonly future: readonly EditorSnapshot[]
  readonly activeStroke: EditorActiveStroke | null
  readonly savedBaseline: EditorSavedBaseline
  readonly artworkName: string
  readonly origin: EditorOrigin
  readonly tool: EditorTool
  readonly activeColor: string
  readonly mirrorHorizontal: boolean
  readonly showGrid: boolean
}

export const MAX_EDITOR_HISTORY = 50

export type PixelEditorAction =
  | {
      readonly type: 'paint'
      readonly x: number
      readonly y: number
      readonly fromX?: number
      readonly fromY?: number
      readonly erase?: boolean
      readonly pushHistory: boolean
    }
  | { readonly type: 'end_stroke' }
  | { readonly type: 'fill'; readonly x: number; readonly y: number }
  | { readonly type: 'pick_color'; readonly hex: string }
  | { readonly type: 'set_tool'; readonly tool: EditorTool }
  | { readonly type: 'set_color'; readonly hex: string }
  | { readonly type: 'toggle_mirror' }
  | { readonly type: 'toggle_grid' }
  | { readonly type: 'undo' }
  | { readonly type: 'redo' }
  | { readonly type: 'clear' }
  | { readonly type: 'fill_pastel_bg' }
  | {
      readonly type: 'resize_grid'
      readonly targetSize: PixelGridSize
      readonly resizer?: (pixels: PixelMatrix, targetSize: PixelGridSize) => PixelMatrix
    }
  | { readonly type: 'apply_imported_pixels'; readonly pixels: PixelMatrix }
  | { readonly type: 'set_name'; readonly name: string }
  | { readonly type: 'reset_blank'; readonly defaultName: string }
  | {
      readonly type: 'load_preset_remix'
      readonly preset: PixelSpriteEntry
      readonly remixName: string
    }
  | { readonly type: 'load_custom_item'; readonly item: CustomPixelAvatarItem }
  | { readonly type: 'mark_saved_custom'; readonly item: CustomPixelAvatarItem }
