import { useEffect, useRef, useState } from 'react'
import { FilePlus2, ImageUp } from 'lucide-react'
import { isMacUserAgent } from '@/app-shell/platform/user-agent-platform'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { cn } from '@/lib/class-names'
import type {
  PixelAvatarStudioAdapter,
  PixelAvatarStudioLabels,
  PixelGridSize,
  PixelLibraryWriteError,
  PixelSpriteEntry
} from './pixel-avatar-studio-contract'
import { getPresetDisplayName } from './pixel-avatar-studio-labels'
import {
  isEditorDraftDirty,
  type PixelEditorAction,
  type PixelEditorState
} from './pixel-avatar-editor-history'
import { PixelAvatarEditorCanvas } from './PixelAvatarEditorCanvas'
import { PixelAvatarEditorInspector } from './PixelAvatarEditorInspector'
import { PixelAvatarEditorToolbar } from './PixelAvatarEditorToolbar'
import { PixelAvatarImageImportPanel } from './PixelAvatarImageImportPanel'

function isTextInputTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false
  }
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

export type PixelAvatarEditorTabProps = {
  readonly state: PixelEditorState
  readonly dispatch: React.Dispatch<PixelEditorAction>
  readonly allPresets: readonly PixelSpriteEntry[]
  readonly isBotReadOnlyOrOffline: boolean
  readonly isBusy: boolean
  readonly isInteractionLocked?: boolean
  readonly locale: string | undefined
  readonly labels: PixelAvatarStudioLabels
  readonly writeError: { readonly error: PixelLibraryWriteError; readonly message: string } | null
  readonly applyError: string | null
  readonly statusMessage: string | null
  readonly onResizePixels?: PixelAvatarStudioAdapter['onResizePixels']
  readonly onConvertImageToPixels?: PixelAvatarStudioAdapter['onConvertImageToPixels']
  readonly onRequestResetBlank?: (onExecuted?: () => void) => void
  readonly onRequestRemixPreset?: (entry: PixelSpriteEntry, onExecuted?: () => void) => void
  readonly onRegisterColorPickerDismiss?: (dismiss: (() => boolean) | null) => void
  readonly onSaveCreateOnly: () => void
  readonly onSaveAndApply: () => Promise<void>
  readonly onSaveOverwrite: () => void
  readonly onSaveAsNew: () => void
  readonly onApplyCustom: () => Promise<void>
  readonly onExportPng: () => Promise<void> | void
  readonly onExportFailedDraftJson: () => Promise<void> | void
}

