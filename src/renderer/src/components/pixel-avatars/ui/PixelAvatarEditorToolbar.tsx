import {
  Eraser,
  FlipHorizontal2,
  Grid3X3,
  PaintBucket,
  Paintbrush,
  Pipette,
  Redo2,
  Sparkles,
  Trash2,
  Undo2
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ColorPicker } from '@/components/ui/color-picker'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import type { PixelAvatarStudioLabels } from './pixel-avatar-studio-contract'
import type { EditorTool } from './pixel-avatar-editor-history'
import { ANIME_EDITOR_PALETTE } from './pixel-import-quantize'

export type PixelAvatarEditorToolbarProps = {
  readonly tool: EditorTool
  readonly activeColor: string
  readonly mirrorHorizontal: boolean
  readonly showGrid: boolean
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly labels: PixelAvatarStudioLabels
  readonly onSelectTool: (tool: EditorTool) => void
  readonly onSelectColor: (hex: string) => void
  readonly onToggleMirror: () => void
  readonly onToggleGrid: () => void
  readonly onUndo: () => void
  readonly onRedo: () => void
  readonly onClear: () => void
  readonly onFillPastelBg: () => void
}

function ToolIconButton({
  title,
  pressed,
  disabled,
  testId,
  onClick,
  children
}: {
  readonly title: string
  readonly pressed?: boolean
  readonly disabled?: boolean
  readonly testId?: string
  readonly onClick: () => void
  readonly children: React.ReactNode
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant={pressed ? 'default' : 'outline'}
          size="icon-sm"
          aria-label={title}
          aria-pressed={pressed}
          disabled={disabled}
          data-testid={testId}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {title}
      </TooltipContent>
    </Tooltip>
  )
}

export function PixelAvatarEditorToolbar({
  tool,
  activeColor,
  mirrorHorizontal,
  showGrid,
  canUndo,
  canRedo,
  labels,
  onSelectTool,
  onSelectColor,
  onToggleMirror,
  onToggleGrid,
  onUndo,
  onRedo,
  onClear,
  onFillPastelBg
}: PixelAvatarEditorToolbarProps): React.JSX.Element {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-center gap-1.5">
        <ToolIconButton
          title={labels.editorToolBrush}
          pressed={tool === 'brush'}
          testId="editor-tool-brush"
          onClick={() => onSelectTool('brush')}
        >
          <Paintbrush className="size-4" />
        </ToolIconButton>
        <ToolIconButton
          title={labels.editorToolEraser}
          pressed={tool === 'eraser'}
          testId="editor-tool-eraser"
          onClick={() => onSelectTool('eraser')}
        >
          <Eraser className="size-4" />
        </ToolIconButton>
        <ToolIconButton
          title={labels.editorToolFill}
          pressed={tool === 'fill'}
          testId="editor-tool-fill"
          onClick={() => onSelectTool('fill')}
        >
          <PaintBucket className="size-4" />
        </ToolIconButton>
        <ToolIconButton
          title={labels.editorToolEyedropper}
          pressed={tool === 'eyedropper'}
          testId="editor-tool-eyedropper"
          onClick={() => onSelectTool('eyedropper')}
        >
          <Pipette className="size-4" />
        </ToolIconButton>

        <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-border" />

        <ToolIconButton
          title={labels.editorMirrorToggle}
          pressed={mirrorHorizontal}
          testId="editor-toggle-mirror"
          onClick={onToggleMirror}
        >
          <FlipHorizontal2 className="size-4" />
        </ToolIconButton>
        <ToolIconButton
          title={labels.editorGridToggle}
          pressed={showGrid}
          testId="editor-toggle-grid"
          onClick={onToggleGrid}
        >
          <Grid3X3 className="size-4" />
        </ToolIconButton>

        <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-border" />

        <ToolIconButton
          title={labels.editorUndo}
          disabled={!canUndo}
          testId="editor-action-undo"
          onClick={onUndo}
        >
          <Undo2 className="size-4" />
        </ToolIconButton>
        <ToolIconButton
          title={labels.editorRedo}
          disabled={!canRedo}
          testId="editor-action-redo"
          onClick={onRedo}
        >
          <Redo2 className="size-4" />
        </ToolIconButton>

        <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-border" />

        <ToolIconButton
          title={labels.editorFillPastelBg}
          testId="editor-action-pastel-bg"
          onClick={onFillPastelBg}
        >
          <Sparkles className="size-4" />
        </ToolIconButton>
        <ToolIconButton
          title={labels.editorClearCanvas}
          testId="editor-action-clear"
          onClick={onClear}
        >
          <Trash2 className="size-4" />
        </ToolIconButton>
      </div>

      <div className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
            {labels.editorPaletteHeading}
          </span>
          <ColorPicker
            value={activeColor}
            onChange={(nextHex) => {
              onSelectColor(nextHex)
              if (tool === 'eraser') {
                onSelectTool('brush')
              }
            }}
            label={labels.editorCustomColorAria}
            triggerLabel={labels.editorCustomColorButton}
            showHexInTrigger
          />
        </div>

        <div className="grid grid-cols-12 gap-1.5">
          {ANIME_EDITOR_PALETTE.map((swatch) => {
            const isSelected = activeColor.toLowerCase() === swatch.hex.toLowerCase()
            return (
              <button
                key={swatch.code}
                type="button"
                aria-label={swatch.hex}
                aria-pressed={isSelected}
                data-swatch={swatch.hex}
                onClick={() => {
                  onSelectColor(swatch.hex)
                  if (tool === 'eraser') {
                    onSelectTool('brush')
                  }
                }}
                className={cn(
                  'size-6 cursor-pointer rounded-md border border-border/80 transition-transform outline-none hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring',
                  isSelected && 'ring-2 ring-foreground ring-offset-1 ring-offset-background'
                )}
                style={{ backgroundColor: swatch.hex }}
              />
            )
          })}
        </div>
      </div>
    </div>
  )
}
