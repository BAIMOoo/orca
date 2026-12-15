import type { AgentSessionHistoryRequest } from '../../shared/agent-session/agent-session-wire'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { callRuntimeEnvironment } from '../ipc/runtime-environments/requests/runtime-environment-transport-routing'
import { isAgentSessionProviderContextBoundary } from '../../shared/agent-session/conversation-context/agent-session-provider-context'
import {
  messageFromJournalItem,
  type BriefTranscript,
  type BriefTranscriptState,
  type ChatClearBoundary
} from './chat-margins-local-journal'

export { resolveRemoteMemoGet, resolveRemoteMemoSave } from './chat-margins-remote-memo'

const RECENT_PAGE_LIMIT = 90
const RECENT_PAGE_COUNT = 3
export const DEFAULT_REMOTE_CLEAR_SCAN_PAGES = 20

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

type HistoryRow = z.infer<typeof historyRow>

export type RemoteBriefTranscriptState = BriefTranscriptState & {
  epoch: string
  tailSequence: number
}

export type RemoteClearBoundaryCheck =
  | {
      ok: true
      boundary: ChatClearBoundary | null
      epoch: string
      tailSequence: number
      verifiedComplete: boolean
    }
  | { ok: false; reset?: boolean; timedOut?: boolean }

type RemoteHistoryPageFetch =
  | { ok: true; data: z.infer<typeof historyResult> }
  | { ok: false; timedOut: boolean }

function isTimeoutFailure(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return typeof error === 'string' && /timeout|timed out/i.test(error)
  }
  const { name, code, message } = error as { name?: unknown; code?: unknown; message?: unknown }
  return (
    name === 'TimeoutError' ||
    code === 'ETIMEDOUT' ||
    /timeout|timed out/i.test(`${String(code ?? '')} ${String(message ?? '')}`)
  )
}

function findLatestClearInPage(epoch: string, items: readonly HistoryRow[]) {
  const row = items.findLast(
    (item) =>
      item.body.kind === 'status' && isAgentSessionProviderContextBoundary(item.body.contextClear)
  )
  if (!row || !isAgentSessionProviderContextBoundary(row.body.contextClear)) {
    return null
  }
  return {
    row,
    boundary: {
      clearAt: row.body.contextClear.clearedAt,
      boundaryId: `${epoch}:${row.sequence}:${row.body.contextClear.operationId}`
    }
  }
}

