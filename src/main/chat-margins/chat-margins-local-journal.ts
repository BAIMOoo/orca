import type { AgentJournalCursor } from '../../shared/agent-session/journal/agent-session-journal-identity'
import type {
  AgentSessionHistoryRequest,
  AgentSessionHistoryResult
} from '../../shared/agent-session/agent-session-wire'
import { isAgentSessionProviderContextBoundary } from '../../shared/agent-session/conversation-context/agent-session-provider-context'
import type { AgentSessionJournalReads } from '../native-chat/agent-session-journal/journal-reads'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import type { NativeChatMessage } from '../../shared/native-chat/native-chat-types'

const MAX_MESSAGE_CHARS = 12_000

const transcriptItem = lazyZodSchema(() =>
  z.object({
    itemId: z.string(),
    sequence: z.number(),
    observedAt: z.number(),
    body: z.object({
      kind: z.literal('message'),
      role: z.enum(['user', 'assistant']),
      command: z.undefined().optional(),
      blocks: z.array(z.unknown())
    }),
    agentId: z.undefined().optional()
  })
)

const textBlock = lazyZodSchema(() => z.object({ type: z.literal('text'), text: z.string() }))

export function transcriptMessage(
  id: string,
  role: 'user' | 'assistant',
  text: string,
  at: number | null
): NativeChatMessage | null {
  const excerpt = sliceAtCodeUnitLimit(text.trim(), MAX_MESSAGE_CHARS)
  return excerpt
    ? {
        id,
        role,
        blocks: [{ type: 'text', text: excerpt }],
        timestamp: at,
        source: 'transcript'
      }
    : null
}

export function messageFromJournalItem(value: unknown): NativeChatMessage | null {
  const parsed = transcriptItem.safeParse(value)
  if (!parsed.success) {
    return null
  }
  const { itemId, observedAt, body } = parsed.data
  const parts = body.blocks.flatMap((block) => {
    const text = textBlock.safeParse(block)
    return text.success ? [sliceAtCodeUnitLimit(text.data.text, MAX_MESSAGE_CHARS)] : []
  })
  return transcriptMessage(itemId, body.role, parts.join('\n'), observedAt)
}

export type BriefTranscript = { messages: NativeChatMessage[]; clearAt: number | null }

export type LocalBriefJournal = Pick<
  AgentSessionJournalReads,
  'contextFloor' | 'continuationContext'
> & {
  openingPrompt: () => Promise<string>
  history: (request: AgentSessionHistoryRequest) => Promise<AgentSessionHistoryResult>
}

async function openLocalJournal(sessionId: string): Promise<LocalBriefJournal | null> {
  const host = getStructuredAgentSessionHost()
  if (!host?.deps.store.getConversation(sessionId)) {
    return null
  }
  const { contextFloor, continuationContext } = await host.journalReads(sessionId)
  return {
    contextFloor,
    continuationContext,
    openingPrompt: () => host.namingPrompt(sessionId),
    history: (request) => host.history(request)
  }
}

async function clearAt(
  journal: LocalBriefJournal,
  sessionId: string,
  floor: AgentJournalCursor | null
): Promise<number | null> {
  if (!floor) {
    return null
  }
  const { page } = await journal.history({
    sessionId,
    direction: 'before',
    cursor: { ...floor, sequence: floor.sequence + 1 },
    fromSequence: floor.sequence,
    limit: 1
  })
  const item =
    page.epoch === floor.epoch &&
    page.items.find((row) => row.sequence === floor.sequence && row.body.kind === 'status')
  if (!item || item.body.kind !== 'status') {
    return null
  }
  return isAgentSessionProviderContextBoundary(item.body.contextClear)
    ? item.body.contextClear.clearedAt
    : null
}

export async function readLocalChatClearAt(sessionId: string): Promise<number | null> {
  try {
    const journal = await openLocalJournal(sessionId)
    return journal ? await clearAt(journal, sessionId, await journal.contextFloor()) : null
  } catch {
    return null
  }
}

export async function readLocalBriefTranscript(
  sessionId: string,
  signal: AbortSignal,
  open = openLocalJournal
): Promise<BriefTranscript | null> {
  try {
    const journal = await open(sessionId)
    if (!journal) {
      return null
    }
    signal.throwIfAborted()
    const floor = await journal.contextFloor()
    const [context, opening, timestamp] = await Promise.all([
      journal.continuationContext(
        {
          beforeFence: Number.MAX_SAFE_INTEGER,
          excludeSubmission: '',
          maxReplyBytes: 600_000,
          maxScanRows: 250,
          excludeStatus: true
        },
        signal
      ),
      journal.openingPrompt(),
      clearAt(journal, sessionId, floor)
    ])
    const confirmed = await journal.contextFloor()
    if (
      confirmed?.epoch !== floor?.epoch ||
      confirmed?.sequence !== floor?.sequence ||
      (floor && context.cursor.epoch !== floor.epoch)
    ) {
      return { messages: [], clearAt: timestamp }
    }
    const messages = context.items.flatMap((item) => messageFromJournalItem(item) ?? [])
    const first = transcriptMessage('opening-prompt', 'user', opening, null)
    if (
      first &&
      !messages.some(
        (message) =>
          message.role === 'user' &&
          message.blocks[0]?.type === 'text' &&
          message.blocks[0].text === opening.trim()
      )
    ) {
      messages.unshift(first)
    }
    return { messages, clearAt: timestamp }
  } catch {
    return null
  }
}
