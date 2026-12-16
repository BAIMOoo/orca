// Manual-vs-automatic error classification and sanitized logging helpers for chat naming runtime.

import type { ManualConversationNameSkipReason } from '../../../shared/agent-session/conversation-naming/manual-conversation-name-outcome'
import { chatNamingFailure } from '../../../shared/text-generation/chat-naming-failure-copy'
import {
  isMissingLaunchCommandError,
  type AcpTextTaskSkipReason
} from '../../acp/text-task/acp-text-task-launch'
import type { GenerateConversationNameResult } from '../../text-generation/source-control-text-generation-types'
import type { StructuredAgentSessionLogger } from '../agent-session-wire/host/structured-agent-session-logger'
import { recordStructuredChatNamingStage } from './structured-chat-naming-telemetry'
import type {
  StructuredChatNameGeneration,
  StructuredChatNameGenerationObserver
} from './structured-chat-naming-types'

type LogContext = { scope: string; sessionId: string }

type RejectLaunch = (reason?: ManualConversationNameSkipReason) => null

export function handleNativeNamingPrecheckFailure(input: {
  hasGenerateText: boolean
  failure: StructuredChatNameGeneration
  observe?: StructuredChatNameGenerationObserver
  rejectLaunch: RejectLaunch
  logger: StructuredAgentSessionLogger
  log: LogContext
}): StructuredChatNameGeneration {
  if (input.observe) {
    if (!input.hasGenerateText) {
      input.observe.onRoute?.('none')
      return input.rejectLaunch('route-unavailable')
    }
    input.observe.onRoute?.('native-acp')
    input.rejectLaunch()
    input.observe.onFailureReason?.('generation-error')
    input.logger.warn('Native chat naming failed', { ...input.log, reason: 'generation-error' })
    return input.failure
  }
  input.rejectLaunch()
  input.logger.warn('Native chat naming failed', {
    ...input.log,
    error: new Error(
      !input.hasGenerateText ? 'Native naming is unavailable' : 'Chat name template is empty'
    )
  })
  return input.failure
}

export function handleNativeNamingError(input: {
  provider: string
  error: unknown
  acpSkipReason?: AcpTextTaskSkipReason
  failure: StructuredChatNameGeneration
  observe?: StructuredChatNameGenerationObserver
  rejectLaunch: RejectLaunch
  logger: StructuredAgentSessionLogger
  log: LogContext
}): StructuredChatNameGeneration {
  if (input.observe) {
    const skipReason =
      input.acpSkipReason ??
      (isMissingLaunchCommandError(input.error) ? 'launch-command-missing' : undefined)
    if (skipReason === 'launch-gate-rejected' || skipReason === 'launch-command-missing') {
      return input.rejectLaunch(skipReason)
    }
    if (skipReason === 'stale-or-cancelled') {
      input.observe.onSkip?.('stale-or-cancelled')
      recordStructuredChatNamingStage(input.provider, 'cancelled')
      return null
    }
    const timedOut = input.error instanceof Error && input.error.message === 'Chat naming timed out'
    const reason = timedOut ? 'timeout' : 'generation-error'
    input.observe.onFailureReason?.(reason)
    recordStructuredChatNamingStage(input.provider, 'failed')
    input.logger.warn('Native chat naming failed', { ...input.log, reason })
    return input.failure
  }
  recordStructuredChatNamingStage(input.provider, 'failed')
  input.logger.warn('Native chat naming failed', { ...input.log, error: input.error })
  return input.failure
}

export function handleRecipeSettingsFailure(input: {
  provider: string
  settings: { error: string; errorCode?: string }
  observe?: StructuredChatNameGenerationObserver
  rejectLaunch: RejectLaunch
  logger: StructuredAgentSessionLogger
  log: LogContext
}): StructuredChatNameGeneration {
  if (input.observe) {
    input.observe.onRoute?.('none')
    if (
      input.settings.errorCode === 'agentCannotGenerateChatName' ||
      input.settings.errorCode === 'chatNameAgentUnsupported'
    ) {
      return input.rejectLaunch('route-unavailable')
    }
    recordStructuredChatNamingStage(input.provider, 'launchRejected')
    input.observe.onFailureReason?.('generation-error')
    input.logger.warn('Chat name generation settings invalid', {
      ...input.log,
      reason: 'generation-error'
    })
    return chatNamingFailure('agentNotRun')
  }
  recordStructuredChatNamingStage(input.provider, 'launchRejected')
  input.logger.warn(input.settings.error, input.log)
  return { error: input.settings.error }
}

export function handleRecipeCliFailure(input: {
  provider: string
  result: Extract<GenerateConversationNameResult, { success: false }>
  observe?: StructuredChatNameGenerationObserver
  rejectLaunch: RejectLaunch
  logger: StructuredAgentSessionLogger
  log: LogContext
}): StructuredChatNameGeneration {
  const { result, observe, logger, log, provider } = input
  if (result.canceled) {
    if (!observe) {
      logger.warn(result.error, log)
    }
    observe?.onSkip?.('stale-or-cancelled')
    recordStructuredChatNamingStage(provider, 'cancelled')
    return null
  }
  if (observe && 'errorCode' in result && result.errorCode === 'agentBinaryNotFound') {
    return input.rejectLaunch('launch-command-missing')
  }
  // The CLI result exposes empty output through Orca's authored diagnostics.
  const empty =
    result.error === 'Generated chat name was empty after sanitization.' ||
    / returned an empty chat name\.(?: CLI output: |$)/u.test(result.error)
  const timedOut = 'errorCode' in result && result.errorCode === 'timedOut'
  if (observe) {
    const reason = empty ? 'empty-or-sanitized' : timedOut ? 'timeout' : 'generation-error'
    observe.onFailureReason?.(reason)
    logger.warn('Chat name generation failed', { ...log, reason })
    recordStructuredChatNamingStage(provider, empty ? 'emptyOrSanitized' : 'failed')
    return empty
      ? chatNamingFailure('noName')
      : timedOut
        ? { error: 'Generation timed out', errorCode: 'timedOut' }
        : chatNamingFailure('agentNotRun')
  }
  logger.warn(result.error, log)
  recordStructuredChatNamingStage(provider, empty ? 'emptyOrSanitized' : 'failed')
  return {
    error: result.error,
    errorCode: timedOut ? 'timedOut' : undefined,
    failureOutput: result.failureOutput
  }
}
