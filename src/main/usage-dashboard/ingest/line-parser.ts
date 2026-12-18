import { basename } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import {
  record,
  type JsonRecord
} from '../../../shared/agent-hook-listener/providers/codex/codex-rollout-jsonl-format'
import { parseCodexUsageRecord } from '../../codex-usage/codex-usage-record-parser'
import { parseClaudeUsageRecord } from '../../claude-usage/transcript-record-parser'
import { buildClaudeUsageDedupeKey } from '../../claude-usage/claude-usage-dedupe-key'
import { parseMuseUsageLine } from '../../muse-usage/muse-usage-record-parser'
import {
  countTokens,
  toUsageEvent,
  usageCwd,
  usageModelId,
  type UsageEvent
} from '../usage-dashboard-event'
import type { DiscoveredSourceFile } from './source-discovery'

export const lineStateSchema = lazyZodSchema(() => {
  const nullable = z.string().nullable()
  const codexState = z.object({
    sessionId: z.string(),
    sessionCwd: nullable,
    currentCwd: nullable,
    currentModel: nullable,
    currentTurnId: nullable.optional(),
    totalOnlyBaselinePending: z.boolean().optional(),
    previousTotals: z
      .object({
        inputTokens: z.number(),
        cachedInputTokens: z.number(),
        outputTokens: z.number(),
        reasoningOutputTokens: z.number(),
        totalTokens: z.number()
      })
      .nullable()
  })
  return z.discriminatedUnion('provider', [
    z.object({ provider: z.literal('codex'), context: codexState }),
    z.object({ provider: z.literal('claude') }),
    z.object({ provider: z.literal('antigravity'), context: z.object({ currentModel: nullable }) }),
    z.object({
      provider: z.literal('muse'),
      context: z.object({ sessionId: z.string(), cwd: nullable, currentModel: nullable })
    })
  ])
})
export type LineState = z.infer<typeof lineStateSchema>

export function initialLineState(source: DiscoveredSourceFile): LineState {
  switch (source.provider) {
    case 'codex':
      return {
        provider: 'codex',
        context: {
          sessionId: basename(source.path, '.jsonl'),
          sessionCwd: null,
          currentCwd: null,
          currentModel: null,
          previousTotals: null
        }
      }
    case 'claude':
      return { provider: 'claude' }
    case 'antigravity':
      return { provider: 'antigravity', context: { currentModel: null } }
    case 'muse':
      return {
        provider: 'muse',
        context: { sessionId: source.sessionId ?? '', cwd: null, currentModel: null }
      }
    case 'opencode':
      throw new Error('Unsupported JSONL provider')
  }
}

function claudeEvent(row: JsonRecord, line: string, path: string): UsageEvent | null {
  if (row.type !== 'assistant') {
    return null
  }
  const message = record(row.message)
  if (!message) {
    return null
  }
  const usage = parseClaudeUsageRecord(
    typeof row.sessionId === 'string'
      ? line
      : JSON.stringify({
          type: row.type,
          sessionId: basename(path, '.jsonl'),
          timestamp: row.timestamp,
          cwd: row.cwd,
          message: { model: message.model, usage: message.usage }
        })
  )
  if (!usage) {
    return null
  }
  const id = (value: unknown) => (typeof value === 'string' ? value : null)
  const key =
    buildClaudeUsageDedupeKey({
      uuid: id(row.uuid),
      requestId: id(row.requestId),
      message: { id: id(message.id) }
    }) ?? JSON.stringify([usage.sessionId, usage.timestamp, usage.model])
  return toUsageEvent(usage, key, {
    uncachedInputTokens: usage.inputTokens,
    cacheReadTokens: usage.cacheReadTokens,
    cacheWriteTokens: usage.cacheWriteTokens,
    cacheWrite1hTokens: usage.cacheWrite1hTokens,
    outputTokens: usage.outputTokens
  })
}

function agyEvent(
  row: JsonRecord,
  state: Extract<LineState, { provider: 'antigravity' }>['context'],
  sessionId: string,
  inherited: string | null
) {
  const model = usageModelId(row.model)
  state.currentModel = model ?? state.currentModel
  if (typeof row.created_at !== 'string') {
    return null
  }
  const uncachedInputTokens = countTokens(row.input_tokens)
  const cacheReadTokens = countTokens(row.cache_read_tokens)
  const outputTokens = countTokens(row.output_tokens)
  const key = Number.isSafeInteger(row.step_index)
    ? String(row.step_index)
    : JSON.stringify([row.created_at, uncachedInputTokens, cacheReadTokens, outputTokens])
  const inheritModel = row.source === 'SYSTEM' && row.type === 'CHECKPOINT'
  const event = toUsageEvent(
    {
      sessionId,
      timestamp: row.created_at,
      model: model ?? (inheritModel ? (state.currentModel ?? inherited) : null),
      cwd: null
    },
    JSON.stringify([sessionId, key]),
    { uncachedInputTokens, cacheReadTokens, outputTokens }
  )
  return event && { ...event, inheritModel }
}

export function parseLine(
  source: DiscoveredSourceFile,
  state: LineState,
  line: string,
  inherited: string | null
): UsageEvent[] {
  const row = record(JSON.parse(line))
  if (!row) {
    throw new Error('Invalid usage record')
  }
  let event: UsageEvent | null
  switch (state.provider) {
    case 'codex': {
      if (row.type !== 'session_meta' && row.type !== 'turn_context' && row.type !== 'event_msg') {
        return []
      }
      const usage = parseCodexUsageRecord(line, state.context)
      if (!usage) {
        return []
      }
      const input = countTokens(usage.inputTokens)
      const cached = countTokens(usage.cachedInputTokens)
      event = toUsageEvent(usage, usage.eventKey, {
        uncachedInputTokens: Math.max(input - cached, 0),
        cacheReadTokens: cached,
        outputTokens: usage.outputTokens,
        reasoningTokens: usage.reasoningOutputTokens,
        contextTokens: countTokens(usage.longContextInputTokens)
      })
      break
    }
    case 'claude':
      event = claudeEvent(row, line, source.path)
      break
    case 'antigravity':
      event = agyEvent(row, state.context, source.sessionId ?? '', inherited)
      break
    case 'muse':
      return parseMuseUsageLine(line, state.context).flatMap((usage) => {
        const parsed = toUsageEvent(usage, usage.eventKey, {
          uncachedInputTokens: usage.inputTokens - usage.cachedInputTokens,
          cacheReadTokens: usage.cachedInputTokens,
          outputTokens: usage.outputTokens,
          reasoningTokens: usage.reasoningOutputTokens
        })
        return parsed ? [{ ...parsed, cwd: parsed.cwd ?? inherited }] : []
      })
  }
  return event ? [event] : []
}

export function dependencyValue(state: LineState): string | null {
  if (state.provider === 'antigravity') {
    return state.context.currentModel
  }
  if (state.provider === 'muse') {
    return usageCwd(state.context.cwd)
  }
  return null
}
