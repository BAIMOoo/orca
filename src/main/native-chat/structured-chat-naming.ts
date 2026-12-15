import type {
  StructuredChatNamingDeps,
  StructuredChatNamingObservation
} from './conversation-naming/structured-chat-naming-types'
import {
  createStructuredChatNamingFailures,
  createStructuredChatNamingWork,
  type NamingRequest
} from './conversation-naming/structured-chat-naming-work'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionStatusSummary } from '../../shared/agent-session/agent-session-wire'
import {
  clampConversationNameFirstPrompt,
  conversationNameSeed
} from '../../shared/source-control/ai/generation/conversation-name-generation'
import { hasStructuredChatPromptText } from '../../shared/agent-session/requests/structured-agent-session-first-prompt'
import { readAgentSessionContinuationSourceTitle } from '../../shared/agent-session/conversation-context/agent-session-continuation'
import type { StructuredAgentSessionConversationNaming } from './agent-session-wire/host/structured-agent-session-host-types'
import { neverThrowingStructuredAgentSessionLogger } from './agent-session-wire/host/structured-agent-session-logger'
import { keepsAutomaticGeneration } from './conversation-naming/structured-chat-automatic-generation'
import { createStructuredChatProviderNamer } from './conversation-naming/structured-chat-provider-name'
import { recordStructuredChatNamingStage } from './conversation-naming/structured-chat-naming-telemetry'
import {
  createStructuredChatNamingPolicy,
  generateStructuredChatName,
  namingContextId as contextId
} from './conversation-naming/structured-chat-naming-policy'
import {
  getKeyedSerializedQueueTail,
  runKeyedSerializedOperation
} from '../../shared/concurrency/keyed-serialized-operations'

