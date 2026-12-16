// Bounded in-memory outcomes and sanitized diagnostic logging for explicit manual regenerateName.

import {
  isSafeManualConversationNameReason,
  type ManualConversationNameFailureReason,
  type ManualConversationNameOutcome,
  type ManualConversationNameOutcomeKind,
  type ManualConversationNameReason,
  type ManualConversationNameRoute,
  type ManualConversationNameStage
} from '../../../shared/agent-session/conversation-naming/manual-conversation-name-outcome'
import {
  CHAT_NAMING_FAILURE_COPY,
  chatNamingFailure,
  type ChatNamingFailureCode
} from '../../../shared/text-generation/chat-naming-failure-copy'
import type { StructuredAgentSessionLogger } from '../agent-session-wire/host/structured-agent-session-logger'

const MAX_STORED_MANUAL_OUTCOMES = 256
export const MANUAL_CONVERSATION_NAME_LOG_SCOPE = 'conversation-name-manual'
export const MANUAL_CONVERSATION_NAME_LOG_EVENT = 'manual-conversation-name'

// These save every CLI run, so a naming run would sit in the user's own history.
const HISTORY_KEEPING_CHAT_AGENTS = new Set([
  'copilot',
  'kimi',
  'cursor',
  'hermes',
  'kiro',
  'goose',
  'aug',
  'kilo',
  'mimo-code',
  'gemini',
  'droid',
  'qwen-code',
  'cline',
  'devin',
  'codebuddy',
  'dsh',
  'qoder-cn'
])

export const isHistoryKeepingChatAgent = (provider: string): boolean =>
  HISTORY_KEEPING_CHAT_AGENTS.has(provider)

export type ManualConversationNameOutcomeStore = {
  record: (
    sessionId: string,
    input: {
      kind: ManualConversationNameOutcomeKind
      reason?: ManualConversationNameReason
      at: number
    }
  ) => ManualConversationNameOutcome
  get: (sessionId: string) => ManualConversationNameOutcome | undefined
  list: () => ReadonlyMap<string, ManualConversationNameOutcome>
  delete: (sessionId: string) => void
  clear: () => void
}

export function createManualConversationNameOutcomeStore(): ManualConversationNameOutcomeStore {
  const outcomes = new Map<string, ManualConversationNameOutcome>()
  let nextSeq = 0
  return {
    record(sessionId, input) {
      nextSeq += 1
      const safeReason =
        input.reason !== undefined && isSafeManualConversationNameReason(input.reason)
          ? input.reason
          : undefined
      const outcome: ManualConversationNameOutcome = {
        seq: nextSeq,
        kind: input.kind,
        ...(safeReason !== undefined ? { reason: safeReason } : {}),
        at: input.at
      }
      outcomes.delete(sessionId)
      outcomes.set(sessionId, outcome)
      for (const oldest of outcomes.keys()) {
        if (outcomes.size <= MAX_STORED_MANUAL_OUTCOMES) {
          break
        }
        outcomes.delete(oldest)
      }
      return outcome
    },
    get: (sessionId) => outcomes.get(sessionId),
    list: () => outcomes,
    delete: (sessionId) => {
      outcomes.delete(sessionId)
    },
    clear: () => {
      outcomes.clear()
      nextSeq = 0
    }
  }
}

export const defaultManualConversationNameOutcomes = createManualConversationNameOutcomeStore()

export const readManualConversationNameOutcome = (
  sessionId: string
): ManualConversationNameOutcome | undefined => defaultManualConversationNameOutcomes.get(sessionId)

export const listManualConversationNameOutcomes = (): ReadonlyMap<
  string,
  ManualConversationNameOutcome
> => defaultManualConversationNameOutcomes.list()

export const forgetManualConversationNameOutcome = (sessionId: string): void => {
  defaultManualConversationNameOutcomes.delete(sessionId)
}

export const resetManualConversationNameOutcomesForTests = (): void => {
  defaultManualConversationNameOutcomes.clear()
}

