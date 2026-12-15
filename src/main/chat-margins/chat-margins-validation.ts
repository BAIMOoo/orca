import { z } from 'zod'
import { isAgentSessionId } from '../../shared/agent-session/identity/agent-session-id'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'

export const memoAddress = lazyZodSchema(() =>
  z.object({
    executionHostId: z
      .string()
      .max(512)
      .transform((value) => value.trim() || 'local'),
    sessionId: z.string().refine(isAgentSessionId, 'Invalid chat session ID')
  })
)

export function addressOf(input: z.input<typeof memoAddress>) {
  const address = memoAddress.parse(input)
  const { executionHostId } = address
  if (!/^[\w.!~*'()%:-]+$/.test(executionHostId)) {
    throw new Error('Invalid execution host ID')
  }
  return { ...address, storageKey: `${executionHostId}:${address.sessionId}` }
}

const timestamp = lazyZodSchema(() => z.number().nonnegative())
const brief = lazyZodSchema(() =>
  z.object({
    text: z.string().max(1024),
    generatedAt: timestamp,
    agentId: z.string().min(1).max(128),
    model: z.string().max(256).nullable(),
    sourceMessageCount: z.number().int().nonnegative()
  })
)
const notes = lazyZodSchema(() =>
  z
    .array(
      z.object({
        id: z.string().min(1).max(128),
        text: z.string().max(16_384),
        createdAt: timestamp,
        updatedAt: timestamp
      })
    )
    .max(2_000)
)

export const saveMemoRequest = lazyZodSchema(() =>
  memoAddress.extend({
    brief: brief.nullable().optional(),
    notes: notes.optional()
  })
)

export const getMemoRequest = lazyZodSchema(() =>
  memoAddress.extend({
    clearedFromSessionId: memoAddress.shape.sessionId.nullish()
  })
)

export const generateBriefRequest = lazyZodSchema(() =>
  memoAddress.extend({
    agentId: brief.shape.agentId.optional(),
    model: brief.shape.model.optional(),
    language: z.enum(['zh', 'en', 'auto']).optional(),
    fallbackTranscript: z
      .array(
        z.object({
          role: z.enum(['user', 'assistant']),
          text: z.string()
        })
      )
      .optional()
  })
)

const record = lazyZodSchema(() =>
  saveMemoRequest.required().extend({
    schemaVersion: z.literal(1),
    storageKey: z.string(),
    updatedAt: timestamp
  })
)

export const memoRow = lazyZodSchema(() =>
  z.object({
    memo: record,
    clearAt: timestamp.nullable(),
    clearBoundaryId: z.string().max(1024).nullable().optional(),
    briefBoundaryId: z.string().max(1024).nullable().optional(),
    briefAnchorSequence: z.number().int().nonnegative().nullable().optional(),
    briefAnchorEpoch: z.string().max(1024).nullable().optional(),
    preClearMemo: record.nullable()
  })
)
