import type { UsageDashboardProviderId } from '../../../shared/usage-dashboard/types'
import type { Worker } from 'node:worker_threads'
import { spawnWorkerThread } from '../../worker-threads/worker-thread-spawn'
import {
  currentWorkerEntryLayout,
  resolveWorkerThreadEntryPath
} from '../../worker-threads/worker-thread-entry-path'
import { USAGE_SCAN_WORKER_ENTRY_FILENAME } from '../../usage/scan-worker/usage-scan-worker-spawn'
import type { LedgerPublicationSnapshot } from '../ledger/ledger-publication-store'
import type { IndexCommand, IndexMessage, IndexResult } from './dashboard-index-protocol'

export class DashboardIndexError extends Error {
  constructor(readonly reason: string) {
    super(`Usage dashboard index unavailable: ${reason}`)
  }
}

type Pending = {
  operation: IndexCommand['operation']
  resolve(value: IndexResult): void
  reject(error: Error): void
}

export class DashboardIndexWorkerClient {
  private worker: Worker | null = null
  private ready: Promise<void> | null = null
  private nextStart = 0
  private consecutiveFailures = 0
  private startupReason = 'worker-exited'
  private readonly pending = new Map<number, Pending>()
  private nextId = 1
  private disposed = false
  private admitted = false
  private admissionOverride: boolean | undefined
  nextFutureMs?: number
  private latestPublication: LedgerPublicationSnapshot | null = null
  private closing: Promise<void> | null = null

  constructor(
    private readonly baseDir: string,
    private readonly workerPath?: string,
    private readonly onWatchRoots?: (provider: UsageDashboardProviderId, paths: string[]) => void
  ) {}

  get state(): 'idle' | 'reconciling' | 'verifying' | 'unavailable' {
    if (!this.worker) {
      return this.startupReason === 'worker-exited' && !this.nextStart ? 'idle' : 'unavailable'
    }
    const pending = [...this.pending.values()]
    if (pending.some((request) => request.operation === 'verify')) {
      return 'verifying'
    }
    return pending.length ? 'reconciling' : 'idle'
  }

  get allScopeAdmitted(): boolean {
    return this.admissionOverride ?? this.admitted
  }

  get persistedAdmission(): boolean {
    return this.admitted
  }

  setAdmission(admitted: boolean): void {
    this.admissionOverride = admitted
    this.acceptPublication(this.latestPublication)
  }

  getLatestPublication(): LedgerPublicationSnapshot | null {
    return this.latestPublication
  }

  private acceptPublication(snapshot: LedgerPublicationSnapshot | null) {
    if (
      !snapshot ||
      this.allScopeAdmitted ||
      !snapshot.blocks.some((block) => block.scope === 'all')
    ) {
      this.latestPublication = snapshot
      return
    }
    this.latestPublication = {
      publication: {
        ...snapshot.publication,
        manifest: snapshot.publication.manifest.filter((entry) => entry.scope === 'orca')
      },
      blocks: snapshot.blocks.filter((block) => block.scope === 'orca')
    }
  }

  private backoff(reason: string) {
    this.startupReason = reason
    this.nextStart =
      Date.now() + Math.min(30_000, 1000 * 2 ** Math.min(this.consecutiveFailures++, 5))
  }

