import { lstat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'
import { encodeUsageCacheJson, readUsageCacheJson } from '../usage/cache/usage-cache-json'
import { UsageCacheSnapshotWriter } from '../usage/cache/usage-cache-snapshot-writer'
import type { DashboardSource, ParsedUsageFile } from './dashboard-source'
import { usageEventSchema, usageKey, usageModelId } from './usage-dashboard-event'

const CACHE_SCHEMA_VERSION = 2

const entrySchema = lazyZodSchema(() =>
  z.object({
    fingerprint: z.string(),
    parsed: z.object({
      events: z.array(usageEventSchema),
      corrupt: z.boolean(),
      archiveSkipped: z.boolean().optional(),
      lastModel: z.string().transform(usageModelId).optional(),
      sessionCwd: z.string().max(4096).refine(isAbsolute).optional()
    })
  })
)

type CacheEntry = {
  fingerprint: string
  parsed: ParsedUsageFile
}

async function sourceVersion(source: DashboardSource) {
  const stats = await lstat(source.path, { bigint: true })
  if (!stats.isFile()) {
    return null
  }
  const physicalId = stats.ino === 0n ? source.path : `${stats.dev}:${stats.ino}`
  const version = [stats.mtimeNs, stats.size]
  if (source.wal) {
    const wal = await lstat(`${source.path}-wal`, { bigint: true }).catch((error: unknown) => {
      if (!isDefinitiveAbsence(error)) {
        throw error
      }
      return null
    })
    if (wal && wal.size > 0n) {
      version.push(wal.ino, wal.mtimeNs, wal.size)
    }
  }
  return { physicalId, fingerprint: version.join(':') }
}

export class UsageDashboardFileCache {
  private readonly entries = new Map<string, CacheEntry>()
  private readonly writer: UsageCacheSnapshotWriter
  private readonly path: string
  private loaded = false
  private dirty = false

  constructor(userDataPath: string) {
    this.path = join(userDataPath, 'orca-usage-dashboard-cache-v1.json')
    this.writer = new UsageCacheSnapshotWriter('[usage-dashboard]', () => this.path)
  }

  async load() {
    if (this.loaded) {
      return
    }
    this.loaded = true
    if (!(await lstat(this.path).catch(() => null))?.isFile()) {
      return
    }
    const data = await readUsageCacheJson<unknown>(this.path).catch(() => null)
    if (
      !data ||
      typeof data !== 'object' ||
      !('schemaVersion' in data) ||
      data.schemaVersion !== CACHE_SCHEMA_VERSION ||
      !('files' in data) ||
      !data.files ||
      typeof data.files !== 'object'
    ) {
      return
    }
    for (const [key, file] of Object.entries(data.files)) {
      if (!/^(antigravity|codex|claude|opencode|muse):[a-f0-9]{64}$/.test(key)) {
        continue
      }
      const result = entrySchema.safeParse(file)
      if (result.success) {
        this.entries.set(key, {
          fingerprint: result.data.fingerprint,
          parsed: { ...result.data.parsed, lastModel: result.data.parsed.lastModel ?? undefined }
        })
      }
    }
  }

  async read(source: DashboardSource, seenFiles: Set<string>, force: boolean, signal: AbortSignal) {
    const version = await sourceVersion(source)
    if (!version) {
      return null
    }
    const physicalKey = `${source.provider}:${version.physicalId}`
    if (seenFiles.has(physicalKey)) {
      return null
    }
    const key = `${source.provider}:${usageKey(JSON.stringify([version.physicalId, source.agySession]))}`
    const existing = this.entries.get(key)
    if (!force && existing?.fingerprint === version.fingerprint) {
      seenFiles.add(physicalKey)
      return { key, parsed: existing.parsed, cacheHit: true }
    }
    const parsed = await source.parse(signal)
    const current = await sourceVersion(source)
    if (current?.physicalId === version.physicalId && current.fingerprint === version.fingerprint) {
      this.entries.set(key, { fingerprint: version.fingerprint, parsed })
      this.dirty = true
    }
    seenFiles.add(physicalKey)
    return { key, parsed, cacheHit: false }
  }

  async save(prunePrefixes: Set<string>, retained: Set<string>) {
    for (const key of this.entries.keys()) {
      if (prunePrefixes.has(key.split(':')[0]) && !retained.has(key)) {
        this.entries.delete(key)
        this.dirty = true
      }
    }
    if (!this.dirty) {
      return
    }
    await this.writer
      .write(() =>
        encodeUsageCacheJson({
          schemaVersion: CACHE_SCHEMA_VERSION,
          files: Object.fromEntries(this.entries)
        })
      )
      .then(
        () => {
          this.dirty = false
        },
        () => {}
      )
  }
}
