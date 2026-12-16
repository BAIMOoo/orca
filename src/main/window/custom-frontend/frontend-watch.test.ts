import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { validateFrontendSource } from './frontend-source'
import { watchCustomFrontend, type CustomFrontendWatchRuntime } from './frontend-watch'

let sandbox: string
let build: string

beforeEach(async () => {
  sandbox = await realpath(await mkdtemp(join(tmpdir(), 'orca-frontend-watch-')))
  build = join(sandbox, 'build')
  await mkdir(build)
  await writeFile(join(build, 'index.html'), 'old build')
})

afterEach(async () => rm(sandbox, { recursive: true, force: true }))

function watcherRuntime() {
  const listeners = new Map<string, (filename: string | null) => void>()
  const queue = new Set<() => void | Promise<void>>()
  const runtime: CustomFrontendWatchRuntime = {
    observe(directory, onEvent) {
      listeners.set(directory, onEvent)
      return () => {
        if (listeners.get(directory) === onEvent) {
          listeners.delete(directory)
        }
      }
    },
    schedule(callback) {
      queue.add(callback)
      return () => queue.delete(callback)
    }
  }
  return {
    runtime,
    emit: (directory: string, filename: string | null) => listeners.get(directory)?.(filename),
    async tick() {
      const due = [...queue]
      queue.clear()
      await Promise.all(due.map((callback) => callback()))
    }
  }
}

it('ignores NTFS read and chunk noise, and reports each new index once across directory replacement', async () => {
  const approved = await validateFrontendSource(build)
  if (!approved.ok) {
    throw new Error('Fixture is not a local frontend')
  }
  const io = watcherRuntime()
  const events: (boolean | string)[] = []
  const watcher = watchCustomFrontend(
    approved.approvedRealRoot,
    approved.indexVersion,
    {
      onUpdateDetected: () => events.push('updated'),
      onAvailabilityChanged: (error) => events.push(error !== null)
    },
    io.runtime
  )
  try {
    await io.tick()
    await readFile(join(build, 'index.html'))
    io.emit(build, 'index.html')
    io.emit(build, null)
    await writeFile(join(build, 'chunk.js'), 'chunk changed')
    io.emit(build, 'chunk.js')
    io.emit(sandbox, 'build')
    await io.tick()
    expect(events).toEqual([])

    await writeFile(join(build, 'index.html'), 'new index with a different size')
    io.emit(build, 'index.html')
    io.emit(build, 'index.html')
    await io.tick()
    expect(events).toEqual(['updated'])

    await rename(build, join(sandbox, 'retired'))
    io.emit(sandbox, 'build')
    await io.tick()
    await mkdir(build)
    await writeFile(join(build, 'index.html'), 'rebuilt index')
    io.emit(sandbox, 'build')
    io.emit(sandbox, 'build')
    await io.tick()
    expect(events).toEqual(['updated', true, false, 'updated'])

    await writeFile(join(build, 'index.html'), 'a later update')
    io.emit(build, 'index.html')
    watcher.dispose()
    await io.tick()
    expect(events).toEqual(['updated', true, false, 'updated'])
  } finally {
    watcher.dispose()
  }
})
