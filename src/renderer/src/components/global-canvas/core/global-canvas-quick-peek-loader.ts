import { getChatMarginMemo } from '@/components/chat-margins/chat-margins-bridge'
import { findStructuredAgentSessionReadOwner } from '@/components/native-chat/session/structured/read/structured-agent-session-read-owner-registry'
import { getNativeChatSessionTransport } from '@/components/native-chat/session/terminal/read/native-chat-session-transport'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { getStructuredAgentSessionStatusFeed } from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import type { AgentSessionHistoryResult } from '../../../../../shared/agent-session/agent-session-wire'
import { latestAgentSessionContextClearSequence } from '../../../../../shared/agent-session/conversation-context/agent-session-context-clear'
import { selectStructuredAgentContextUsage } from '../../../../../shared/agent-session/conversation-context/structured-agent-session-context-usage'
import type { AgentJournalRenderItem } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import {
  isTextBlock,
  type NativeChatBlock
} from '../../../../../shared/native-chat/native-chat-types'
import { canvasRuntimeTarget } from './global-canvas-lineage'
import type { CanvasQuickPeekState } from './global-canvas-types'

type TerminalAgent = Parameters<ReturnType<typeof getNativeChatSessionTransport>['readSession']>[0]
type PreviewMessage = CanvasQuickPeekState['messages'][number]
type PreviewSource =
  | { kind: 'structured'; sessionId: string }
  | { kind: 'terminal'; sessionId: string; agent: TerminalAgent; transcriptPath?: string }

export type CanvasQuickPeekInput = {
  rowKey: string
  executionHostId: string
  source?: PreviewSource | null
  fallbackSummary?: string | null
}

const TAIL_LIMIT = 32
const MAX_PEEKED_CONTEXTS = 32
const PEEK_CONTEXT_MAX_AGE_MS = 60_000
const cachedContext = new Map<
  string,
  { epoch: string; through: number; percent: number | null; observedAt: number }
>()

function previewText(text: string): string {
  return text.trim().slice(0, 2_000)
}

function previewMessage(
  id: string,
  role: string,
  blocks: NativeChatBlock[],
  timestamp?: number | null
): PreviewMessage[] {
  const text = previewText(
    blocks
      .filter(isTextBlock)
      .map((block) => block.text)
      .join('\n')
  )
  return text && (role === 'user' || role === 'assistant')
    ? [{ id, role, text, ...(typeof timestamp === 'number' ? { timestamp } : {}) }]
    : []
}

function journalMessages(items: readonly AgentJournalRenderItem[]): PreviewMessage[] {
  return items
    .filter(
      (item) =>
        item.body.kind === 'message' &&
        !item.agentId &&
        !item.parentAgentId &&
        item.producerKind !== 'background'
    )
    .sort((a, b) => a.sequence - b.sequence || (a.sequenceIndex ?? 0) - (b.sequenceIndex ?? 0))
    .flatMap((item) =>
      item.body.kind === 'message'
        ? previewMessage(item.itemId, item.body.role, item.body.blocks, item.observedAt)
        : []
    )
    .slice(-3)
}

export function canvasHighContextPercent(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 75 ? value : null
}

function address(input: CanvasQuickPeekInput): string {
  return JSON.stringify([input.executionHostId, input.source])
}

function readStructuredPreview(input: CanvasQuickPeekInput) {
  const source = input.source
  const target = canvasRuntimeTarget(input.executionHostId)
  if (source?.kind !== 'structured' || !target) {
    return null
  }
  const state = findStructuredAgentSessionReadOwner(source.sessionId, target)?.getSnapshot().state
  return { state, target, sessionId: source.sessionId }
}

export function readCanvasContextUsage(input: CanvasQuickPeekInput): number | null {
  const structured = readStructuredPreview(input)
  if (!structured) {
    return null
  }
  const { state } = structured
  const cached = cachedContext.get(address(input))
  if (state?.epoch) {
    const usage = selectStructuredAgentContextUsage(
      state.items,
      undefined,
      0,
      state.liveContextUsage
    )
    if (usage) {
      return canvasHighContextPercent(usage.percentage)
    }
    return cached?.epoch === state.epoch &&
      latestAgentSessionContextClearSequence(state.items) <= cached.through
      ? cached.percent
      : null
  }
  return cached && Date.now() - cached.observedAt <= PEEK_CONTEXT_MAX_AGE_MS ? cached.percent : null
}

