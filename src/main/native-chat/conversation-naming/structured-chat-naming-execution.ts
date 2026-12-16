// Runs one prepared naming request (automatic or explicit manual) with serialized CAS and outcome accounting.

import type { AgentSessionRecord } from '../../../shared/agent-session/lifecycle/agent-session-record'
import type {
  ManualConversationNameFailureReason,
  ManualConversationNameReason,
  ManualConversationNameSkipReason
} from '../../../shared/agent-session/conversation-naming/manual-conversation-name-outcome'
import {
  getKeyedSerializedQueueTail,
  runKeyedSerializedOperation
} from '../../../shared/concurrency/keyed-serialized-operations'
import { keepsAutomaticGeneration } from './structured-chat-automatic-generation'
import {
  sanitizeManualNamingFailure,
  type ManualNamingTracker
} from './structured-chat-manual-naming-diagnostics'
import {
  generateStructuredChatName,
  namingContextId as contextId,
  type createStructuredChatNamingPolicy
} from './structured-chat-naming-policy'
import { recordStructuredChatNamingStage } from './structured-chat-naming-telemetry'
import type {
  StructuredChatNameGenerationObserver,
  StructuredChatNamingDeps
} from './structured-chat-naming-types'
import type { NamingRequest, NamingRunFailure } from './structured-chat-naming-work'

type NamingStore = NonNullable<ReturnType<StructuredChatNamingDeps['getStore']>>

export type StructuredChatNamingExecutionContext = {
  deps: StructuredChatNamingDeps
  policy: ReturnType<typeof createStructuredChatNamingPolicy>
  writes: Map<string, Promise<void>>
  wait: (ms: number) => Promise<void>
  applicable: (request: NamingRequest) => boolean
  protectedChat: (record: AgentSessionRecord) => boolean
  fail: (record: AgentSessionRecord, failure: NamingRunFailure, manual?: boolean) => void
  forget: (sessionId: string) => void
  refresh: (workspaceId: string, sessionId: string, manual?: boolean) => void
  warn: (sessionId: string, error: unknown) => void
  warnManual: (sessionId: string, reason?: ManualConversationNameReason) => void
}

function manualSkipReasonForIneligible(input: {
  record: AgentSessionRecord
  latest: AgentSessionRecord | null | undefined
  current: boolean
  protectedChat: (record: AgentSessionRecord) => boolean
  fallback?: ManualConversationNameSkipReason
}): ManualConversationNameSkipReason {
  if (!input.current) {
    return 'stale-or-cancelled'
  }
  if (!input.latest) {
    return 'not-current'
  }
  if (input.protectedChat(input.latest)) {
    return 'protected'
  }
  if (
    input.latest.conversationName !== input.record.conversationName ||
    contextId(input.latest) !== contextId(input.record)
  ) {
    return 'not-current'
  }
  return input.fallback ?? 'not-current'
}

function manualFailureReasonOf(
  observed: ManualConversationNameFailureReason | undefined,
  errorCode: string | undefined
): ManualConversationNameFailureReason {
  if (observed) {
    return observed
  }
  if (errorCode === 'timedOut') {
    return 'timeout'
  }
  return errorCode === 'noName' ? 'empty-or-sanitized' : 'generation-error'
}

function createManualGenerationObserver(manual: ManualNamingTracker | undefined): {
  observe: StructuredChatNameGenerationObserver | undefined
  skipReason: () => ManualConversationNameSkipReason | undefined
  failureReason: () => ManualConversationNameFailureReason | undefined
} {
  if (!manual) {
    return {
      observe: undefined,
      skipReason: () => undefined,
      failureReason: () => undefined
    }
  }
  let skip: ManualConversationNameSkipReason | undefined
  let failure: ManualConversationNameFailureReason | undefined
  return {
    observe: {
      onRoute: (route) => {
        manual.setRoute(route)
        manual.logStarted()
      },
      onSkip: (reason) => {
        skip = reason
      },
      onFailureReason: (reason) => {
        failure = reason
      }
    },
    skipReason: () => skip,
    failureReason: () => failure
  }
}