async function fetchRemoteHistoryPage(
  directory: string,
  environmentId: string,
  sessionId: string,
  input: Omit<AgentSessionHistoryRequest, 'sessionId'>,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<RemoteHistoryPageFetch> {
  signal?.throwIfAborted()
  const response = await callRuntimeEnvironment(
    directory,
    environmentId,
    'agentSession.history',
    { ...input, sessionId },
    timeoutMs,
    undefined,
    undefined,
    { signal, background: true }
  )
  if (!response.ok) {
    return { ok: false, timedOut: isTimeoutFailure(response.error) }
  }
  const result = historyResult.safeParse(response.result)
  return result.success ? { ok: true, data: result.data } : { ok: false, timedOut: false }
}

export async function readRemoteChatClearBoundary(
  directory: string,
  environmentId: string,
  sessionId: string,
  signal?: AbortSignal,
  options?: {
    afterSequence?: number
    expectedEpoch?: string
    maxPages?: number
    timeoutMs?: number
  }
): Promise<RemoteClearBoundaryCheck> {
  const maxPages = Math.max(1, options?.maxPages ?? DEFAULT_REMOTE_CLEAR_SCAN_PAGES)
  const timeoutMs = options?.timeoutMs ?? 5_000
  try {
    const tailFetch = await fetchRemoteHistoryPage(
      directory,
      environmentId,
      sessionId,
      { direction: 'tail', limit: RECENT_PAGE_LIMIT },
      timeoutMs,
      signal
    )
    if (!tailFetch.ok) {
      return { ok: false, timedOut: tailFetch.timedOut }
    }
    const tail = tailFetch.data
    if (!tail.ok) {
      return { ok: false, reset: true }
    }
    let page = tail.page
    const epoch = tail.page.epoch
    const tailSequence = page.items.at(-1)?.sequence ?? 0
    const complete = (boundary: ChatClearBoundary | null): RemoteClearBoundaryCheck => ({
      ok: true,
      boundary,
      epoch,
      tailSequence,
      verifiedComplete: true
    })
    const incomplete = (): RemoteClearBoundaryCheck => ({
      ok: true,
      boundary: null,
      epoch,
      tailSequence,
      verifiedComplete: false
    })

    for (let index = 0; index < maxPages; index++) {
      const found = findLatestClearInPage(page.epoch, page.items)
      if (found) {
        return complete(found.boundary)
      }
      const oldestItem = page.items[0]
      const anchorEpochMatches =
        options?.expectedEpoch === undefined || options.expectedEpoch === epoch
      if (
        options?.afterSequence !== undefined &&
        anchorEpochMatches &&
        oldestItem !== undefined &&
        oldestItem.sequence <= options.afterSequence
      ) {
        return complete(null)
      }
      if (!page.hasOlder) {
        return complete(null)
      }
      if (index + 1 >= maxPages) {
        return incomplete()
      }
      const cursor = page.window.nextCursor
      const earlierFetch = await fetchRemoteHistoryPage(
        directory,
        environmentId,
        sessionId,
        { direction: 'before', cursor, limit: 150 },
        timeoutMs,
        signal
      )
      if (!earlierFetch.ok) {
        return incomplete()
      }
      if (!earlierFetch.data.ok) {
        return { ok: false, reset: true }
      }
      const earlierPage = earlierFetch.data.page
      if (
        earlierPage.epoch !== epoch ||
        earlierPage.window.nextCursor.sequence >= cursor.sequence
      ) {
        return incomplete()
      }
      page = earlierPage
    }

    return incomplete()
  } catch (error) {
    return {
      ok: false,
      timedOut: isTimeoutFailure(error) || isTimeoutFailure(signal?.reason)
    }
  }
}

export async function readRemoteBriefTranscriptState(
  directory: string,
  environmentId: string,
  sessionId: string,
  signal: AbortSignal
): Promise<RemoteBriefTranscriptState | null> {
  try {
    const tailFetch = await fetchRemoteHistoryPage(
      directory,
      environmentId,
      sessionId,
      { direction: 'tail', limit: RECENT_PAGE_LIMIT },
      5_000,
      signal
    )
    if (!tailFetch.ok || !tailFetch.data.ok) {
      return null
    }
    const tail = tailFetch.data
    let page = tail.page
    const tailSequence = page.items.at(-1)?.sequence ?? 0
    const rows = new Map<string, HistoryRow>()
    let clear: { row: HistoryRow; boundary: ChatClearBoundary } | null = null
    let opening: HistoryRow | undefined

    for (let index = 0; ; index++) {
      clear = findLatestClearInPage(page.epoch, page.items)
      if (index < RECENT_PAGE_COUNT) {
        for (const item of page.items) {
          rows.set(item.itemId, item)
        }
      } else {
        opening =
          page.items.find(
            (item) =>
              item.sequence > (clear?.row.sequence ?? 0) &&
              item.body.role === 'user' &&
              messageFromJournalItem(item) !== null
          ) ?? opening
      }
      if (clear || !page.hasOlder) {
        break
      }

      // Same-session clears leave the epoch unchanged, so the opening search must scan each page.
      const cursor = page.window.nextCursor
      const earlierFetch = await fetchRemoteHistoryPage(
        directory,
        environmentId,
        sessionId,
        {
          direction: 'before',
          cursor,
          limit: index + 1 < RECENT_PAGE_COUNT ? RECENT_PAGE_LIMIT : 150
        },
        5_000,
        signal
      )
      if (
        !earlierFetch.ok ||
        !earlierFetch.data.ok ||
        earlierFetch.data.page.epoch !== tail.page.epoch ||
        earlierFetch.data.page.window.nextCursor.sequence >= cursor.sequence
      ) {
        break
      }
      page = earlierFetch.data.page
    }

    if (opening && !rows.has(opening.itemId)) {
      rows.set(opening.itemId, opening)
    }
    return {
      clearAt: clear?.boundary.clearAt ?? null,
      boundary: clear?.boundary ?? null,
      epoch: tail.page.epoch,
      tailSequence,
      messages: [...rows.values()]
        .filter((item) => !clear || item.sequence > clear.row.sequence)
        .sort((a, b) => a.sequence - b.sequence)
        .flatMap((item) => messageFromJournalItem(item) ?? [])
    }
  } catch {
    return null
  }
}

export async function readRemoteBriefTranscript(
  directory: string,
  environmentId: string,
  sessionId: string,
  signal: AbortSignal
): Promise<BriefTranscript | null> {
  const state = await readRemoteBriefTranscriptState(directory, environmentId, sessionId, signal)
  return state ? { clearAt: state.clearAt, messages: state.messages } : null
}
