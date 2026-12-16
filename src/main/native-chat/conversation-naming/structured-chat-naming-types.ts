import type { AgentSessionRecord } from '../../../shared/agent-session/lifecycle/agent-session-record'
import type {
  ManualConversationNameFailureReason,
  ManualConversationNameRoute,
  ManualConversationNameSkipReason
} from '../../../shared/agent-session/conversation-naming/manual-conversation-name-outcome'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import type { AgentSessionRecordStore } from '../../runtime/agent-session/records/agent-session-record-store'
import type { AgentGenerationFailureOutput } from '../../text-generation/failures/agent-failure-output'
import type { StructuredAgentSessionLogger } from '../agent-session-wire/host/structured-agent-session-logger'
import type { StructuredChatNamingInput } from '../../../shared/native-chat/transcript/structured-chat-naming-eligibility'
import type { StructuredAgentSessionStatusObserverOptions } from '../agent-session-wire/observations/structured-agent-session-status-observation'
import type { ManualConversationNameOutcomeStore } from './structured-chat-manual-naming-diagnostics'

export type StructuredChatNamingObservation = StructuredAgentSessionStatusObserverOptions & {
  acceptedSendKey?: string
  acceptedSendChanged?: boolean
}

export type StructuredChatNameGenerationObserver = {
  onRoute?: (route: ManualConversationNameRoute) => void
  onSkip?: (reason: ManualConversationNameSkipReason) => void
  onFailureReason?: (reason: ManualConversationNameFailureReason) => void
}

/** null means unavailable/canceled: no failure to display or retry. */
export type StructuredChatNameGeneration =
  | { name: string }
  | { error: string; errorCode?: string; failureOutput?: AgentGenerationFailureOutput }
  | null

export type StructuredChatNamingDeps = {
  getStore: () => Pick<
    AgentSessionRecordStore,
    'getRecord' | 'compareAndSetConversationName' | 'setUserConversationName'
  > | null
  getSettings: () => Pick<
    GlobalSettings,
    'nativeChatAutoName' | 'sourceControlAi' | 'antigravityChatNaming'
  >
  readFirstPrompt: (
    sessionId: string,
    hostStartedAt: number
  ) => Promise<StructuredChatNamingInput | string>
  automaticSessionOwner?: (sessionId: string) => object | undefined
  /** The current context's first prompt, for a name the user asked for again. */
  readJournalFirstPrompt: (sessionId: string) => Promise<string>
  now?: () => number
  workerTaskTitle: (record: AgentSessionRecord) => { title: string } | null
  isWorkerChat?: (record: AgentSessionRecord) => boolean
  isBotHomeChat?: (record: AgentSessionRecord) => boolean
  generate: (
    record: AgentSessionRecord,
    firstPrompt: string,
    shouldExecute?: () => boolean,
    observe?: StructuredChatNameGenerationObserver
  ) => Promise<StructuredChatNameGeneration>
  onNamed: (workspaceId: string, sessionId: string) => void
  logger: StructuredAgentSessionLogger
  manualOutcomes?: ManualConversationNameOutcomeStore
  wait?: (ms: number) => Promise<void>
}
