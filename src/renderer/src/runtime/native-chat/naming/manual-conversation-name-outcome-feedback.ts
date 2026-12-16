// Translates safe manual regenerateName outcomes into user-facing toast notifications.

import { toast } from 'sonner'
import type { Translate } from '@/i18n/use-translate'
import type {
  ManualConversationNameAdmissionReason,
  ManualConversationNameFailureReason,
  ManualConversationNameOutcome,
  ManualConversationNameReason
} from '../../../../../shared/agent-session/conversation-naming/manual-conversation-name-outcome'

export type ManualRegenerationTerminalEvent =
  | { kind: 'host-outcome'; outcome: ManualConversationNameOutcome }
  | { kind: 'legacy-updated' }
  | { kind: 'legacy-completed' }
  | { kind: 'legacy-failed'; reason: ManualConversationNameFailureReason }
  | { kind: 'timeout' }

export type ManualRegenerationToast = {
  level: 'success' | 'info' | 'warning' | 'error'
  message: string
}

function isAdmissionDeniedReason(
  reason: ManualConversationNameReason
): reason is ManualConversationNameAdmissionReason {
  return reason.startsWith('admission-denied:')
}

function describeManualReason(reason: ManualConversationNameReason, t: Translate): string | null {
  if (isAdmissionDeniedReason(reason)) {
    return t(
      'minimalSidebar.regenerateTitleReasonAdmissionDenied',
      'Current account setup did not pass naming safety checks'
    )
  }
  switch (reason) {
    case 'no-first-prompt':
      return t(
        'minimalSidebar.regenerateTitleReasonNoFirstPrompt',
        'No eligible first message was found'
      )
    case 'not-current':
      return t(
        'minimalSidebar.regenerateTitleReasonNotCurrent',
        'The session changed before generation could run'
      )
    case 'protected':
      return t(
        'minimalSidebar.regenerateTitleReasonProtected',
        'This conversation title is protected'
      )
    case 'opt-in-disabled':
      return t(
        'minimalSidebar.regenerateTitleReasonOptInDisabled',
        'Automatic chat naming is disabled for this agent'
      )
    case 'unsupported-agent':
      return t(
        'minimalSidebar.regenerateTitleReasonUnsupportedAgent',
        'This agent does not support isolated chat naming'
      )
    case 'remote-or-wsl-host':
      return t(
        'minimalSidebar.regenerateTitleReasonRemoteOrWslHost',
        'Only local native sessions support title regeneration'
      )
    case 'route-unavailable':
      return t(
        'minimalSidebar.regenerateTitleReasonRouteUnavailable',
        'No naming route is available for this session'
      )
    case 'launch-command-missing':
      return t(
        'minimalSidebar.regenerateTitleReasonLaunchCommandMissing',
        'Agent CLI command could not be resolved'
      )
    case 'no-text-task-home':
      return t(
        'minimalSidebar.regenerateTitleReasonNoTextTaskHome',
        'Isolated naming home is unavailable for this agent'
      )
    case 'launch-gate-rejected':
      return t(
        'minimalSidebar.regenerateTitleReasonLaunchGateRejected',
        'Agent account setup is currently switching'
      )
    case 'stale-or-cancelled':
      return t(
        'minimalSidebar.regenerateTitleReasonStaleOrCancelled',
        'The request was superseded or cancelled'
      )
    case 'cas-superseded':
      return t(
        'minimalSidebar.regenerateTitleReasonCasSuperseded',
        'The title changed before generation finished'
      )
    case 'empty-or-sanitized':
      return t(
        'minimalSidebar.regenerateTitleReasonEmptyOrSanitized',
        'The agent returned an empty title'
      )
    case 'timeout':
      return t('minimalSidebar.regenerateTitleReasonTimeout', 'Title generation timed out')
    case 'generation-error':
      return t(
        'minimalSidebar.regenerateTitleReasonGenerationError',
        'Title generation encountered an error'
      )
    case 'same-title':
      return null
  }
}

export function formatManualConversationNameOutcome(
  event: ManualRegenerationTerminalEvent,
  t: Translate
): ManualRegenerationToast {
  if (event.kind === 'legacy-updated') {
    return {
      level: 'success',
      message: t('minimalSidebar.regenerateTitleUpdated', 'Title regenerated')
    }
  }
  if (event.kind === 'legacy-completed') {
    return {
      level: 'info',
      message: t(
        'minimalSidebar.regenerateTitleLegacyCompleted',
        'Title regeneration finished without changes'
      )
    }
  }
  if (event.kind === 'timeout') {
    return {
      level: 'error',
      message: t('minimalSidebar.regenerateTitleTimedOut', 'Title regeneration timed out (timeout)')
    }
  }
  if (event.kind === 'legacy-failed') {
    const detail = describeManualReason(event.reason, t)
    return {
      level: 'error',
      message: detail
        ? t(
            'minimalSidebar.regenerateTitleFailed',
            'Failed to regenerate title: {{detail}} ({{reason}})',
            {
              detail,
              reason: event.reason
            }
          )
        : t(
            'minimalSidebar.regenerateTitleFailedGeneric',
            'Failed to regenerate title ({{reason}})',
            {
              reason: event.reason
            }
          )
    }
  }
  const { outcome } = event
  if (outcome.kind === 'updated') {
    return {
      level: 'success',
      message: t('minimalSidebar.regenerateTitleUpdated', 'Title regenerated')
    }
  }
  if (outcome.kind === 'unchanged') {
    return {
      level: 'info',
      message: t(
        'minimalSidebar.regenerateTitleUnchanged',
        'Generated title matches the current title; unchanged'
      )
    }
  }
  const reason =
    outcome.reason ?? (outcome.kind === 'failed' ? 'generation-error' : 'route-unavailable')
  const detail = describeManualReason(reason, t)
  if (outcome.kind === 'skipped') {
    return {
      level: 'warning',
      message: detail
        ? t(
            'minimalSidebar.regenerateTitleSkipped',
            'Title was not regenerated: {{detail}} ({{reason}})',
            { detail, reason }
          )
        : t(
            'minimalSidebar.regenerateTitleSkippedGeneric',
            'Title was not regenerated ({{reason}})',
            { reason }
          )
    }
  }
  return {
    level: 'error',
    message: detail
      ? t(
          'minimalSidebar.regenerateTitleFailed',
          'Failed to regenerate title: {{detail}} ({{reason}})',
          {
            detail,
            reason
          }
        )
      : t(
          'minimalSidebar.regenerateTitleFailedGeneric',
          'Failed to regenerate title ({{reason}})',
          {
            reason
          }
        )
  }
}

export function showManualConversationNameOutcomeToast(
  event: ManualRegenerationTerminalEvent,
  t: Translate
): void {
  const { level, message } = formatManualConversationNameOutcome(event, t)
  if (level === 'success') {
    toast.success(message)
  } else if (level === 'error') {
    toast.error(message)
  } else if (level === 'warning' && typeof toast.warning === 'function') {
    toast.warning(message)
  } else {
    toast.info(message)
  }
}
