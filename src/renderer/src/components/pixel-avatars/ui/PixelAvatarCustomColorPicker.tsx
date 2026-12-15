import { useId, useRef, useState } from 'react'
import { AlertCircle, ChevronDown, ChevronUp } from 'lucide-react'
import { HexColorPicker } from 'react-colorful'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { PixelAvatarStudioLabels } from './pixel-avatar-studio-contract'
import { normalizePixelHex } from './pixel-matrix-operations'

const FULL_HEX_PATTERN = /^#?[0-9a-fA-F]{6}$/

export type PixelAvatarCustomColorPickerProps = {
  readonly value: string
  readonly disabled?: boolean
  readonly labels: PixelAvatarStudioLabels
  readonly onChange: (hex: string) => void
}

/** Inline custom color panel inside the dialog so Popover->Dialog nesting never hides it behind z-[65]. */
export function PixelAvatarCustomColorPicker({
  value,
  disabled = false,
  labels,
  onChange
}: PixelAvatarCustomColorPickerProps): React.JSX.Element {
  const panelId = useId()
  const hexInputId = useId()
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  const currentColor = normalizePixelHex(value) ?? '#2b3040'

  const [draftState, setDraftState] = useState(() => ({
    syncedColor: currentColor,
    draft: currentColor,
    isEditing: false
  }))

  const draft =
    draftState.isEditing || draftState.syncedColor === currentColor
      ? draftState.draft
      : currentColor
  const parsedDraft = normalizePixelHex(draft)
  const swatchColor = parsedDraft ?? currentColor
  const hasInvalidDraft = draft.trim().length > 0 && !parsedDraft
  const expanded = isOpen && !disabled

  const handleToggle = (): void => {
    if (disabled) {
      return
    }
    const nextOpen = !isOpen
    setIsOpen(nextOpen)
    if (!nextOpen) {
      setDraftState({ syncedColor: currentColor, draft: currentColor, isEditing: false })
    }
  }

  const handlePickerChange = (nextColor: string): void => {
    const normalized = normalizePixelHex(nextColor)
    if (!normalized) {
      return
    }
    setDraftState({ syncedColor: currentColor, draft: normalized, isEditing: true })
    onChange(normalized)
  }

  const handleDraftChange = (nextDraft: string): void => {
    const normalized = normalizePixelHex(nextDraft)
    setDraftState({ syncedColor: currentColor, draft: nextDraft, isEditing: true })
    if (normalized && FULL_HEX_PATTERN.test(nextDraft.trim())) {
      onChange(normalized)
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
          {labels.editorPaletteHeading}
        </span>
        <Button
          ref={triggerRef}
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          aria-label={labels.editorCustomColorAria}
          aria-expanded={expanded}
          aria-controls={panelId}
          data-testid="editor-custom-color-trigger"
          onClick={handleToggle}
        >
          <span
            aria-hidden="true"
            className="size-4 rounded-[4px] border border-border/70"
            style={{ backgroundColor: currentColor }}
          />
          <span className="text-xs">{labels.editorCustomColorButton}</span>
          <span className="font-mono text-xs uppercase">{currentColor}</span>
          {expanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
        </Button>
      </div>

      {expanded ? (
        <div
          id={panelId}
          data-slot="pixel-custom-color-panel"
          data-testid="editor-custom-color-panel"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation()
              setIsOpen(false)
              setDraftState({ syncedColor: currentColor, draft: currentColor, isEditing: false })
              triggerRef.current?.focus()
            }
          }}
          className="space-y-2.5 rounded-lg border border-border bg-background p-3"
        >
          <HexColorPicker
            color={swatchColor}
            onChange={handlePickerChange}
            aria-label={labels.editorCustomColorAria}
            className="[&_.react-colorful__hue]:rounded-b-md [&_.react-colorful__interactive:focus_.react-colorful__pointer]:ring-[3px] [&_.react-colorful__interactive:focus_.react-colorful__pointer]:ring-ring/50 [&_.react-colorful__pointer]:border-popover"
            style={{ width: '100%', height: 152 }}
          />
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor={hexInputId}>{labels.editorCustomColorHexLabel}</Label>
            <span className="font-mono text-xs text-muted-foreground uppercase">{swatchColor}</span>
          </div>
          <Input
            id={hexInputId}
            data-testid="editor-custom-color-hex-input"
            variant="code"
            density="compact"
            value={draft}
            disabled={disabled}
            onFocus={() => setDraftState({ syncedColor: currentColor, draft, isEditing: true })}
            onChange={(event) => handleDraftChange(event.target.value)}
            onBlur={() => {
              if (parsedDraft) {
                setDraftState({ syncedColor: currentColor, draft: parsedDraft, isEditing: false })
                onChange(parsedDraft)
              } else {
                setDraftState({ syncedColor: currentColor, draft: currentColor, isEditing: false })
              }
            }}
            placeholder={currentColor}
            aria-invalid={hasInvalidDraft}
          />
          {hasInvalidDraft ? (
            <div
              role="alert"
              className="flex items-start gap-1.5 rounded-md border border-destructive/45 bg-destructive/10 px-2 py-1.5 text-2xs text-foreground"
            >
              <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
              <span>{labels.editorCustomColorInvalidHex}</span>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
