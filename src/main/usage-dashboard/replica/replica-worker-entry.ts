import type { MessagePort } from 'node:worker_threads'
import { ZodError } from 'zod'
import {
  usageDashboardClearReplicaCacheSchema,
  usageDashboardEvictReplicaHostSchema,
  usageDashboardReadReplicasSchema,
  usageDashboardReplicaAdmissionSchema,
  usageDashboardWriteReplicaSchema
} from '../../../shared/usage-dashboard/replica-protocol'
import { replicaErrorReason } from './replica-db'
import { ReplicaStore } from './replica-store'
import type {
  ReplicaCommand,
  ReplicaMessage,
  ReplicaRequest,
  ReplicaValue
} from './replica-worker-protocol'

function run(store: ReplicaStore, command: ReplicaCommand): ReplicaValue {
  switch (command.operation) {
    case 'readReplicas':
      return store.readReplicas(usageDashboardReadReplicasSchema.parse(command.request).binding)
    case 'writeReplica': {
      const { binding, replica } = usageDashboardWriteReplicaSchema.parse(command.request)
      return store.writeReplica(binding, replica)
    }
    case 'evictHost':
      return store.evictHost(usageDashboardEvictReplicaHostSchema.parse(command.request))
    case 'clearAll':
      return store.clearAll(usageDashboardClearReplicaCacheSchema.parse(command.request).profileId)
    case 'setAllScopeAdmitted': {
      const { binding, admitted } = usageDashboardReplicaAdmissionSchema.parse(command.request)
      store.setAllScopeAdmitted(binding, admitted)
      return null
    }
    case 'shutdown':
      store.close()
      return null
  }
}

export function startDashboardReplicaWorker(
  port: MessagePort,
  baseDir: string,
  budgetBytes?: number
): void {
  const send = (message: ReplicaMessage) => port.postMessage(message)
  let store: ReplicaStore
  try {
    store = ReplicaStore.open(baseDir, budgetBytes)
    send({ type: 'ready' })
  } catch (error) {
    send({ type: 'unavailable', reason: replicaErrorReason(error) })
    port.close()
    return
  }
  port.on('message', (command: ReplicaRequest) => {
    try {
      send({ type: 'result', id: command.id, result: { ok: true, value: run(store, command) } })
    } catch (error) {
      send({
        type: 'result',
        id: command.id,
        result: {
          ok: false,
          reason: error instanceof ZodError ? 'invalid-request' : replicaErrorReason(error)
        }
      })
    } finally {
      if (command.operation === 'shutdown') {
        port.close()
      }
    }
  })
}
