import type { AgentSessionHistoryRequest } from '../../shared/agent-session/agent-session-wire'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { callRuntimeEnvironment } from '../ipc/runtime-environments/requests/runtime-environment-transport-routing'
import { isAgentSessionProviderContextBoundary } from '../../shared/agent-session/conversation-context/agent-session-provider-context'
import { messageFromJournalItem, type BriefTranscript } from './chat-margins-local-journal'

const RECENT_PAGE_LIMIT = 90
const RECENT_PAGE_COUNT = 3

const cursorSchema = lazyZodSchema(() =>
  z.object({ epoch: z.string(), sequence: z.number().int().nonnegative() })
)
const historyRow = lazyZodSchema(() =>
  z
    .object({
      itemId: z.string(),
      sequence: z.number(),
      body: z.object({ kind: z.string(), contextClear: z.unknown().optional() }).loose()
    })
    .loose()
)
const historyResult = lazyZodSchema(() =>
  z.object({
    ok: z.boolean(),
    page: z.object({
      epoch: z.string(),
      items: z.array(historyRow).max(1000),
      hasOlder: z.boolean(),
      window: z.object({ nextCursor: cursorSchema })
    })
  })
)

export async function readRemoteBriefTranscript(
  directory: string,
  environmentId: string,
  sessionId: string,
  signal: AbortSignal
): Promise<BriefTranscript | null> {
  async function history(input: Omit<AgentSessionHistoryRequest, 'sessionId'>) {
    signal.throwIfAborted()
    const response = await callRuntimeEnvironment(
      directory,
      environmentId,
      'agentSession.history',
      { ...input, sessionId },
      5_000,
      undefined,
      undefined,
      { signal, background: true }
    )
    const result = response.ok ? historyResult.safeParse(response.result) : null
    return result?.success ? result.data : null
  }

  try {
    const tail = await history({ direction: 'tail', limit: RECENT_PAGE_LIMIT })
    if (!tail?.ok) {
      return null
    }
    let page = tail.page
    type Row = (typeof page.items)[number]
    const rows = new Map<string, Row>()
    let clear: Row | undefined
    let opening: Row | undefined

    for (let index = 0; ; index++) {
      clear = page.items.findLast(
        (item) =>
          item.body.kind === 'status' &&
          isAgentSessionProviderContextBoundary(item.body.contextClear)
      )
      if (index < RECENT_PAGE_COUNT) {
        for (const item of page.items) {
          rows.set(item.itemId, item)
        }
      } else {
        opening =
          page.items.find(
            (item) =>
              item.sequence > (clear?.sequence ?? 0) &&
              item.body.role === 'user' &&
              messageFromJournalItem(item) !== null
          ) ?? opening
      }
      if (clear || !page.hasOlder) {
        break
      }

      // Same-session clears leave the epoch unchanged, so the opening search must scan each page.
      const cursor = page.window.nextCursor
      const earlier = await history({
        direction: 'before',
        cursor,
        limit: index + 1 < RECENT_PAGE_COUNT ? RECENT_PAGE_LIMIT : 150
      })
      if (
        !earlier?.ok ||
        earlier.page.epoch !== tail.page.epoch ||
        earlier.page.window.nextCursor.sequence >= cursor.sequence
      ) {
        break
      }
      page = earlier.page
    }

    if (opening && !rows.has(opening.itemId)) {
      rows.set(opening.itemId, opening)
    }
    const boundary = clear?.body.contextClear
    return {
      clearAt: isAgentSessionProviderContextBoundary(boundary) ? boundary.clearedAt : null,
      messages: [...rows.values()]
        .filter((item) => !clear || item.sequence > clear.sequence)
        .sort((a, b) => a.sequence - b.sequence)
        .flatMap((item) => messageFromJournalItem(item) ?? [])
    }
  } catch {
    return null
  }
}
