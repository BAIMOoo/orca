import type { AgentSessionRecord } from '../../../shared/agent-session/lifecycle/agent-session-record'
import type { StructuredChatNamingInput } from '../../../shared/native-chat/transcript/structured-chat-naming-eligibility'
import { hasStructuredChatPromptText } from '../../../shared/agent-session/requests/structured-agent-session-first-prompt'
import { clampConversationNameFirstPrompt } from '../../../shared/source-control/ai/generation/conversation-name-generation'
import { chatNamingFailure } from '../../../shared/text-generation/chat-naming-failure-copy'
import type {
  StructuredChatNameGenerationObserver,
  StructuredChatNamingDeps
} from './structured-chat-naming-types'
import type { NamingRunFailure } from './structured-chat-naming-work'
import { recordStructuredChatNamingStage } from './structured-chat-naming-telemetry'

const ASSOCIATION_DELAY_MS = 100
const GENERATION_RETRY_DELAYS_MS = [2000, 4000]

export const namingContextId = (record: AgentSessionRecord) =>
  record.providerContextBoundary?.operationId ?? null

export type AutomaticNamingAttempt = {
  sessionId: string
  contextId: string | null
  owner?: WeakRef<object>
  signal: string
  checkedAssociation: boolean
  finished: boolean
  inputKey?: string
}

export type NamingSeed = {
  attempt: AutomaticNamingAttempt
  inputKey: string
  name: string
}

export function createStructuredChatNamingPolicy() {
  const attempts = new Map<string, AutomaticNamingAttempt>()
  const finish = (attempt: AutomaticNamingAttempt) => {
    attempt.finished = true
    delete attempt.inputKey
  }
  return {
    observe(record: AgentSessionRecord, signal: string, owner: object | undefined) {
      const { sessionId } = record
      const contextId = namingContextId(record)
      const previous = attempts.get(sessionId)
      if (previous && previous.contextId === contextId) {
        if (previous.owner?.deref() !== owner) {
          finish(previous)
        }
        if (previous.finished || previous.inputKey !== undefined || previous.signal === signal) {
          return null
        }
        previous.signal = signal
        return previous
      }
      const attempt: AutomaticNamingAttempt = {
        sessionId,
        contextId,
        owner: owner && new WeakRef(owner),
        signal,
        checkedAssociation: false,
        finished: false
      }
      attempts.set(sessionId, attempt)
      return attempt
    },
    finish,
    stop(sessionId: string) {
      const attempt = attempts.get(sessionId)
      if (attempt) {
        finish(attempt)
      }
    },
    async read(
      attempt: AutomaticNamingAttempt,
      read: () => Promise<StructuredChatNamingInput | string>,
      current: () => boolean,
      wait: (ms: number) => Promise<void>
    ) {
      let input = await read()
      if (
        typeof input !== 'string' &&
        input.kind === 'unready' &&
        !attempt.checkedAssociation &&
        current()
      ) {
        attempt.checkedAssociation = true
        await wait(ASSOCIATION_DELAY_MS)
        if (!current()) {
          return null
        }
        input = await read()
      }
      if (!current()) {
        return null
      }
      if (typeof input !== 'string' && input.kind === 'ineligible') {
        finish(attempt)
        return null
      }
      if (typeof input !== 'string' && input.kind !== 'prompt') {
        return null
      }
      const prompt = clampConversationNameFirstPrompt(
        typeof input === 'string' ? input : input.prompt
      )
      if (!hasStructuredChatPromptText(prompt)) {
        return null
      }
      attempt.inputKey = typeof input === 'string' ? attempt.signal : input.inputKey
      return prompt
    },
    seed(attempt: AutomaticNamingAttempt, seeded: AgentSessionRecord): NamingSeed | undefined {
      if (
        !attempt.finished &&
        attempt.inputKey !== undefined &&
        seeded.conversationName &&
        attempts.get(seeded.sessionId) === attempt &&
        namingContextId(seeded) === attempt.contextId
      ) {
        return { attempt, inputKey: attempt.inputKey, name: seeded.conversationName }
      }
      return undefined
    },
    holds(seed: NamingSeed, record: AgentSessionRecord) {
      return (
        attempts.get(record.sessionId) === seed.attempt &&
        !seed.attempt.finished &&
        seed.inputKey === seed.attempt.inputKey &&
        namingContextId(record) === seed.attempt.contextId &&
        record.conversationName === seed.name &&
        record.conversationNameSource !== 'user'
      )
    }
  }
}

function namingRetryDelay(automatic: boolean, attempt: number, errorCode?: string) {
  return automatic && errorCode === 'timedOut' ? GENERATION_RETRY_DELAYS_MS[attempt] : undefined
}

export async function generateStructuredChatName(
  record: AgentSessionRecord,
  firstPrompt: string,
  automatic: boolean,
  current: () => boolean,
  deps: Pick<StructuredChatNamingDeps, 'generate'> & {
    wait: (ms: number) => Promise<void>
    warn: (sessionId: string, error: unknown) => void
    fail: (record: AgentSessionRecord, failure: NamingRunFailure) => void
    observe?: StructuredChatNameGenerationObserver
  }
): Promise<string | null> {
  for (let round = 0; ; round += 1) {
    if (!current()) {
      recordStructuredChatNamingStage(record.provider, 'cancelled')
      return null
    }
    let failure: NamingRunFailure
    try {
      const result = await deps.generate(record, firstPrompt, current, deps.observe)
      if (!result) {
        return null
      }
      if ('name' in result && result.name) {
        return result.name
      }
      failure = 'error' in result ? result : chatNamingFailure('noName')
    } catch (error) {
      recordStructuredChatNamingStage(record.provider, 'failed')
      deps.warn(record.sessionId, error)
      failure = chatNamingFailure('agentNotRun')
    }
    if (!current()) {
      return null
    }
    const delay = namingRetryDelay(automatic, round, failure.errorCode)
    if (delay === undefined) {
      deps.fail(record, failure)
      return null
    }
    await deps.wait(delay)
  }
}
