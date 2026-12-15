import { normalizeAgentSessionConversationName } from '../../../shared/agent-session/conversation-naming/agent-session-conversation-name'
import type { StructuredChatNamingDeps } from './structured-chat-naming-types'
import { recordStructuredChatNamingStage } from './structured-chat-naming-telemetry'

export function createStructuredChatProviderNamer(
  deps: Pick<
    StructuredChatNamingDeps,
    'getStore' | 'getSettings' | 'workerTaskTitle' | 'isWorkerChat' | 'isBotHomeChat'
  >,
  forget: (sessionId: string) => void,
  refresh: (workspaceId: string, sessionId: string) => void
): (sessionId: string, name: string) => Promise<boolean> {
  return async (sessionId, name) => {
    const normalized = normalizeAgentSessionConversationName(name)
    const store = deps.getStore()
    const record = store?.getRecord(sessionId)
    if (
      !store ||
      !record ||
      normalized === null ||
      deps.getSettings().nativeChatAutoName === false ||
      record.conversationNameSource === 'user' ||
      deps.isBotHomeChat?.(record) === true ||
      deps.isWorkerChat?.(record) === true ||
      (!record.providerContextBoundary && deps.workerTaskTitle(record))
    ) {
      recordStructuredChatNamingStage(record?.provider, 'providerIgnored')
      return false
    }
    const named = await store.compareAndSetConversationName(
      record.sessionId,
      normalized,
      undefined,
      record.providerContextBoundary?.operationId ?? null
    )
    recordStructuredChatNamingStage(record.provider, named ? 'providerAdopted' : 'providerIgnored')
    if (named) {
      forget(record.sessionId)
      refresh(named.location.workspaceId, named.sessionId)
    }
    return named !== null
  }
}
