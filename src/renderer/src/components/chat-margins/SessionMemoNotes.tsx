import { useRef, useState, type FormEvent } from 'react'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import type { ChatMarginManualNote } from './chat-margins-contracts'
import type { ChatMarginsCopy } from './chat-margins-i18n'

/** Option A plain-text bulleted manual notes: zero checkboxes, inline click-to-edit, Enter to add. */
export function SessionMemoNotes({
  notes,
  disabled = false,
  copy,
  onAddNote,
  onUpdateNote,
  onDeleteNote
}: {
  notes: readonly ChatMarginManualNote[]
  disabled?: boolean
  copy: ChatMarginsCopy
  onAddNote: (text: string) => Promise<boolean> | boolean | void
  onUpdateNote: (noteId: string, text: string) => Promise<boolean> | boolean | void
  onDeleteNote: (noteId: string) => Promise<boolean> | boolean | void
}): React.JSX.Element {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingDraft, setEditingDraft] = useState('')
  const [newNoteDraft, setNewNoteDraft] = useState('')
  const committingEditIdRef = useRef<string | null>(null)

  const startEditing = (note: ChatMarginManualNote): void => {
    if (disabled) {
      return
    }
    setEditingId(note.id)
    setEditingDraft(note.text)
  }

  const commitEditing = (noteId: string): void => {
    if (disabled || committingEditIdRef.current === noteId) {
      return
    }
    const trimmed = editingDraft.trim()
    if (!trimmed) {
      setEditingId(null)
      return
    }
    committingEditIdRef.current = noteId
    void Promise.resolve(onUpdateNote(noteId, trimmed))
      .then((ok) => {
        if (ok !== false) {
          setEditingId((current) => (current === noteId ? null : current))
        } else {
          // Keep the inline draft open when persistence rejects so edits are not lost.
          setEditingId(noteId)
          setEditingDraft(trimmed)
        }
      })
      .finally(() => {
        if (committingEditIdRef.current === noteId) {
          committingEditIdRef.current = null
        }
      })
  }

  const handleAddSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (disabled) {
      return
    }
    const trimmed = newNoteDraft.trim()
    if (!trimmed) {
      return
    }
    // Clear synchronously so a second draft typed during save is never wiped by the first receipt.
    setNewNoteDraft('')
    void Promise.resolve(onAddNote(trimmed))
      .then((ok) => {
        if (ok === false) {
          setNewNoteDraft((current) => (current.length === 0 ? trimmed : current))
        }
      })
      .catch(() => {
        setNewNoteDraft((current) => (current.length === 0 ? trimmed : current))
      })
  }

  return (
    <>
      <div className="orca-cm-plain-notes" data-memo-notes-list="true">
        {notes.map((note) => {
          const isEditing = !disabled && editingId === note.id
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
                  tabIndex={disabled ? -1 : 0}
                  aria-disabled={disabled || undefined}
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
                disabled={disabled}
                onClick={() => {
                  if (!disabled) {
                    void onDeleteNote(note.id)
                  }
                }}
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
          disabled={disabled}
          value={newNoteDraft}
          placeholder={disabled ? copy.memoLoading : copy.memoAddPlaceholder}
          aria-label={copy.memoAddPlaceholder}
          onChange={(event) => setNewNoteDraft(event.target.value)}
        />
      </form>
    </>
  )
}
