import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, open } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { GlobalCanvasNotesSnapshot } from '../../shared/global-canvas/global-canvas-notes'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { AtomicSnapshotWriter } from './atomic-snapshot-writer'

const MAX_NOTES = 500
const MAX_FILE_BYTES = 8 * 1024 * 1024
function noteSchemas() {
  const noteId = z
    .string()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9_-]+$/)
  const timestamp = z.number().int().min(0).max(8.64e15)
  const revision = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
  const position = z.number().min(-1e7).max(1e7)
  const note = z
    .strictObject({
      id: noteId,
      text: z.string().max(16_384),
      x: position,
      y: position,
      width: z.number().positive().max(10_000).optional(),
      color: z.enum(['amber', 'sage', 'sky', 'lavender', 'neutral']).optional(),
      createdAt: timestamp,
      updatedAt: timestamp
    })
    .refine((record) => record.createdAt <= record.updatedAt)
  return { noteId, timestamp, revision, notes: z.array(note).max(MAX_NOTES) }
}

const snapshotSchema = lazyZodSchema(() => {
  const { revision, timestamp, notes } = noteSchemas()
  return z
    .strictObject({ version: z.literal(1), revision, updatedAt: timestamp, notes })
    .refine(
      (snapshot) => new Set(snapshot.notes.map(({ id }) => id)).size === snapshot.notes.length
    )
})
const saveSchema = lazyZodSchema(() => {
  const { noteId, revision, notes } = noteSchemas()
  return z
    .strictObject({
      expectedRevision: revision.optional(),
      upsert: notes.optional(),
      deleteIds: z.array(noteId).max(MAX_NOTES).optional()
    })
    .refine(({ upsert, deleteIds }) => {
      const ids = [...(upsert ?? []).map(({ id }) => id), ...(deleteIds ?? [])]
      return ids.length > 0 && new Set(ids).size === ids.length
    })
})

export class GlobalCanvasNotesStore {
  private readonly file: string
  private readonly writer: AtomicSnapshotWriter
  private queue: Promise<unknown> = Promise.resolve()
  private corruptBackup: string | undefined

  constructor(profileDirectory: string) {
    this.file = join(profileDirectory, 'global-canvas-notes.json')
    this.writer = new AtomicSnapshotWriter(() => this.file, { fileMode: 0o600 })
  }

  load(): Promise<GlobalCanvasNotesSnapshot> {
    return this.enqueue(() => this.read())
  }

  save(input: unknown): Promise<GlobalCanvasNotesSnapshot> {
    return this.enqueue(async () => {
      const request = saveSchema.safeParse(input)
      if (!request.success) {
        throw new Error('Invalid Global Canvas notes update.')
      }
      const { expectedRevision, upsert, deleteIds } = request.data
      const current = await this.read()
      if (expectedRevision !== undefined && current.revision !== expectedRevision) {
        throw new Error('Global Canvas notes revision conflict. Reload and retry the update.')
      }
      const byId = new Map(current.notes.map((record) => [record.id, record]))
      for (const id of deleteIds ?? []) {
        byId.delete(id)
      }
      for (const record of upsert ?? []) {
        byId.set(record.id, record)
      }
      const next = snapshotSchema.safeParse({
        version: 1,
        revision: current.revision + 1,
        updatedAt: Date.now(),
        notes: [...byId.values()]
      })
      if (!next.success) {
        throw new Error('Global Canvas notes storage limit exceeded.')
      }
      const json = JSON.stringify(next.data)
      if (Buffer.byteLength(json) > MAX_FILE_BYTES) {
        throw new Error('Global Canvas notes storage limit exceeded.')
      }
      await this.writer.write(() => json)
      return next.data
    })
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation)
    this.queue = result.catch(() => {})
    return result
  }

  private async read(): Promise<GlobalCanvasNotesSnapshot> {
    const file = await open(this.file, 'r').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        return null
      }
      throw error
    })
    if (!file) {
      this.corruptBackup = undefined
      return { version: 1, revision: 0, updatedAt: 0, notes: [] }
    }
    let content: Buffer | undefined
    try {
      const stat = await file.stat()
      if (stat.isFile() && stat.size <= MAX_FILE_BYTES) {
        const buffer = Buffer.alloc(stat.size + 1)
        const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
        if (bytesRead === stat.size) {
          content = buffer.subarray(0, bytesRead)
        }
      }
    } finally {
      await file.close()
    }
    let decoded: unknown
    if (content) {
      try {
        decoded = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(content))
      } catch {
        // Invalid bytes and truncated JSON follow the same recovery path.
      }
    }
    const parsed = snapshotSchema.safeParse(decoded)
    if (parsed.success) {
      this.corruptBackup = undefined
      return parsed.data
    }
    if (!this.corruptBackup) {
      const backup = `${this.file}.corrupt-${Date.now()}-${randomUUID()}`
      await copyFile(this.file, backup, constants.COPYFILE_EXCL)
      this.corruptBackup = backup
    }
    throw new Error(`Global Canvas notes are unreadable. Backup saved at ${this.corruptBackup}.`)
  }
}