export function settleManualRequestSkipped(
  ctx: Pick<StructuredChatNamingExecutionContext, 'deps' | 'protectedChat'>,
  manual: ManualNamingTracker | undefined,
  record: AgentSessionRecord,
  isCurrent: boolean,
  observed?: ManualConversationNameSkipReason,
  fallback?: ManualConversationNameSkipReason
): void {
  manual?.settle(
    'skipped',
    observed ??
      manualSkipReasonForIneligible({
        record,
        latest: ctx.deps.getStore()?.getRecord(record.sessionId),
        current: isCurrent,
        protectedChat: ctx.protectedChat,
        fallback
      })
  )
}

export async function commitStructuredChatName(
  ctx: Pick<StructuredChatNamingExecutionContext, 'forget' | 'refresh'>,
  store: NamingStore,
  record: AgentSessionRecord,
  name: string,
  manual?: ManualNamingTracker
): Promise<AgentSessionRecord | null> {
  const named = await store.compareAndSetConversationName(
    record.sessionId,
    name,
    record.conversationName ?? null,
    contextId(record)
  )
  if (named) {
    ctx.forget(record.sessionId)
    if (manual) {
      const sameTitle = (record.conversationName ?? null) === (named.conversationName ?? null)
      manual.settle(sameTitle ? 'unchanged' : 'updated', sameTitle ? 'same-title' : undefined, {
        publish: false
      })
    }
    ctx.refresh(named.location.workspaceId, named.sessionId, Boolean(manual))
  }
  return named
}

export async function executeStructuredChatNamingRequest(
  ctx: StructuredChatNamingExecutionContext,
  request: NamingRequest,
  firstPrompt: string,
  current: () => boolean
): Promise<void> {
  const { record, attempt, seed, manual } = request
  const routeSettings = () => JSON.stringify(ctx.deps.getSettings().sourceControlAi)
  const startRoute = attempt ? routeSettings() : undefined
  let routeChanged = false
  const stillCurrent = () =>
    !routeChanged &&
    current() &&
    ctx.applicable(request) &&
    (attempt
      ? !!seed && keepsAutomaticGeneration(ctx.deps.getSettings(), record)
      : !ctx.protectedChat(record))
  const genObserver = createManualGenerationObserver(manual)
  let failedRun = false
  const failRun: typeof ctx.fail = (failedRecord, failureResult) => {
    failedRun = true
    if (manual) {
      const reason = manualFailureReasonOf(genObserver.failureReason(), failureResult.errorCode)
      manual.settle('failed', reason, { publish: false })
      ctx.fail(failedRecord, sanitizeManualNamingFailure(failureResult, reason), true)
      return
    }
    ctx.fail(failedRecord, failureResult)
  }
  try {
    const afterWrites = () => getKeyedSerializedQueueTail(ctx.writes, record.sessionId)
    await afterWrites()
    const name = await generateStructuredChatName(record, firstPrompt, !!attempt, stillCurrent, {
      generate: ctx.deps.generate,
      fail: failRun,
      warn: manual ? (id) => ctx.warnManual(id, 'generation-error') : ctx.warn,
      observe: genObserver.observe,
      wait: async (delay) => {
        await ctx.wait(delay)
        await afterWrites()
        routeChanged = startRoute !== routeSettings()
      }
    })
    if (name) {
      const named = await runKeyedSerializedOperation(ctx.writes, record.sessionId, async () => {
        const store = ctx.deps.getStore()
        return store && stillCurrent()
          ? commitStructuredChatName(ctx, store, record, name, manual)
          : null
      })
      recordStructuredChatNamingStage(record.provider, named ? 'casApplied' : 'casSuperseded')
      if (!named && manual) {
        const latest = ctx.deps.getStore()?.getRecord(record.sessionId)
        manual.settle(
          'skipped',
          latest && ctx.protectedChat(latest)
            ? 'protected'
            : !current()
              ? 'stale-or-cancelled'
              : 'cas-superseded'
        )
      }
    } else if (!failedRun) {
      settleManualRequestSkipped(
        ctx,
        manual,
        record,
        current(),
        genObserver.skipReason(),
        'route-unavailable'
      )
    }
  } finally {
    if (manual && !manual.settled) {
      manual.settle('failed', 'generation-error')
    }
    if (attempt) {
      ctx.policy.finish(attempt)
    }
  }
}