export type ManualConversationNameDiagnosticEntry = {
  sessionId: string
  route: ManualConversationNameRoute
  stage: ManualConversationNameStage
  outcome?: ManualConversationNameOutcomeKind
  reason?: ManualConversationNameReason
}

/** Emits only fixed safe enum fields + opaque sessionId; never prompts, titles, paths, or auth. */
export function logManualConversationNameDiagnostic(
  logger: StructuredAgentSessionLogger,
  entry: ManualConversationNameDiagnosticEntry
): void {
  const safeReason =
    entry.reason !== undefined && isSafeManualConversationNameReason(entry.reason)
      ? entry.reason
      : undefined
  logger.info?.(MANUAL_CONVERSATION_NAME_LOG_EVENT, {
    scope: MANUAL_CONVERSATION_NAME_LOG_SCOPE,
    event: MANUAL_CONVERSATION_NAME_LOG_EVENT,
    sessionId: entry.sessionId,
    route: entry.route,
    stage: entry.stage,
    ...(entry.outcome !== undefined ? { outcome: entry.outcome } : {}),
    ...(safeReason !== undefined ? { reason: safeReason } : {})
  })
}

export function logManualRegenerateRejected(
  logger: StructuredAgentSessionLogger,
  sessionId: string,
  reason: ManualConversationNameReason
): void {
  logManualConversationNameDiagnostic(logger, {
    sessionId,
    route: 'none',
    stage: 'completed',
    outcome: 'skipped',
    reason
  })
}

export type ManualNamingTracker = {
  setRoute: (route: ManualConversationNameRoute) => void
  logStarted: () => void
  settle: (
    kind: ManualConversationNameOutcomeKind,
    reason?: ManualConversationNameReason,
    options?: { publish?: boolean }
  ) => ManualConversationNameOutcome | null
  readonly settled: boolean
}

export function createManualNamingTracker(input: {
  sessionId: string
  workspaceId: string
  outcomes: ManualConversationNameOutcomeStore
  now: () => number
  logger: StructuredAgentSessionLogger
  publish: (workspaceId: string, sessionId: string) => void
}): ManualNamingTracker {
  let route: ManualConversationNameRoute = 'none'
  let settled = false
  let started = false
  logManualConversationNameDiagnostic(input.logger, {
    sessionId: input.sessionId,
    route,
    stage: 'accepted'
  })
  return {
    get settled() {
      return settled
    },
    setRoute(nextRoute) {
      route = nextRoute
    },
    logStarted() {
      if (started || settled) {
        return
      }
      started = true
      logManualConversationNameDiagnostic(input.logger, {
        sessionId: input.sessionId,
        route,
        stage: 'started'
      })
    },
    settle(kind, reason, options) {
      if (settled) {
        return null
      }
      settled = true
      const outcome = input.outcomes.record(input.sessionId, {
        kind,
        ...(reason !== undefined ? { reason } : {}),
        at: input.now()
      })
      logManualConversationNameDiagnostic(input.logger, {
        sessionId: input.sessionId,
        route,
        stage: 'completed',
        outcome: outcome.kind,
        ...(outcome.reason !== undefined ? { reason: outcome.reason } : {})
      })
      if (options?.publish !== false) {
        input.publish(input.workspaceId, input.sessionId)
      }
      return outcome
    }
  }
}

/** Replaces raw provider/CLI failure details with trusted fixed copy and drops raw output on manual runs. */
export function sanitizeManualNamingFailure(
  failure: { error: string; errorCode?: string },
  reason: ManualConversationNameFailureReason
): { error: string; errorCode?: string } {
  if (failure.errorCode && Object.hasOwn(CHAT_NAMING_FAILURE_COPY, failure.errorCode)) {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: guarded by own-property check against CHAT_NAMING_FAILURE_COPY.
    return chatNamingFailure(failure.errorCode as ChatNamingFailureCode)
  }
  if (reason === 'timeout' || failure.errorCode === 'timedOut') {
    return { error: 'Generation timed out', errorCode: 'timedOut' }
  }
  if (reason === 'empty-or-sanitized') {
    return chatNamingFailure('noName')
  }
  return chatNamingFailure('agentNotRun')
}
