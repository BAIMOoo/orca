import { useRef, useState, type FormEvent } from 'react'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import type { ChatMarginManualNote } from './chat-margins-contracts'
import type { ChatMarginsCopy } from './chat-margins-i18n'

type ActiveEditSession = {
  noteId: string
  draft: string
  revision: number
  inFlightRevision: number | null
  inFlightText: string | null
  queuedCommitRevision: number | null
  lastSubmittedRevision: number | null
  lastSubmittedText: string | null
  cancelled: boolean
}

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
  const editSessionRef = useRef<ActiveEditSession | null>(null)

  const startEditing = (note: ChatMarginManualNote): void => {
    if (disabled) {
      return
    }
    editSessionRef.current = {
      noteId: note.id,
      draft: note.text,
      revision: 0,
      inFlightRevision: null,
      inFlightText: null,
      queuedCommitRevision: null,
      lastSubmittedRevision: null,
      lastSubmittedText: null,
      cancelled: false
    }
    setEditingId(note.id)
    setEditingDraft(note.text)
  }

  const submitRevision = (session: ActiveEditSession): void => {
    const trimmed = session.draft.trim()
    if (!trimmed) {
      if (editSessionRef.current === session) {
        editSessionRef.current = null
        setEditingId((current) => (current === session.noteId ? null : current))
      }
      return
    }
    const committedRevision = session.revision
    const committedText = trimmed
    session.inFlightRevision = committedRevision
    session.inFlightText = committedText
    session.queuedCommitRevision = null
    session.lastSubmittedRevision = committedRevision
    session.lastSubmittedText = committedText

    let pending: Promise<boolean | void>
    try {
      pending = Promise.resolve(onUpdateNote(session.noteId, committedText))
    } catch {
      pending = Promise.resolve(false)
    }

    void pending
      .catch(() => false)
      .then((ok) => {
        if (session.inFlightRevision === committedRevision) {
          session.inFlightRevision = null
          session.inFlightText = null
        }
        if (editSessionRef.current !== session || session.cancelled) {
          return
        }
        const latestTrimmed = session.draft.trim()
        const hasQueuedNewer =
          session.queuedCommitRevision !== null &&
          (session.revision > committedRevision || latestTrimmed !== committedText)
        if (hasQueuedNewer) {
          if (latestTrimmed) {
            submitRevision(session)
          } else {
            session.queuedCommitRevision = null
          }
          return
        }
        if (ok !== false) {
          // Close only when no newer local revision was typed while this save was in flight.
          if (session.revision === committedRevision) {
            editSessionRef.current = null
            setEditingId((current) => (current === session.noteId ? null : current))
          }
        } else {
          if (session.lastSubmittedRevision === committedRevision) {
            session.lastSubmittedRevision = null
            session.lastSubmittedText = null
          }
          // Keep the inline draft open when persistence rejects without clobbering newer typing.
          setEditingId(session.noteId)
          if (session.revision === committedRevision) {
            setEditingDraft(committedText)
          }
        }
      })
  }

  const commitEditing = (noteId: string): void => {
    if (disabled) {
      return
    }
    const session = editSessionRef.current
    if (!session || session.noteId !== noteId || session.cancelled) {
      return
    }
    const trimmed = session.draft.trim()
    if (!trimmed) {
      if (session.inFlightRevision === null) {
        editSessionRef.current = null
        setEditingId(null)
      }
      return
    }
    if (session.inFlightRevision !== null) {
      if (session.revision === session.inFlightRevision) {
        return
      }
      if (trimmed === session.inFlightText) {
        session.revision = session.inFlightRevision
        session.queuedCommitRevision = null
        return
      }
      // Queue newer edits made during an in-flight save so Enter/blur never drops them.
      session.queuedCommitRevision = session.revision
      return
    }
    if (
      session.lastSubmittedRevision === session.revision &&
      session.lastSubmittedText === trimmed
    ) {
      return
    }
    submitRevision(session)
  }

  const cancelEditing = (noteId: string): void => {
    const session = editSessionRef.current
    if (session && session.noteId === noteId) {
      session.cancelled = true
      session.queuedCommitRevision = null
      editSessionRef.current = null
    }
    setEditingId(null)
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
                  onChange={(event) => {
                    const nextValue = event.target.value
                    setEditingDraft(nextValue)
                    const session = editSessionRef.current
                    if (session && session.noteId === note.id) {
                      session.draft = nextValue
                      session.revision += 1
                    }
                  }}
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
                      cancelEditing(note.id)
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
                    if (editSessionRef.current?.noteId === note.id) {
                      cancelEditing(note.id)
                    }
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
