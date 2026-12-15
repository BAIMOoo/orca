import { useEffect, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { extractIpcErrorMessage } from '@/runtime/errors/ipc-error'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { readGlobalCanvasVisibility } from './core/global-canvas-visibility-store'
import type { GlobalCanvasNoteRecord, GlobalCanvasNotesSnapshot } from './core/global-canvas-types'
import type { CanvasNoteUpdatePatch, CanvasPoint } from './ui/global-canvas-ui-types'

const EDIT_DELAY_MS = 350
const MAX_TEXT_LENGTH = 16_384

type NotesState = {
  notes: GlobalCanvasNoteRecord[]
  error: string | null
}

// Pending edits live through an overlay unmount and a failed save, within the same renderer.
function createNotesSession() {
  const listeners = new Set<() => void>()
  const pending = new Map<string, GlobalCanvasNoteRecord | null>()
  let state: NotesState = { notes: [], error: null }
  let base: GlobalCanvasNotesSnapshot | undefined
  let busy = false
  let timer: ReturnType<typeof setTimeout> | undefined

  function publish(error = state.error): void {
    const notes = new Map(base?.notes.map((note) => [note.id, note]))
    for (const [id, note] of pending) {
      if (note) {
        notes.set(id, note)
      } else {
        notes.delete(id)
      }
    }
    state = { notes: [...notes.values()], error }
    for (const listener of listeners) {
      listener()
    }
  }

  function reportError(error: unknown): void {
    const detail = extractIpcErrorMessage(error, String(error))
    publish(detail)
    if (!readGlobalCanvasVisibility().canvasOpen) {
      toast.error(detail)
    }
  }

  async function load(): Promise<void> {
    if (busy) {
      return
    }
    busy = true
    try {
      const snapshot = await window.api.globalCanvasNotes.load()
      const before = new Map(base?.notes.map((note) => [note.id, note]))
      const after = new Map(snapshot.notes.map((note) => [note.id, note]))
      // Retrying a stale revision is safe only when no pending note changed on disk.
      if (
        [...pending.keys()].some(
          (id) => JSON.stringify(before.get(id)) !== JSON.stringify(after.get(id))
        )
      ) {
        return
      }
      base = snapshot
      publish(null)
    } catch (error) {
      reportError(error)
    } finally {
      busy = false
      if (timer === undefined) {
        void flush()
      }
    }
  }

  async function flush(): Promise<void> {
    clearTimeout(timer)
    timer = undefined
    if (busy || !base || pending.size === 0 || state.error) {
      return
    }
    busy = true
    const batch = new Map(pending)
    const upsert: GlobalCanvasNoteRecord[] = []
    const deleteIds: string[] = []
    for (const [id, note] of batch) {
      if (note) {
        upsert.push(note)
      } else {
        deleteIds.push(id)
      }
    }
    try {
      base = await window.api.globalCanvasNotes.save({
        expectedRevision: base.revision,
        upsert,
        deleteIds
      })
      for (const [id, note] of batch) {
        if (pending.get(id) === note) {
          pending.delete(id)
        }
      }
      publish(null)
    } catch (error) {
      reportError(error)
    } finally {
      busy = false
      if (timer === undefined && pending.size > 0 && !state.error) {
        void flush()
      }
    }
  }

  function change(id: string, note: GlobalCanvasNoteRecord | null, immediate: boolean): void {
    pending.set(id, note)
    publish()
    if (immediate) {
      void flush()
    } else {
      clearTimeout(timer)
      timer = setTimeout(() => void flush(), EDIT_DELAY_MS)
    }
  }

  function update(id: string, patch: Partial<GlobalCanvasNoteRecord>, immediate: boolean): void {
    const note = state.notes.find((candidate) => candidate.id === id)
    if (note) {
      change(id, { ...note, ...patch, updatedAt: Math.max(note.updatedAt, Date.now()) }, immediate)
    }
  }

  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => state,
    load,
    flush,
    create(position: CanvasPoint): void {
      const id = createNonSecureContextUuid()
      const now = Date.now()
      change(id, { ...position, id, text: '', createdAt: now, updatedAt: now }, false)
    },
    update(id: string, patch: CanvasNoteUpdatePatch): void {
      update(
        id,
        patch.text === undefined ? patch : { ...patch, text: patch.text.slice(0, MAX_TEXT_LENGTH) },
        patch.text === undefined
      )
    },
    remove(id: string): void {
      change(id, null, true)
    },
    move(id: string, position: CanvasPoint): void {
      update(id, position, true)
    }
  }
}

const notesSession = createNotesSession()

export function useGlobalCanvasNotes() {
  const state = useSyncExternalStore(notesSession.subscribe, notesSession.getSnapshot)
  useEffect(() => {
    const flush = (): void => {
      void notesSession.flush()
    }
    void notesSession.load()
    window.addEventListener('beforeunload', flush)
    return () => {
      window.removeEventListener('beforeunload', flush)
      flush()
    }
  }, [])
  return { ...state, actions: notesSession }
}
