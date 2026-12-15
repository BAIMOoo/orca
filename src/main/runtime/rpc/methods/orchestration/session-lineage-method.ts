import {
  SESSION_LINEAGE_RPC_METHOD,
  type SessionLineageResult
} from '../../../../../shared/chat-margins'
import { SessionLineageParamsSchema } from '../../../../../shared/chat-margins/session-lineage-params'
import { conversationRecordReader } from '../../../orchestration/addressing/session-lineage/structured-session-lineage'
import { readSessionLineage } from '../../../../chat-margins/session-lineage-tree'
import { defineOrchestrationMethod } from './access/orchestration-method-access'

export const SESSION_LINEAGE_METHOD = defineOrchestrationMethod({
  name: SESSION_LINEAGE_RPC_METHOD,
  access: { kind: 'localOnly', targets: { sessionId: 'session' } },
  permission: 'workspace',
  share: 'not-shared',
  params: SessionLineageParamsSchema,
  handler: async (input, { runtime }): Promise<SessionLineageResult> => {
    const records = await runtime
      .openAgentSessionRecordStore()
      .then(conversationRecordReader)
      .catch(() => null)
    const result = readSessionLineage(input, runtime.getExistingOrchestrationDb(), records)
    const items = new Map<string, Promise<{ number: number; title: string } | null>>()
    await Promise.all(
      result.nodes.map(async (node) => {
        if (node.kind !== 'item' || !node.botItemId) {
          return
        }
        const id = node.botItemId
        let pending = items.get(id)
        if (!pending) {
          pending = runtime.botItems
            .existingStore(false)
            .then((store) => {
              if (!store) {
                return null
              }
              return /^\d+$/.test(id) ? store.byNumber(Number(id)) : store.get(id)
            })
            .catch(() => null)
          items.set(id, pending)
        }
        const item = await pending
        if (item) {
          node.label = `#${item.number} ${item.title}`
        }
      })
    )
    return result
  }
})
