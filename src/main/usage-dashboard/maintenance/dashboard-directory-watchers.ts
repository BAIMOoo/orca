import { watch, type FSWatcher } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import type { UsageDashboardProviderId } from '../../../shared/usage-dashboard/types'
import { assertWslUncPathRunning, wslDistroForPath } from '../../wsl/filesystem/wsl-unc-access-gate'

const MAX_WATCHERS_PER_PROVIDER = 32

export class DashboardDirectoryWatchers {
  private readonly watches = new Map<UsageDashboardProviderId, Map<string, FSWatcher>>()
  private readonly generations = new Map<UsageDashboardProviderId, number>()
  private readonly failed = new Set<string>()
  private disposed = false

  constructor(private readonly markDirty: (provider: UsageDashboardProviderId) => void) {}

  async update(provider: UsageDashboardProviderId, paths: string[]) {
    if (this.disposed) {
      return
    }
    const generation = (this.generations.get(provider) ?? 0) + 1
    this.generations.set(provider, generation)
    const existing = this.watches.get(provider) ?? new Map<string, FSWatcher>()
    this.watches.set(provider, existing)
    const wanted = new Set(paths.slice(0, MAX_WATCHERS_PER_PROVIDER))
    for (const [path, watcher] of existing) {
      if (!wanted.has(path)) {
        watcher.close()
        existing.delete(path)
      }
    }
    for (const path of wanted) {
      if (existing.has(path) || !isAbsolute(path)) {
        continue
      }
      // UNC and mapped WSL paths can wake stopped distributions; use the patrol for those roots.
      if (path.startsWith('\\\\') || path.startsWith('//') || wslDistroForPath(path)) {
        continue
      }
      try {
        await assertWslUncPathRunning(path)
        if (!(await lstat(path)).isDirectory()) {
          continue
        }
        if (this.disposed || this.generations.get(provider) !== generation) {
          return
        }
        const watcher = watch(path, { persistent: false }, () => this.markDirty(provider))
        this.failed.delete(path)
        existing.set(path, watcher)
        watcher.on('error', () => {
          if (existing.get(path) !== watcher) {
            return
          }
          watcher.close()
          existing.delete(path)
          this.failed.add(path)
          this.markDirty(provider)
        })
      } catch {
        if (
          !this.disposed &&
          this.generations.get(provider) === generation &&
          !this.failed.has(path)
        ) {
          if (this.failed.size >= 160) {
            this.failed.clear()
          }
          this.failed.add(path)
          this.markDirty(provider)
        }
      }
    }
  }

  clear() {
    for (const [provider, watchers] of this.watches) {
      this.generations.set(provider, (this.generations.get(provider) ?? 0) + 1)
      for (const watcher of watchers.values()) {
        watcher.close()
      }
      watchers.clear()
    }
    this.watches.clear()
    this.failed.clear()
  }

  dispose() {
    this.disposed = true
    this.clear()
  }
}
