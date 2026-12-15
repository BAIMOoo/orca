import { createHash } from 'node:crypto'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import type { NormalizedTokenBreakdown } from '../../shared/usage-dashboard/types'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { ensureNumber } from '../usage/source-input/usage-record-coercion'

const MAX_EVENT_TOKENS = 1_000_000_000
const modelId = lazyZodSchema(() =>
  z
    .string()
    .max(160)
    .regex(/^[a-z0-9][a-z0-9._:/-]*(?:@\d{8})?(?:\[1m\])?(?: \([a-z]+\))?$/i)
)

export const usageEventSchema = lazyZodSchema(() => {
  const tokenCount = z.number().int().min(0).max(MAX_EVENT_TOKENS)
  const hash = z.string().regex(/^[a-f0-9]{64}$/)
  return z.object({
    timestampMs: z.number().int(),
    sessionId: hash,
    key: hash,
    cwd: z.string().max(4096).refine(isAbsolute).nullable(),
    rawModel: modelId.nullable(),
    inheritModel: z.boolean().optional(),
    uncachedInputTokens: tokenCount,
    cacheReadTokens: tokenCount,
    cacheWriteTokens: tokenCount,
    cacheWrite1hTokens: tokenCount,
    outputTokens: tokenCount,
    reasoningTokens: tokenCount,
    contextTokens: z
      .number()
      .int()
      .min(0)
      .max(3 * MAX_EVENT_TOKENS)
  })
})

export const usageModelId = (value: unknown): string | null => {
  const result = modelId.safeParse(typeof value === 'string' ? value.trim() : value)
  return result.success ? result.data : null
}

export type UsageEvent = z.infer<typeof usageEventSchema>

export function usageKey(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export function countTokens(value: unknown): number {
  return Math.min(MAX_EVENT_TOKENS, Math.max(0, Math.trunc(ensureNumber(value))))
}

export function usageCwd(value: unknown): string | null {
  return typeof value === 'string' && value.length <= 4096 && isAbsolute(value) ? value : null
}

export function toUsageEvent(
  source: { timestamp: string; sessionId: string; model: string | null; cwd: string | null },
  eventKey: string,
  counts: Partial<Omit<NormalizedTokenBreakdown, 'totalProcessedTokens'>> & {
    cacheWrite1hTokens?: number
    contextTokens?: number
  }
): UsageEvent | null {
  const timestampMs = Date.parse(source.timestamp)
  if (!Number.isFinite(timestampMs)) {
    return null
  }
  const uncachedInputTokens = countTokens(counts.uncachedInputTokens)
  const cacheReadTokens = countTokens(counts.cacheReadTokens)
  const cacheWriteTokens = countTokens(counts.cacheWriteTokens)
  const outputTokens = countTokens(counts.outputTokens)
  if (uncachedInputTokens + cacheReadTokens + cacheWriteTokens + outputTokens === 0) {
    return null
  }
  return {
    timestampMs,
    sessionId: usageKey(source.sessionId),
    key: usageKey(eventKey),
    cwd: usageCwd(source.cwd),
    rawModel: usageModelId(source.model),
    uncachedInputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    cacheWrite1hTokens: Math.min(cacheWriteTokens, countTokens(counts.cacheWrite1hTokens)),
    outputTokens,
    reasoningTokens: Math.min(outputTokens, countTokens(counts.reasoningTokens)),
    contextTokens: counts.contextTokens ?? uncachedInputTokens + cacheReadTokens + cacheWriteTokens
  }
}