export function getInitialCanvasQuickPeek(input: CanvasQuickPeekInput): CanvasQuickPeekState {
  const structured = readStructuredPreview(input)
  const initial: CanvasQuickPeekState = {
    rowKey: input.rowKey,
    loading: Boolean(input.source),
    fallbackSummary: input.fallbackSummary,
    contextUsagePercent: readCanvasContextUsage(input),
    messages: []
  }
  if (!structured) {
    return initial
  }
  const { target, sessionId, state } = structured
  const messages = state ? journalMessages(state.items) : []
  if (messages.length) {
    return { ...initial, messages }
  }
  const summary = getStructuredAgentSessionStatusFeed(target).getSnapshot().get(sessionId)
  if (summary) {
    const prompt = previewText(summary.latestPrompt)
    const reply = previewText(summary.lastAssistantMessage ?? '')
    if (prompt) {
      messages.push({ id: `${sessionId}:prompt`, role: 'user', text: prompt })
    }
    if (reply) {
      messages.push({ id: `${sessionId}:reply`, role: 'assistant', text: reply })
    }
  }
  return { ...initial, messages }
}

type PeekContent = Pick<
  CanvasQuickPeekState,
  'messages' | 'sessionBrief' | 'contextUsagePercent' | 'error'
>

async function loadContent(
  input: CanvasQuickPeekInput,
  signal: AbortSignal
): Promise<Partial<PeekContent>> {
  const source = input.source
  if (!source) {
    return {}
  }
  const target = canvasRuntimeTarget(input.executionHostId)
  if (!target) {
    return {}
  }
  if (source.kind === 'terminal') {
    const transport = getNativeChatSessionTransport(
      target.kind === 'environment' ? target.environmentId : null
    )
    const result = await transport.readSession(
      source.agent,
      source.sessionId,
      3,
      source.transcriptPath
    )
    return {
      messages:
        'messages' in result && result.messages
          ? result.messages
              .filter((message) => !message.agentId && !message.parentAgentId)
              .flatMap((message) =>
                previewMessage(message.id, message.role, message.blocks, message.timestamp)
              )
              .slice(-3)
          : [],
      contextUsagePercent: null
    }
  }
  const history = await callRuntimeRpc<AgentSessionHistoryResult>(
    target,
    'agentSession.history',
    { sessionId: source.sessionId, direction: 'tail', limit: TAIL_LIMIT },
    {
      signal,
      abortableLocal: true,
      background: true,
      suppressFeatureInteraction: true,
      timeoutMs: 5_000
    }
  )
  if (signal.aborted || history.page.sessionId !== source.sessionId) {
    return {}
  }
  const page = history.page
  const live = readStructuredPreview(input)?.state
  if (live?.epoch && live.epoch !== page.epoch) {
    return {}
  }
  const result = await getChatMarginMemo({
    executionHostId: input.executionHostId,
    sessionId: source.sessionId
  }).catch(() => null)
  const current = readStructuredPreview(input)?.state
  if (signal.aborted || (current?.epoch && current.epoch !== page.epoch)) {
    return {}
  }
  const items = [...page.items, ...(current?.items ?? [])]
  const usage = selectStructuredAgentContextUsage(items, undefined, 0, current?.liveContextUsage)
  const percent = canvasHighContextPercent(usage?.percentage)
  const key = address(input)
  cachedContext.delete(key)
  cachedContext.set(key, {
    epoch: page.epoch,
    through: items.reduce((last, item) => Math.max(last, item.sequence), 0),
    percent,
    observedAt: Date.now()
  })
  const oldest = cachedContext.keys().next().value
  if (cachedContext.size > MAX_PEEKED_CONTEXTS && oldest) {
    cachedContext.delete(oldest)
  }
  const brief =
    result?.clearedInSession !== true &&
    result?.memo?.sessionId === source.sessionId &&
    result.memo.executionHostId === input.executionHostId
      ? result.memo.brief
      : null
  return {
    messages: journalMessages(page.items),
    contextUsagePercent: percent,
    sessionBrief: brief ? { text: brief.text, updatedAt: brief.generatedAt } : null
  }
}

export function createCanvasQuickPeekLoader() {
  type Request = {
    abort: AbortController
    consumers: number
    result: Promise<Partial<PeekContent>>
  }
  const pending = new Map<string, Request>()
  return {
    load(input: CanvasQuickPeekInput, signal?: AbortSignal): Promise<CanvasQuickPeekState | null> {
      if (signal?.aborted) {
        return Promise.resolve(null)
      }
      const initial = getInitialCanvasQuickPeek(input)
      const key = address(input)
      let request = pending.get(key)
      if (!request) {
        const abort = new AbortController()
        const result = loadContent(input, abort.signal).catch(() => ({}))
        request = { abort, consumers: 0, result }
        pending.set(key, request)
      }
      const current = request
      current.consumers++
      return new Promise((resolve) => {
        const finish = (value: CanvasQuickPeekState | null): void => {
          signal?.removeEventListener('abort', cancel)
          current.consumers--
          if (current.consumers === 0) {
            current.abort.abort()
            pending.delete(key)
          }
          resolve(value)
        }
        const cancel = (): void => finish(null)
        signal?.addEventListener('abort', cancel, { once: true })
        void current.result.then((content) => {
          if (!signal?.aborted) {
            finish({
              ...initial,
              ...content,
              messages: content.messages?.length ? content.messages : initial.messages,
              loading: false
            })
          }
        })
      })
    }
  }
}
