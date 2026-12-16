import type {
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../agent-session/journal/agent-session-journal-types'
import { agentJournalSubmissionKey } from '../../agent-session/journal/agent-session-journal-item-key'
import { isRootAgentJournalItem } from '../../agent-session/journal/agent-session-journal-producer'
import { isStructuredAgentSessionCommandEntry } from '../../agent-session/requests/structured-agent-session-command-entry'
import {
  firstStructuredAgentSessionPrompt,
  hasStructuredChatPromptText,
  STRUCTURED_CHAT_NAME_PROMPT_LIMIT
} from '../../agent-session/requests/structured-agent-session-first-prompt'

export type StructuredChatNamingInput =
  | { kind: 'prompt'; prompt: string; inputKey: string }
  | { kind: 'unready' | 'waiting' | 'ineligible' }

export function firstStructuredChatNamingPrompt(
  items: readonly AgentJournalRenderItem[],
  submissionFor: (item: AgentJournalRenderItem) => AgentJournalSubmission | undefined,
  context: { epoch: string; floor: number; hostStartedAt: number }
): StructuredChatNamingInput {
  for (const item of items) {
    const { body } = item
    if (
      item.sequence <= context.floor ||
      body.kind !== 'message' ||
      body.role !== 'user' ||
      !isRootAgentJournalItem(item) ||
      isStructuredAgentSessionCommandEntry(body)
    ) {
      continue
    }
    if (body.origin !== undefined && body.origin !== 'connector') {
      return { kind: 'ineligible' }
    }
    const submission = submissionFor(item)
    if (
      !submission ||
      (submission.providerItemId !== item.itemId &&
        agentJournalSubmissionKey(submission.clientMessageId) !== item.itemId)
    ) {
      return { kind: 'unready' }
    }
    if (
      submission.submittedAt < context.hostStartedAt ||
      submission.recovered ||
      (context.floor > 0 && (submission.acceptedSequence ?? 0) <= context.floor) ||
      (submission.dispatchState !== 'accepted' && submission.dispatchState !== 'pending')
    ) {
      return { kind: 'ineligible' }
    }
    const prompt = firstStructuredAgentSessionPrompt([item])
    if (hasStructuredChatPromptText(prompt.replace(/[0-9#*]\uFE0F?\u20E3/gu, ''))) {
      return {
        kind: 'prompt',
        prompt,
        inputKey: JSON.stringify([context.epoch, submission.clientMessageId])
      }
    }
    if (
      body.blocks.some(
        (block) => block.type === 'text' && block.text.length > STRUCTURED_CHAT_NAME_PROMPT_LIMIT
      )
    ) {
      return { kind: 'ineligible' }
    }
    if (submission.dispatchState !== 'accepted') {
      return { kind: 'unready' }
    }
  }
  return { kind: items.length ? 'waiting' : 'unready' }
}
