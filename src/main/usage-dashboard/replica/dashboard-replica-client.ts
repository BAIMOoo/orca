import type { Worker } from 'node:worker_threads'
import type {
  UsageDashboardClearReplicaCacheResponse,
  UsageDashboardReadReplicasResponse,
  UsageDashboardReplicaErrorReason,
  UsageDashboardReplicaResult,
  UsageDashboardSetAllScopeAdmittedResponse,
  UsageDashboardWriteReplicaResponse
} from '../../../shared/usage-dashboard/replica-types'
import { spawnWorkerThread } from '../../worker-threads/worker-thread-spawn'
import {
  currentWorkerEntryLayout,
  resolveWorkerThreadEntryPath
} from '../../worker-threads/worker-thread-entry-path'
import { USAGE_SCAN_WORKER_ENTRY_FILENAME } from '../../usage/scan-worker/usage-scan-worker-spawn'
import type { ReplicaCommand, ReplicaMessage, ReplicaValue } from './replica-worker-protocol'

type Result = UsageDashboardReplicaResult<ReplicaValue>
type Failure = Extract<Result, { ok: false }>

export class DashboardReplicaClient {
  private worker: Worker | null = null
  private ready?: Promise<Failure | undefined>
  private nextStart = 0
  private failures = 0
  private failure: Failure = { ok: false, reason: 'worker-failed' }
  private nextId = 1
  private readonly pending = new Map<number, (result: Result) => void>()
  private closing?: Promise<void>
  private disposed = false

  constructor(
    private readonly baseDir: string,
    private readonly workerPath?: string,
    private readonly budgetBytes?: number
  ) {}

  private backoff(reason: UsageDashboardReplicaErrorReason): Failure {
    this.nextStart = Date.now() + Math.min(30_000, 1000 * 2 ** Math.min(this.failures++, 5))
    return (this.failure = { ok: false, reason })
  }

  private start(): Promise<Failure | undefined> {
    if (this.disposed) {
      return Promise.resolve({ ok: false, reason: 'disposed' })
    }
    if (this.ready) {
      return this.ready
    }
    if (Date.now() < this.nextStart) {
      return Promise.resolve(this.failure)
    }
    const ready = Promise.withResolvers<Failure | undefined>()
    let worker: Worker
    try {
      worker = spawnWorkerThread(
        this.workerPath ??
          resolveWorkerThreadEntryPath(
            currentWorkerEntryLayout(__dirname),
            USAGE_SCAN_WORKER_ENTRY_FILENAME
          ),
        {
          name: 'orca-usage-scan',
          workerData: {
            mode: 'dashboard-replica',
            baseDir: this.baseDir,
            budgetBytes: this.budgetBytes
          }
        }
      )
    } catch {
      return Promise.resolve(this.backoff('worker-failed'))
    }
    this.worker = worker
    this.ready = ready.promise
    const fail = (reason: UsageDashboardReplicaErrorReason) => {
      if (this.worker !== worker) {
        return
      }
      clearTimeout(timer)
      this.worker = null
      this.ready = undefined
      const failure = this.backoff(reason)
      ready.resolve(failure)
      for (const resolve of this.pending.values()) {
        resolve(failure)
      }
      this.pending.clear()
    }
    const timer = setTimeout(() => {
      fail('worker-failed')
      void worker.terminate()
    }, 30_000)
    timer.unref()
    worker.on('message', (message: ReplicaMessage) => {
      if (this.worker !== worker) {
        return
      }
      if (message.type === 'ready') {
        clearTimeout(timer)
        this.failures = 0
        ready.resolve(undefined)
        worker.unref()
      } else if (message.type === 'unavailable') {
        fail(message.reason)
      } else {
        const resolve = this.pending.get(message.id)
        this.pending.delete(message.id)
        resolve?.(message.result)
        if (!this.pending.size) {
          worker.unref()
        }
      }
    })
    worker.once('error', () => fail('worker-failed'))
    worker.once('exit', () => fail('worker-failed'))
    return ready.promise
  }

  request(
    command: Extract<ReplicaCommand, { operation: 'readReplicas' }>
  ): Promise<UsageDashboardReadReplicasResponse>
  request(
    command: Extract<ReplicaCommand, { operation: 'writeReplica' }>
  ): Promise<UsageDashboardWriteReplicaResponse>
  request(
    command: Extract<ReplicaCommand, { operation: 'evictHost' | 'clearAll' }>
  ): Promise<UsageDashboardClearReplicaCacheResponse>
  request(
    command: Extract<ReplicaCommand, { operation: 'setAllScopeAdmitted' }>
  ): Promise<UsageDashboardSetAllScopeAdmittedResponse>
  async request(command: Exclude<ReplicaCommand, { operation: 'shutdown' }>): Promise<Result> {
    const failure = await this.start()
    if (failure) {
      return failure
    }
    return this.dispatch(command)
  }

  private dispatch(command: ReplicaCommand): Promise<Result> {
    if (this.disposed && command.operation !== 'shutdown') {
      return Promise.resolve({ ok: false, reason: 'disposed' })
    }
    const worker = this.worker
    if (!worker) {
      return Promise.resolve(this.failure)
    }
    const id = this.nextId++
    const result = Promise.withResolvers<Result>()
    this.pending.set(id, result.resolve)
    worker.ref()
    try {
      worker.postMessage({ ...command, id })
    } catch {
      this.pending.delete(id)
      result.resolve({ ok: false, reason: 'worker-failed' })
      if (!this.pending.size) {
        worker.unref()
      }
    }
    return result.promise
  }

  dispose(): Promise<void> {
    return (this.closing ??= this.shutdown())
  }

  private async shutdown(): Promise<void> {
    this.disposed = true
    const worker = this.worker
    if (!worker) {
      return
    }
    worker.ref()
    const exited = new Promise<void>((resolve) => worker.once('exit', () => resolve()))
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        (async () => {
          if (!(await this.ready)) {
            await this.dispatch({ operation: 'shutdown' })
          }
          await exited
        })(),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 5000)
        })
      ])
    } finally {
      clearTimeout(timer)
      if (worker.threadId !== -1) {
        await worker.terminate()
      }
    }
  }
}
