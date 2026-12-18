import { dirname } from 'node:path'
import type { IngestFile } from '../ingest/ingest-source'
import type { DiscoveredRoot } from '../ingest/source-discovery'

export function watchDirectories(roots: DiscoveredRoot[], files: Iterable<IngestFile>): string[] {
  const approved = [...new Set(roots.flatMap((root) => root.watchDirs ?? []))].slice(0, 16)
  const active = new Map<string, bigint>()
  for (const file of files) {
    const dir = dirname(file.path)
    if (approved.includes(dir)) {
      continue
    }
    const mtime = file.fingerprint.mtimeNs
    const previous = active.get(dir)
    if (previous !== undefined && previous >= mtime) {
      continue
    }
    active.set(dir, mtime)
    if (active.size > 16) {
      let oldest = dir
      for (const [path, time] of active) {
        if (time < active.get(oldest)!) {
          oldest = path
        }
      }
      active.delete(oldest)
    }
  }
  return [...approved, ...active.keys()]
}
