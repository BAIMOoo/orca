import type { MessagePort } from 'node:worker_threads'
import { LedgerUnavailableError } from '../ledger/ledger-db'
import { UsageDashboardLedger } from '../ledger/ledger-store'
import { DashboardIndexEngine } from './dashboard-index-engine'
import type { IndexMessage, IndexRequest } from './dashboard-index-protocol'

export function startDashboardIndexWorker(port: MessagePort, baseDir: string): void {
  const send = (message: IndexMessage) => port.postMessage(message)
  let ledger: UsageDashboardLedger | undefined
  let engine: DashboardIndexEngine
  try {
    ledger = UsageDashboardLedger.open(baseDir)
    engine = new DashboardIndexEngine(
      ledger,
      (snapshot, admitted, nextFutureMs) =>
        send({ type: 'publication-updated', snapshot, admitted, nextFutureMs }),
      (provider, paths, admitted) => send({ type: 'watch-roots', provider, paths, admitted })
    )
    send({ type: 'ready', ...engine.initial })
  } catch (error) {
    ledger?.close()
    send({
      type: 'unavailable',
      reason: error instanceof LedgerUnavailableError ? error.reason : 'open-failed'
    })
    port.close()
    return
  }
  const opened = ledger
  const queue: IndexRequest[] = []
  let running = false
  let closing = false
  let active: IndexRequest | undefined
  let preempted = false
  const drain = async () => {
    if (running) {
      return
    }
    running = true
    try {
      while (queue.length) {
        const request = queue.splice(0, 1)[0]
        active = request
        preempted = false
        if (request.operation === 'shutdown') {
          opened.close()
          send({ type: 'result', id: request.id, result: { blocks: [], parsedBytes: 0 } })
          port.close()
          return
        }
        try {
          const result = await engine.run(request)
          send({ type: 'result', id: request.id, result })
        } catch (error) {
          if (preempted) {
            queue.push(request)
          } else {
            send({
              type: 'error',
              id: request.id,
              reason: error instanceof LedgerUnavailableError ? error.reason : 'index-failed'
            })
          }
        }
      }
    } finally {
      active = undefined
      running = false
    }
  }
  port.on('message', (request: IndexRequest) => {
    if (closing) {
      return
    }
    closing = request.operation === 'shutdown'
    if (request.operation === 'revokeAll' || closing) {
      preempted = false
      engine.interrupt()
      if (request.operation === 'revokeAll') {
        for (let index = queue.length - 1; index >= 0; index--) {
          const queued = queue[index]
          if ('allScopeAdmitted' in queued && queued.allScopeAdmitted) {
            queue.splice(index, 1)
            send({ type: 'error', id: queued.id, reason: 'scope-revoked' })
          }
        }
      }
      queue.unshift(request)
    } else if (
      request.operation === 'verify' &&
      active?.operation === 'reconcile' &&
      request.allScopeAdmitted === active.allScopeAdmitted
    ) {
      preempted = true
      engine.interrupt()
      queue.unshift(request)
    } else {
      queue.push(request)
    }
    void drain()
  })
}
