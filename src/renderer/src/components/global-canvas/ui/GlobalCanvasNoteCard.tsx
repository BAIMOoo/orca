import React from 'react'
import { StickyNote, X } from 'lucide-react'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { ImeTextarea } from '@/lib/text-input/ime/ime-text-field'
import { CANVAS_NOTE_COLORS } from './global-canvas-constants'
import type {
  CanvasNoteUpdatePatch,
  CanvasPoint,
  GlobalCanvasNoteColor,
  GlobalCanvasNoteRecord
} from './global-canvas-ui-types'

export type GlobalCanvasNoteCardProps = {
  note: GlobalCanvasNoteRecord
  dragOffset: CanvasPoint | null
  isDragging: boolean
  isOverview?: boolean
  onPointerDownDrag: (noteId: string, event: React.PointerEvent<HTMLDivElement>) => void
  onUpdateNote: (noteId: string, patch: CanvasNoteUpdatePatch) => void
  onDeleteNote: (noteId: string) => void
}

function noteSurfaceColorClass(color: GlobalCanvasNoteColor): string {
  switch (color) {
    case 'sage':
      return 'is-color-sage'
    case 'sky':
      return 'is-color-sky'
    case 'lavender':
      return 'is-color-lavender'
    case 'neutral':
      return 'is-color-neutral'
    case 'amber':
      return ''
  }
}

function noteSwatchClass(color: GlobalCanvasNoteColor): string {
  switch (color) {
    case 'amber':
      return 'is-amber'
    case 'sage':
      return 'is-sage'
    case 'sky':
      return 'is-sky'
    case 'lavender':
      return 'is-lavender'
    case 'neutral':
      return 'is-neutral'
  }
}

function noteColorLabel(color: GlobalCanvasNoteColor, t: Translate): string {
  switch (color) {
    case 'amber':
      return t('globalCanvas.noteColorAmber', 'Amber')
    case 'sage':
      return t('globalCanvas.noteColorSage', 'Sage')
    case 'sky':
      return t('globalCanvas.noteColorSky', 'Sky')
    case 'lavender':
      return t('globalCanvas.noteColorLavender', 'Lavender')
    case 'neutral':
      return t('globalCanvas.noteColorNeutral', 'Neutral')
  }
}

export const GlobalCanvasNoteCard = React.memo(function GlobalCanvasNoteCard({
  note,
  dragOffset,
  isDragging,
  isOverview = false,
  onPointerDownDrag,
  onUpdateNote,
  onDeleteNote
}: GlobalCanvasNoteCardProps): React.JSX.Element {
  const t = useTranslate()
  const activeColor: GlobalCanvasNoteColor = note.color ?? 'amber'
  const translateX = note.x + (dragOffset?.x ?? 0)
  const translateY = note.y + (dragOffset?.y ?? 0)

  const style: React.CSSProperties = {
    transform: `translate3d(${translateX}px, ${translateY}px, 0)`,
    ...(typeof note.width === 'number' ? { width: note.width } : undefined)
  }

  return (
    <div
      className={cn(
        'orca-gc-note',
        noteSurfaceColorClass(activeColor),
        isDragging && 'is-dragging'
      )}
      data-canvas-note={note.id}
      data-note-color={activeColor}
      style={style}
      onPointerDown={(event) => {
        if (
          event.button !== 0 ||
          (event.target instanceof Element && event.target.closest('button, textarea'))
        ) {
          return
        }
        onPointerDownDrag(note.id, event)
      }}
    >
      <div className="orca-gc-note-hdr">
        <span className="orca-gc-note-title" title={t('globalCanvas.noteHeading', 'Canvas note')}>
          <StickyNote className="size-3 shrink-0" aria-hidden="true" />
          <span className="min-w-0 truncate">{t('globalCanvas.noteHeading', 'Canvas note')}</span>
        </span>
        {!isOverview ? (
          <div className="orca-gc-note-controls">
            {CANVAS_NOTE_COLORS.map((color) => {
              const label = noteColorLabel(color, t)
              return (
                <button
                  key={color}
                  type="button"
                  className={cn('orca-gc-note-swatch', activeColor === color && 'is-active')}
                  data-note-swatch={color}
                  aria-label={t('globalCanvas.noteColorAria', 'Set note color to {{color}}', {
                    color: label
                  })}
                  aria-pressed={activeColor === color}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={() => onUpdateNote(note.id, { color })}
                >
                  <span
                    className={cn('orca-gc-note-swatch-dot', noteSwatchClass(color))}
                    aria-hidden="true"
                  />
                </button>
              )
            })}
            <button
              type="button"
              className="orca-gc-icon-btn orca-gc-note-delete"
              data-note-delete={note.id}
              aria-label={t('globalCanvas.deleteNote', 'Delete note')}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => onDeleteNote(note.id)}
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </div>

      <ImeTextarea
        className="orca-gc-note-textarea"
        data-note-textarea={note.id}
        aria-label={t('globalCanvas.noteTextareaAria', 'Canvas note text')}
        placeholder={t('globalCanvas.notePlaceholder', 'Jot down a note…')}
        value={note.text}
        onPointerDown={(event) => event.stopPropagation()}
        onChange={(event) => onUpdateNote(note.id, { text: event.target.value })}
        onCompositionStart={(event) => {
          event.currentTarget.dataset.imeComposing = 'true'
        }}
        onCompositionEnd={(event) => {
          delete event.currentTarget.dataset.imeComposing
        }}
        onBlur={(event) => {
          delete event.currentTarget.dataset.imeComposing
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            event.currentTarget.blur()
            return
          }
          event.stopPropagation()
        }}
      />
    </div>
  )
})
