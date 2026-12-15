import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { GlobalCanvasNotesStore } from './global-canvas-notes-store'

let directory: string
let file: string

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'orca-canvas-notes-'))
  file = join(directory, 'global-canvas-notes.json')
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

function note(id: string, text: string) {
  return { id, text, x: -12, y: 34, createdAt: 10, updatedAt: 11 }
}

describe('global canvas note storage', () => {
  it('merges consecutive concurrent updates and rejects a stale overwrite', async () => {
    const store = new GlobalCanvasNotesStore(directory)
    const [first, second] = await Promise.all([
      store.save({ upsert: [note('a', '手写\n<literal>')] }),
      store.save({ upsert: [note('b', 'Retained across restart')] })
    ])
    expect(first.revision).toBe(1)
    expect(second.revision).toBe(2)
    await expect(store.save({ expectedRevision: 1, deleteIds: ['b'] })).rejects.toThrow(
      'revision conflict'
    )
    const restarted = new GlobalCanvasNotesStore(directory)
    const snapshot = await restarted.load()
    expect(snapshot).toMatchObject({
      version: 1,
      revision: 2,
      notes: [note('a', '手写\n<literal>'), note('b', 'Retained across restart')]
    })
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(snapshot)
    expect(await readdir(directory)).toEqual(['global-canvas-notes.json'])
  })

  it('preserves corrupt data before rejecting loads and writes', async () => {
    const broken = '{"version":1,"notes":['
    await writeFile(file, broken)
    const store = new GlobalCanvasNotesStore(directory)
    await expect(store.load()).rejects.toThrow('Backup saved')
    await expect(store.save({ upsert: [note('a', 'replacement')] })).rejects.toThrow('Backup saved')
    const backups = (await readdir(directory)).filter((name) =>
      name.startsWith('global-canvas-notes.json.corrupt-')
    )
    expect(backups).toHaveLength(1)
    expect(await readFile(join(directory, backups[0]), 'utf8')).toBe(broken)
    expect(await readFile(file, 'utf8')).toBe(broken)
  })

  it('rejects invalid renderer writes without publishing a file', async () => {
    const store = new GlobalCanvasNotesStore(directory)
    await expect(store.save({ upsert: [note('../escape', 'unsafe id')] })).rejects.toThrow(
      'Invalid'
    )
    await expect(store.save({ upsert: [{ ...note('a', 'text'), x: Infinity }] })).rejects.toThrow(
      'Invalid'
    )
    await expect(store.save({ upsert: [note('a', 'x'.repeat(16_385))] })).rejects.toThrow('Invalid')
    expect(await readdir(directory)).toEqual([])
  })
})
