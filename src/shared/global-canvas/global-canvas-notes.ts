export type GlobalCanvasNoteColor = 'amber' | 'sage' | 'sky' | 'lavender' | 'neutral'

export type GlobalCanvasNoteRecord = {
  id: string
  text: string
  x: number
  y: number
  width?: number
  color?: GlobalCanvasNoteColor
  createdAt: number
  updatedAt: number
}

export type GlobalCanvasNotesSnapshot = {
  version: 1
  revision: number
  updatedAt: number
  notes: GlobalCanvasNoteRecord[]
}

export type GlobalCanvasNotesSave = {
  expectedRevision?: number
  upsert?: GlobalCanvasNoteRecord[]
  deleteIds?: string[]
}

export type GlobalCanvasNotesApi = {
  load(): Promise<GlobalCanvasNotesSnapshot>
  save(request: GlobalCanvasNotesSave): Promise<GlobalCanvasNotesSnapshot>
}

export const GLOBAL_CANVAS_NOTES_LOAD = 'globalCanvasNotes:load'
export const GLOBAL_CANVAS_NOTES_SAVE = 'globalCanvasNotes:save'
