import { z } from 'zod'
import { isAgentSessionId } from '../agent-session/identity/agent-session-id'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const SessionLineageParamsSchema = lazyZodSchema(() =>
  z.object({
    sessionId: z.string().refine(isAgentSessionId, 'Invalid chat session ID'),
    maxDepth: z.number().int().optional(),
    maxNodes: z.number().int().optional()
  })
)
