import { useState, type FormEvent } from 'react'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import type { ChatMarginManualNote } from './chat-margins-contracts'
import type { ChatMarginsCopy } from './chat-margins-i18n'

/** Option A plain-text bulleted manual notes: zero checkboxes, inline click-to-edit, Enter to add. */
export function SessionMemoNotes({
  notes,
  copy,
  onAddNote,
  onUpdateNote,
  onDeleteNote
}: {
  notes: readonly ChatMarginManualNote[]
  copy: ChatMarginsCopy
  onAddNote: (text: string) => void
  onUpdateNote: (noteId: string, text: string) => void
  onDeleteNote: (noteId: string) => void
}): React.JSX.Element {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingDraft, setEditingDraft] = useState('')
  const [newNoteDraft, setNewNoteDraft] = useState('')

  const startEditing = (note: ChatMarginManualNote): void => {
    setEditingId(note.id)
    setEditingDraft(note.text)
  }

  const commitEditing = (noteId: string): void => {
    const trimmed = editingDraft.trim()
    setEditingId(null)
    if (trimmed) {
      onUpdateNote(noteId, trimmed)
    }
  }

  const handleAddSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const trimmed = newNoteDraft.trim()
    if (!trimmed) {
      return
    }
    onAddNote(trimmed)
    setNewNoteDraft('')
  }

  return (
    <>
      <div className="orca-cm-plain-notes" data-memo-notes-list="true">
        {notes.map((note) => {
          const isEditing = editingId === note.id
          return (
            <div key={note.id} className="orca-cm-plain-row" data-memo-note-id={note.id}>
              <span className="orca-cm-bullet" aria-hidden="true">
                ·
              </span>
              {isEditing ? (
                <textarea
                  className="orca-cm-plain-editor"
                  aria-label={copy.memoEditAriaLabel}
                  rows={Math.max(1, Math.min(4, Math.ceil(editingDraft.length / 18)))}
                  value={editingDraft}
                  autoFocus
                  onChange={(event) => setEditingDraft(event.target.value)}
                  onBlur={() => commitEditing(note.id)}
                  onKeyDown={(event) => {
                    if (isImeOwnedKeyboardEvent(event)) {
                      return
                    }
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault()
                      commitEditing(note.id)
                    } else if (event.key === 'Escape') {
                      event.preventDefault()
                      setEditingId(null)
                    }
                  }}
                />
              ) : (
                <span
                  className="orca-cm-plain-text"
                  role="button"
                  tabIndex={0}
                  onClick={() => startEditing(note)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      startEditing(note)
                    }
                  }}
                >
                  {note.text}
                </span>
              )}
              <button
                type="button"
                className="orca-cm-note-del"
                aria-label={copy.memoDeleteNoteLabel}
                onClick={() => onDeleteNote(note.id)}
              >
                ×
              </button>
            </div>
          )
        })}
      </div>

      <form onSubmit={handleAddSubmit}>
        <input
          type="text"
          className="orca-cm-add-input"
          data-memo-add-input="true"
          value={newNoteDraft}
          placeholder={copy.memoAddPlaceholder}
          aria-label={copy.memoAddPlaceholder}
          onChange={(event) => setNewNoteDraft(event.target.value)}
        />
      </form>
    </>
  )
}