const waitFor = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
type NamingStore = NonNullable<ReturnType<StructuredChatNamingDeps['getStore']>>
export function createStructuredChatNamingHandler(deps: StructuredChatNamingDeps) {
  const policy = createStructuredChatNamingPolicy()
  const writes = new Map<string, Promise<void>>()
  const wait = deps.wait ?? waitFor
  const now = deps.now ?? Date.now
  const hostStartedAt = now()
  const logger = neverThrowingStructuredAgentSessionLogger(deps.logger)
  const warn = (sessionId: string, error: unknown) =>
    logger.warn('Chat name generation failed', { scope: 'conversation-name', sessionId, error })
  const refresh = (workspaceId: string, sessionId: string) => {
    try {
      deps.onNamed(workspaceId, sessionId)
    } catch (error) {
      warn(sessionId, error)
    }
  }
  const { failure, failureOutput, fail, forget } = createStructuredChatNamingFailures(
    deps.getStore,
    now,
    refresh
  )
  const protectedChat = (record: AgentSessionRecord) =>
    record.conversationNameSource === 'user' ||
    !!deps.isBotHomeChat?.(record) ||
    !!deps.isWorkerChat?.(record) ||
    (!record.providerContextBoundary && !!deps.workerTaskTitle(record))
  const applicable = (request: NamingRequest) => {
    const { record, attempt, seed } = request
    const current = deps.getStore()?.getRecord(record.sessionId)
    const owner = attempt?.owner?.deref()
    return (
      !!current &&
      current.conversationNameSource !== 'user' &&
      current.conversationName === record.conversationName &&
      contextId(current) === contextId(record) &&
      (!attempt ||
        (!attempt.finished &&
          (!deps.automaticSessionOwner ||
            (!!owner && deps.automaticSessionOwner(record.sessionId) === owner)) &&
          deps.getSettings().nativeChatAutoName !== false)) &&
      (!seed || policy.holds(seed, current))
    )
  }
  const work = createStructuredChatNamingWork({
    applicable,
    prepare,
    execute,
    changed: (record) => refresh(record.location.workspaceId, record.sessionId),
    warn
  })
  const supersede = (sessionId: string) => {
    policy.stop(sessionId)
    forget(sessionId)
  }
  async function execute(request: NamingRequest, firstPrompt: string, current: () => boolean) {
    const { record, attempt, seed } = request
    const routeSettings = () => JSON.stringify(deps.getSettings().sourceControlAi)
    const startRoute = attempt ? routeSettings() : undefined
    let routeChanged = false
    const stillCurrent = () =>
      !routeChanged &&
      current() &&
      applicable(request) &&
      (attempt
        ? !!seed && keepsAutomaticGeneration(deps.getSettings(), record)
        : !protectedChat(record))
    try {
      const afterWrites = () => getKeyedSerializedQueueTail(writes, record.sessionId)
      await afterWrites()
      const name = await generateStructuredChatName(record, firstPrompt, !!attempt, stillCurrent, {
        generate: deps.generate,
        fail,
        warn,
        wait: async (delay) => {
          await wait(delay)
          await afterWrites()
          routeChanged = startRoute !== routeSettings()
        }
      })
      if (name) {
        const named = await runKeyedSerializedOperation(writes, record.sessionId, async () => {
          const store = deps.getStore()
          return store && stillCurrent() ? setName(store, record, name) : null
        })
        recordStructuredChatNamingStage(record.provider, named ? 'casApplied' : 'casSuperseded')
      }
    } finally {
      if (attempt) {
        policy.finish(attempt)
      }
    }
  }
  async function setName(store: NamingStore, record: AgentSessionRecord, name: string) {
    const named = await store.compareAndSetConversationName(
      record.sessionId,
      name,
      record.conversationName ?? null,
      contextId(record)
    )
    if (named) {
      forget(record.sessionId)
      refresh(named.location.workspaceId, named.sessionId)
    }
    return named
  }
  async function prepare(
    request: NamingRequest,
    desiredRequest: () => NamingRequest | undefined
  ): Promise<NamingRequest | null> {
    const store = deps.getStore()
    const { record, attempt } = request
    if (attempt && record.conversationName !== undefined) {
      policy.finish(attempt)
      return null
    }
    const current = () => desiredRequest() === request && applicable(request)
    if (!store || !current()) {
      if (attempt && !attempt.finished && deps.getSettings().nativeChatAutoName === false) {
        recordStructuredChatNamingStage(record.provider, 'gateBlocked')
        policy.finish(attempt)
      }
      return null
    }
    if (!attempt) {
      const firstPrompt = clampConversationNameFirstPrompt(
        await deps.readJournalFirstPrompt(record.sessionId)
      )
      return hasStructuredChatPromptText(firstPrompt) && current()
        ? { ...request, firstPrompt }
        : null
    }
    const workerTask = !record.providerContextBoundary ? deps.workerTaskTitle(record) : null
    if (workerTask || protectedChat(record)) {
      policy.finish(attempt)
      if (workerTask?.title && !deps.isBotHomeChat?.(record)) {
        await setName(store, record, workerTask.title)
      }
      return null
    }
    const firstPrompt = await policy.read(
      attempt,
      () => deps.readFirstPrompt(record.sessionId, hostStartedAt),
      current,
      wait
    )
    if (!firstPrompt || !current()) {
      return null
    }
    recordStructuredChatNamingStage(record.provider, 'freshEligible')
    const seeded = await runKeyedSerializedOperation(writes, record.sessionId, async () =>
      current()
        ? store.compareAndSetConversationName(
            record.sessionId,
            readAgentSessionContinuationSourceTitle(firstPrompt) ??
              conversationNameSeed(firstPrompt),
            null,
            contextId(record)
          )
        : null
    )
    if (!seeded?.conversationName) {
      policy.finish(attempt)
      recordStructuredChatNamingStage(record.provider, 'casSuperseded')
      return null
    }
    recordStructuredChatNamingStage(record.provider, 'seedWritten')
    const nextRequest = desiredRequest()
    if (
      nextRequest &&
      nextRequest !== request &&
      !nextRequest.attempt &&
      contextId(nextRequest.record) === contextId(seeded) &&
      nextRequest.record.conversationName === undefined
    ) {
      nextRequest.record = seeded
    }
    const seed = policy.seed(attempt, seeded)
    request.record = seeded
    request.seed = seed
    refresh(seeded.location.workspaceId, seeded.sessionId)
    if (nextRequest !== request || !seed) {
      return null
    }
    const allowed = keepsAutomaticGeneration(deps.getSettings(), seeded)
    recordStructuredChatNamingStage(record.provider, allowed ? 'gateAllowed' : 'gateBlocked')
    if (!allowed) {
      policy.finish(attempt)
    }
    return allowed ? { ...request, firstPrompt } : null
  }
  const observe = (
    summary: AgentSessionStatusSummary,
    options: StructuredChatNamingObservation
  ): void => {
    if (
      options.replay ||
      !options.firstInputSubmissionKey ||
      (summary.status !== 'working' && !options.acceptedSendChanged)
    ) {
      return
    }
    try {
      const record = deps.getStore()?.getRecord(summary.sessionId)
      if (!record) {
        return
      }
      const signal = JSON.stringify([options.firstInputSubmissionKey, options.acceptedSendKey])
      const attempt = policy.observe(record, signal, deps.automaticSessionOwner?.(record.sessionId))
      if (attempt) {
        work.run(record, attempt)
      }
    } catch (error) {
      warn(summary.sessionId, error)
    }
  }
  const naming: StructuredAgentSessionConversationNaming = {
    publishName: refresh,
    activeSessionIds: work.activeSessionIds,
    failure,
    failureOutput,
    regenerate: (sessionId) => {
      const record = deps.getStore()?.getRecord(sessionId)
      if (!record || protectedChat(record)) {
        return false
      }
      policy.stop(sessionId)
      work.run(record)
      return true
    },
    setUserName: async (sessionId, name, write, onApplied, expectation) => {
      const store = deps.getStore()
      if (!store?.getRecord(sessionId)) {
        return null
      }
      const { record, applied, changed } = await runKeyedSerializedOperation(
        writes,
        sessionId,
        async () => {
          const result = await store.setUserConversationName(sessionId, name, write, expectation)
          if (result.applied) {
            supersede(sessionId)
          }
          return result
        }
      )
      refresh(record.location.workspaceId, sessionId)
      if (applied) {
        onApplied?.(record)
      }
      if (
        applied &&
        write === 'release' &&
        deps.getSettings().nativeChatAutoName !== false &&
        !protectedChat(record)
      ) {
        work.run(record)
      }
      return { name: record.conversationName ?? null, applied, changed }
    },
    setProviderName: (sessionId, name) =>
      runKeyedSerializedOperation(writes, sessionId, () => providerName(sessionId, name))
  }
  const providerName = createStructuredChatProviderNamer(deps, supersede, refresh)
  return Object.assign(observe, naming)
}
