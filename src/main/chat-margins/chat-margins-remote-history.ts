import type { AgentSessionHistoryRequest } from '../../shared/agent-session/agent-session-wire'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { callRuntimeEnvironment } from '../ipc/runtime-environments/requests/runtime-environment-transport-routing'
import { isAgentSessionProviderContextBoundary } from '../../shared/agent-session/conversation-context/agent-session-provider-context'
import { messageFromJournalItem, type BriefTranscript } from './chat-margins-local-journal'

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
    const tail = await history({ direction: 'tail', limit: 90 })
    if (!tail) {
      return null
    }
    let page = tail.page
    const rows = new Map(page.items.map((item) => [item.itemId, item]))
    const latestClear = () =>
      [...rows.values()]
        .filter(
          (item) =>
            item.body.kind === 'status' &&
            isAgentSessionProviderContextBoundary(item.body.contextClear)
        )
        .sort((a, b) => b.sequence - a.sequence)[0]

    for (let index = 0; index < 2 && page.hasOlder && !latestClear(); index++) {
      const earlier = await history({
        direction: 'before',
        cursor: page.window.nextCursor,
        limit: 90
      })
      if (!earlier?.ok || earlier.page.epoch !== tail.page.epoch) {
        break
      }
      page = earlier.page
      for (const item of page.items) {
        rows.set(item.itemId, item)
      }
    }
    const clear = latestClear()
    if (page.hasOlder && (clear || !tail.page.epoch.startsWith('context-v1:'))) {
      const floor = clear?.sequence ?? 0
      const oldest = tail.page.window.nextCursor
      const opening = await history({
        direction: 'before',
        cursor: { epoch: oldest.epoch, sequence: Math.min(oldest.sequence, floor + 150) },
        fromSequence: floor + 1,
        limit: 150
      })
      if (opening?.ok && opening.page.epoch === tail.page.epoch) {
        const firstUser = opening.page.items.find(
          (item) => item.body.role === 'user' && messageFromJournalItem(item) !== null
        )
        if (firstUser) {
          rows.set(firstUser.itemId, firstUser)
        }
      }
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
