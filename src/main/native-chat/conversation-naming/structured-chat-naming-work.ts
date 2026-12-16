import type { AgentSessionRecord } from '../../../shared/agent-session/lifecycle/agent-session-record'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import {
  formatAgentGenerationFailureOutputForDisplay,
  type AgentGenerationFailureOutput
} from '../../text-generation/failures/agent-failure-output'
import type { StructuredChatNamingFailure } from '../agent-session-wire/host/structured-agent-session-host-types'
import type {
  StructuredChatNameGeneration,
  StructuredChatNamingDeps
} from './structured-chat-naming-types'
import {
  namingContextId,
  type AutomaticNamingAttempt,
  type NamingSeed
} from './structured-chat-naming-policy'
import type { ManualConversationNameReason } from '../../../shared/agent-session/conversation-naming/manual-conversation-name-outcome'
import type { ManualNamingTracker } from './structured-chat-manual-naming-diagnostics'

const NAMING_ERROR_LIMIT = 1024
const FAILURE_OUTPUT_ENTRIES = 32
export type NamingRunFailure = Exclude<StructuredChatNameGeneration, null | { name: string }>

export function createStructuredChatNamingFailures(
  getStore: StructuredChatNamingDeps['getStore'],
  now: () => number,
  refresh: (workspaceId: string, sessionId: string, manual?: boolean) => void
) {
  const failures = new Map<
    string,
    { context: string | null; failure: StructuredChatNamingFailure }
  >()
  const outputs = new Map<string, AgentGenerationFailureOutput>()
  const failure = (sessionId: string) => {
    const entry = failures.get(sessionId)
    const record = entry && getStore()?.getRecord(sessionId)
    return entry && record && namingContextId(record) === entry.context ? entry.failure : undefined
  }
  return {
    failure,
    failureOutput: (sessionId: string) => {
      const output = failure(sessionId) ? outputs.get(sessionId) : undefined
      return output ? formatAgentGenerationFailureOutputForDisplay(output) : null
    },
    forget(sessionId: string) {
      failures.delete(sessionId)
      outputs.delete(sessionId)
    },
    fail(record: AgentSessionRecord, result: NamingRunFailure, manual = false) {
      const { sessionId } = record
      const message = sliceAtCodeUnitLimit(result.error, NAMING_ERROR_LIMIT)
      const failedAt = Math.max(now(), (failures.get(sessionId)?.failure.failedAt ?? 0) + 1)
      failures.set(sessionId, {
        context: namingContextId(record),
        failure: {
          message,
          failedAt,
          forName: record.conversationName ?? '',
          messageCode: result.errorCode
        }
      })
      outputs.delete(sessionId)
      if (!manual && result.failureOutput) {
        outputs.set(sessionId, result.failureOutput)
        for (const oldest of outputs.keys()) {
          if (outputs.size <= FAILURE_OUTPUT_ENTRIES) {
            break
          }
          outputs.delete(oldest)
        }
      }
      refresh(record.location.workspaceId, sessionId, manual)
    }
  }
}

export type NamingRequest = {
  record: AgentSessionRecord
  attempt?: AutomaticNamingAttempt
  seed?: NamingSeed
  firstPrompt?: string
  manual?: ManualNamingTracker
}
type NamingJob = {
  desired?: NamingRequest
  executing?: NamingRequest
  preparing: boolean
  recheck?: boolean
}

export function createStructuredChatNamingWork(deps: {
  applicable: (request: NamingRequest) => boolean
  prepare: (
    request: NamingRequest,
    desiredRequest: () => NamingRequest | undefined
  ) => Promise<NamingRequest | null>
  execute: (request: NamingRequest, firstPrompt: string, current: () => boolean) => Promise<void>
  changed: (record: AgentSessionRecord, manual?: boolean) => void
  warn: (sessionId: string, error: unknown) => void
  warnManual: (sessionId: string, reason?: ManualConversationNameReason) => void
}) {
  const jobs = new Map<string, NamingJob>()
  const isManualActive = (
    candidate: NamingRequest | undefined,
    record: AgentSessionRecord
  ): boolean =>
    Boolean(
      candidate?.manual &&
      namingContextId(candidate.record) === namingContextId(record) &&
      deps.applicable(candidate)
    )
  const drain = (sessionId: string, job: NamingJob) => {
    const request = job.desired
    if (!job.executing && request?.firstPrompt !== undefined) {
      const firstPrompt = request.firstPrompt
      job.desired = undefined
      job.executing = request
      void deps
        .execute(request, firstPrompt, () => !job.desired)
        .catch((error: unknown) => {
          request.manual?.settle('failed', 'generation-error')
          if (request.manual) {
            deps.warnManual(sessionId, 'generation-error')
          } else {
            deps.warn(sessionId, error)
          }
        })
        .finally(() => {
          job.executing = undefined
          drain(sessionId, job)
          deps.changed(request.record, Boolean(request.manual))
        })
    }
    if (!job.preparing && !job.executing && !job.desired) {
      jobs.delete(sessionId)
    }
  }
  return {
    isManualPending(record: AgentSessionRecord): boolean {
      const job = jobs.get(record.sessionId)
      return isManualActive(job?.desired, record) || isManualActive(job?.executing, record)
    },
    run(
      record: AgentSessionRecord,
      attempt?: AutomaticNamingAttempt,
      manual?: ManualNamingTracker
    ) {
      const { sessionId } = record
      const job: NamingJob = jobs.get(sessionId) ?? { preparing: false }
      if (
        manual &&
        (isManualActive(job.desired, record) || isManualActive(job.executing, record))
      ) {
        return
      }
      const pending = job.desired ?? job.executing
      // Manual requests never coalesce into an in-flight automatic or release run; they supersede it cleanly.
      if (
        !manual &&
        pending &&
        namingContextId(pending.record) === namingContextId(record) &&
        (attempt || (!pending.attempt && deps.applicable(pending)))
      ) {
        if (attempt && job.preparing && job.desired?.attempt === attempt) {
          job.recheck = true
        }
        return
      }
      job.desired?.manual?.settle('skipped', 'stale-or-cancelled')
      job.desired = { record, attempt, ...(manual ? { manual } : {}) }
      jobs.set(sessionId, job)
      if (!job.preparing) {
        job.preparing = true
        void (async () => {
          while (job.desired && job.desired.firstPrompt === undefined) {
            const request = job.desired
            job.recheck = false
            try {
              const prepared = await deps.prepare(request, () => job.desired)
              if (job.desired === request) {
                if (prepared || !job.recheck) {
                  job.desired = prepared ?? undefined
                }
              } else {
                request.manual?.settle('skipped', 'stale-or-cancelled')
              }
            } catch (error) {
              request.manual?.settle('failed', 'generation-error')
              if (job.desired === request && !job.recheck) {
                job.desired = undefined
              }
              if (request.manual) {
                deps.warnManual(sessionId, 'generation-error')
              } else {
                deps.warn(sessionId, error)
              }
            }
          }
          job.preparing = false
          drain(sessionId, job)
          if (!jobs.has(sessionId)) {
            deps.changed(record, Boolean(manual))
          }
        })()
      }
      deps.changed(record, Boolean(manual))
    },
    activeSessionIds: () =>
      [...jobs]
        .filter(
          ([, job]) =>
            (job.desired && deps.applicable(job.desired)) ||
            (job.executing && deps.applicable(job.executing))
        )
        .map(([id]) => id)
  }
}