  start(): Promise<void> {
    if (this.disposed) {
      return Promise.reject(new DashboardIndexError('disposed'))
    }
    if (this.ready) {
      return this.ready
    }
    if (Date.now() < this.nextStart) {
      return Promise.reject(new DashboardIndexError(this.startupReason))
    }
    const ready = Promise.withResolvers<void>()
    this.ready = ready.promise
    let worker: Worker
    try {
      worker = spawnWorkerThread(
        this.workerPath ??
          resolveWorkerThreadEntryPath(
            currentWorkerEntryLayout(__dirname),
            USAGE_SCAN_WORKER_ENTRY_FILENAME
          ),
        { name: 'orca-usage-scan', workerData: { mode: 'dashboard-index', baseDir: this.baseDir } }
      )
    } catch {
      this.ready = null
      this.backoff('worker-start-failed')
      ready.reject(new DashboardIndexError(this.startupReason))
      return ready.promise
    }
    this.worker = worker
    let startupTimer: ReturnType<typeof setTimeout> | undefined
    const fail = (reason: string) => {
      if (this.worker !== worker) {
        return
      }
      this.worker = null
      this.ready = null
      if (startupTimer) {
        clearTimeout(startupTimer)
      }
      this.backoff(reason)
      const error = new DashboardIndexError(reason)
      ready.reject(error)
      for (const request of this.pending.values()) {
        request.reject(error)
      }
      this.pending.clear()
    }
    startupTimer = setTimeout(() => {
      fail('worker-start-timeout')
      void worker.terminate()
    }, 30_000)
    startupTimer.unref()
    worker.on('message', (message: IndexMessage) => {
      if (this.worker !== worker) {
        return
      }
      switch (message.type) {
        case 'ready':
          clearTimeout(startupTimer)
          this.consecutiveFailures = 0
          this.admitted = message.admitted
          this.nextFutureMs = message.nextFutureMs
          this.acceptPublication(message.snapshot)
          ready.resolve()
          if (!this.pending.size) {
            worker.unref()
          }
          break
        case 'publication-updated':
          this.nextFutureMs = message.nextFutureMs
          this.admitted = message.admitted
          this.acceptPublication(message.snapshot)
          break
        case 'watch-roots':
          if (!this.disposed && message.admitted === this.allScopeAdmitted) {
            this.onWatchRoots?.(message.provider, message.paths)
          }
          break
        case 'unavailable':
          fail(message.reason)
          break
        case 'result':
        case 'error': {
          const request = this.pending.get(message.id)
          if (!request) {
            return
          }
          this.pending.delete(message.id)
          if (message.type === 'result') {
            request.resolve(message.result)
          } else {
            request.reject(new DashboardIndexError(message.reason))
          }
          if (!this.pending.size) {
            worker.unref()
          }
          break
        }
      }
    })
    worker.once('error', () => fail('worker-failed'))
    worker.once('exit', () => fail('worker-exited'))
    return ready.promise
  }

  whenReady(): Promise<void> {
    return this.start()
  }

  async request(command: Exclude<IndexCommand, { operation: 'shutdown' }>): Promise<IndexResult> {
    await this.start()
    return this.dispatch(command)
  }

  private dispatch(command: IndexCommand): Promise<IndexResult> {
    if (this.disposed && command.operation !== 'shutdown') {
      return Promise.reject(new DashboardIndexError('disposed'))
    }
    const worker = this.worker
    if (!worker) {
      return Promise.reject(new DashboardIndexError(this.startupReason))
    }
    const id = this.nextId++
    const result = Promise.withResolvers<IndexResult>()
    this.pending.set(id, { ...result, operation: command.operation })
    worker.ref()
    try {
      worker.postMessage({ ...command, id })
    } catch {
      this.pending.delete(id)
      result.reject(new DashboardIndexError('worker-send-failed'))
      if (!this.pending.size) {
        worker.unref()
      }
    }
    return result.promise
  }

  dispose(): Promise<void> {
    this.closing ??= this.shutdown()
    return this.closing
  }

  private async shutdown(): Promise<void> {
    this.disposed = true
    const worker = this.worker
    if (!worker) {
      return
    }
    worker.ref()
    const exited = new Promise<void>((resolve) => worker.once('exit', () => resolve()))
    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        (async () => {
          await this.ready
          await this.dispatch({ operation: 'shutdown' })
          await exited
        })(),
        new Promise<void>((resolve) => {
          timeout = setTimeout(resolve, 5000)
        })
      ])
    } catch {
      // The worker may already have exited.
    } finally {
      if (timeout) {
        clearTimeout(timeout)
      }
      if (worker.threadId !== -1) {
        await worker.terminate()
      }
    }
  }
}