export function PixelAvatarEditorTab({
  state,
  dispatch,
  allPresets,
  isBotReadOnlyOrOffline,
  isBusy,
  isInteractionLocked = false,
  locale,
  labels,
  writeError,
  applyError,
  statusMessage,
  onResizePixels,
  onConvertImageToPixels,
  onRequestResetBlank,
  onRequestRemixPreset,
  onRegisterColorPickerDismiss,
  onSaveCreateOnly,
  onSaveAndApply,
  onSaveOverwrite,
  onSaveAsNew,
  onApplyCustom,
  onExportPng,
  onExportFailedDraftJson
}: PixelAvatarEditorTabProps): React.JSX.Element {
  const editorWorkspaceRef = useRef<HTMLDivElement | null>(null)
  const [showImageImport, setShowImageImport] = useState(false)
  const [presetSelectKey, setPresetSelectKey] = useState(0)
  const isLocked = isBusy || isInteractionLocked

  useEffect(() => {
    if (showImageImport || isLocked) {
      return undefined
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (isTextInputTarget(event.target) || isTextInputTarget(document.activeElement)) {
        return
      }
      const key = event.key.toLowerCase()
      const isMac = isMacUserAgent()
      const modPressed = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey

      if (modPressed && key === 'z') {
        event.preventDefault()
        dispatch({ type: event.shiftKey ? 'redo' : 'undo' })
        return
      }
      if (modPressed && key === 'y') {
        event.preventDefault()
        dispatch({ type: 'redo' })
        return
      }
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return
      }

      const workspace = editorWorkspaceRef.current
      const activeElement = document.activeElement
      const focusInWorkspace =
        workspace !== null &&
        activeElement instanceof Node &&
        workspace.contains(activeElement) &&
        (!(event.target instanceof Node) || workspace.contains(event.target))
      if (!focusInWorkspace) {
        return
      }

      if (key === 'b') {
        event.preventDefault()
        dispatch({ type: 'set_tool', tool: 'brush' })
      } else if (key === 'e') {
        event.preventDefault()
        dispatch({ type: 'set_tool', tool: 'eraser' })
      } else if (key === 'g') {
        event.preventDefault()
        dispatch({ type: 'set_tool', tool: 'fill' })
      } else if (key === 'i') {
        event.preventDefault()
        dispatch({ type: 'set_tool', tool: 'eyedropper' })
      } else if (key === 'm') {
        event.preventDefault()
        dispatch({ type: 'toggle_mirror' })
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [dispatch, isLocked, showImageImport])

  const handleSwitchGrid = (targetSize: PixelGridSize): void => {
    if (isLocked) {
      return
    }
    dispatch({ type: 'resize_grid', targetSize, resizer: onResizePixels })
  }

  const handleStartBlank = (): void => {
    if (isLocked) {
      return
    }
    if (onRequestResetBlank) {
      onRequestResetBlank(() => setShowImageImport(false))
      return
    }
    setShowImageImport(false)
    dispatch({ type: 'reset_blank', defaultName: labels.editorDefaultArtworkName })
  }

  const handleSelectRemixPreset = (presetId: string): void => {
    if (isLocked) {
      return
    }
    const preset = allPresets.find((entry) => entry.id === presetId)
    if (!preset) {
      return
    }
    setPresetSelectKey((prev) => prev + 1)
    if (onRequestRemixPreset) {
      onRequestRemixPreset(preset, () => setShowImageImport(false))
      return
    }
    setShowImageImport(false)
    const presetName = getPresetDisplayName(preset, locale)
    dispatch({
      type: 'load_preset_remix',
      preset,
      remixName: `${presetName} ${labels.editorRemixNameSuffix}`
    })
  }

  const isDirty = isEditorDraftDirty(state) || writeError !== null

  return (
    <div
      data-slot="pixel-avatar-editor-tab"
      className="orca-fm-panel-in flex min-h-0 flex-1 flex-col gap-3 overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/25 px-3 py-2">
        <div className="inline-flex flex-wrap rounded-md border border-border bg-muted/60 p-0.5">
          {([12, 16] as const).map((sizeOption) => {
            const active = state.gridSize === sizeOption
            return (
              <button
                key={sizeOption}
                type="button"
                disabled={isLocked}
                data-testid={`editor-grid-${sizeOption}`}
                aria-pressed={active}
                onClick={() => handleSwitchGrid(sizeOption)}
                className={cn(
                  'cursor-pointer rounded px-2.5 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none',
                  active
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {sizeOption === 12 ? labels.editorGrid12 : labels.editorGrid16}
              </button>
            )
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="toolbar"
            disabled={isLocked}
            onClick={handleStartBlank}
          >
            <FilePlus2 className="size-3.5" />
            {labels.editorStartBlank}
          </Button>

          {allPresets.length > 0 ? (
            <Select
              key={presetSelectKey}
              disabled={isLocked}
              onValueChange={handleSelectRemixPreset}
            >
              <SelectTrigger
                size="xs"
                aria-label={labels.editorLoadPresetHint}
                className="w-full max-w-40 sm:w-40"
              >
                <SelectValue placeholder={labels.editorLoadPresetHint} />
              </SelectTrigger>
              <SelectContent>
                {allPresets.map((entry) => (
                  <SelectItem key={entry.id} value={entry.id}>
                    {getPresetDisplayName(entry, locale)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}

          <Button
            type="button"
            variant={showImageImport ? 'secondary' : 'outline'}
            size="toolbar"
            disabled={isLocked}
            onClick={() => setShowImageImport((prev) => !prev)}
          >
            <ImageUp className="size-3.5" />
            {labels.editorImportImage}
          </Button>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto scrollbar-sleek pr-1 lg:grid-cols-[minmax(0,1fr)_292px]">
        <div
          ref={editorWorkspaceRef}
          data-slot="pixel-editor-workspace"
          className="flex min-w-0 flex-col gap-3"
        >
          {showImageImport ? (
            <PixelAvatarImageImportPanel
              gridSize={state.gridSize}
              labels={labels}
              disabled={isLocked}
              onConvertImageToPixels={onConvertImageToPixels}
              onConfirmPixels={(importedPixels) => {
                dispatch({ type: 'apply_imported_pixels', pixels: importedPixels })
                setShowImageImport(false)
              }}
              onCancel={() => setShowImageImport(false)}
            />
          ) : (
            <div className="orca-fm-panel-in flex flex-col gap-3">
              <div className="flex justify-center rounded-xl border border-border bg-muted/20 p-4">
                <PixelAvatarEditorCanvas
                  gridSize={state.gridSize}
                  pixels={state.pixels}
                  tool={state.tool}
                  mirrorHorizontal={state.mirrorHorizontal}
                  showGrid={state.showGrid}
                  disabled={isLocked}
                  labels={labels}
                  onPaint={(payload) => dispatch({ type: 'paint', ...payload })}
                  onEndStroke={() => dispatch({ type: 'end_stroke' })}
                  onFill={(x, y) => dispatch({ type: 'fill', x, y })}
                  onPickColor={(hex) => dispatch({ type: 'pick_color', hex })}
                />
              </div>

              <PixelAvatarEditorToolbar
                tool={state.tool}
                activeColor={state.activeColor}
                mirrorHorizontal={state.mirrorHorizontal}
                showGrid={state.showGrid}
                canUndo={state.past.length > 0}
                canRedo={state.future.length > 0}
                disabled={isLocked}
                labels={labels}
                onSelectTool={(tool) => dispatch({ type: 'set_tool', tool })}
                onSelectColor={(hex) => dispatch({ type: 'set_color', hex })}
                onToggleMirror={() => dispatch({ type: 'toggle_mirror' })}
                onToggleGrid={() => dispatch({ type: 'toggle_grid' })}
                onUndo={() => dispatch({ type: 'undo' })}
                onRedo={() => dispatch({ type: 'redo' })}
                onClear={() => dispatch({ type: 'clear' })}
                onFillPastelBg={() => dispatch({ type: 'fill_pastel_bg' })}
                onRegisterColorPickerDismiss={onRegisterColorPickerDismiss}
              />
            </div>
          )}
        </div>

        <PixelAvatarEditorInspector
          pixels={state.pixels}
          artworkName={state.artworkName}
          origin={state.origin}
          isDirty={isDirty}
          isBotReadOnlyOrOffline={isBotReadOnlyOrOffline}
          isBusy={isBusy}
          isInteractionLocked={isInteractionLocked}
          labels={labels}
          writeError={writeError}
          applyError={applyError}
          statusMessage={statusMessage}
          onChangeName={(name) => dispatch({ type: 'set_name', name })}
          onSaveCreateOnly={onSaveCreateOnly}
          onSaveAndApply={onSaveAndApply}
          onSaveOverwrite={onSaveOverwrite}
          onSaveAsNew={onSaveAsNew}
          onApplyCustom={onApplyCustom}
          onExportPng={onExportPng}
          onExportFailedDraftJson={onExportFailedDraftJson}
        />
      </div>
    </div>
  )
}
