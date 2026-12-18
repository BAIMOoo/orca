import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  uniqueBlockKeys,
  usageBlockKeySchema,
  usageBlockVersionSchema,
  usageCountSchema,
  usageCoverageSchema,
  usageCutSchema,
  usageDashboardReportBlockSchema,
  usageOpaqueSchema,
  usageProviderSchema,
  usageRangeSchema,
  usageScopeSchema
} from './sync-block-schema'
import type {
  UsageDashboardPublication,
  UsageDashboardSyncReply,
  UsageDashboardSyncRequest
} from './sync-types'

export const USAGE_DASHBOARD_SYNC_V2_CAPABILITY = 'usage.dashboard.sync.v2' as const
export const USAGE_DASHBOARD_SYNC_RPC_METHOD = 'usageDashboard.sync' as const

const pageToken = lazyZodSchema(() =>
  z
    .string()
    .min(1)
    .max(512)
    .regex(/^[a-zA-Z0-9._-]+$/)
)
const unique = (values: string[]) => new Set(values).size === values.length

export const usageDashboardSyncRequestSchema = lazyZodSchema(
  () =>
    z
      .strictObject({
        scopes: z.array(usageScopeSchema).min(1).max(2).refine(unique),
        providers: z.union([
          z.literal('all'),
          z.array(usageProviderSchema).min(1).max(5).refine(unique)
        ]),
        priority: z.strictObject({ scope: usageScopeSchema, range: usageRangeSchema }).optional(),
        known: z
          .strictObject({
            epoch: usageOpaqueSchema,
            revision: usageCountSchema,
            blocks: z.array(usageBlockVersionSchema).max(10).refine(uniqueBlockKeys)
          })
          .optional(),
        action: z.enum(['read', 'validate', 'verify']),
        targetCutMs: usageCutSchema.optional(),
        verifyId: usageOpaqueSchema.optional(),
        pageToken: pageToken.optional()
      })
      .refine(
        (request) => !request.priority || request.scopes.includes(request.priority.scope)
      ) satisfies z.ZodType<UsageDashboardSyncRequest>
)

export const usageDashboardManifestEntrySchema = lazyZodSchema(() =>
  usageBlockVersionSchema.extend({
    status: z.enum(['ready', 'stale', 'building', 'unavailable', 'partial']),
    coverage: usageCoverageSchema,
    observedAtMs: usageCutSchema
  })
)

export const usageDashboardPublicationSchema = lazyZodSchema(
  () =>
    z.strictObject({
      epoch: usageOpaqueSchema,
      revision: usageCountSchema,
      asOfMs: usageCutSchema,
      indexedAtMs: usageCutSchema,
      lastReconciledMs: usageCutSchema,
      zone: z
        .string()
        .min(1)
        .max(128)
        .regex(/^(?:[a-zA-Z0-9_+-]+(?:\/[a-zA-Z0-9_+-]+)*|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/),
      calendarVersion: usageCountSchema,
      pricingVersion: usageCountSchema,
      attributionVersion: usageCountSchema,
      manifest: z.array(usageDashboardManifestEntrySchema).max(10).refine(uniqueBlockKeys)
    }) satisfies z.ZodType<UsageDashboardPublication>
)

export const usageDashboardSyncReplySchema = lazyZodSchema(
  () =>
    usageDashboardPublicationSchema
      .extend({
        schema: z.literal(2),
        state: z.enum(['unchanged', 'patch', 'reset', 'building', 'partial']),
        replace: z.array(usageDashboardReportBlockSchema).max(10).refine(uniqueBlockKeys),
        remove: z.array(usageBlockKeySchema).max(10).refine(uniqueBlockKeys),
        job: z
          .strictObject({
            id: usageOpaqueSchema,
            state: z.enum(['queued', 'running', 'complete', 'partial', 'failed', 'cancelled']),
            retryAfterMs: usageCountSchema.max(86_400_000)
          })
          .optional(),
        nextPage: pageToken.optional()
      })
      .refine(
        (reply) =>
          reply.replace.every(
            (block) =>
              Object.values(block.windows).every(
                (window) => window.startMs <= reply.asOfMs && reply.asOfMs < window.endMs
              ) &&
              reply.manifest.some(
                (entry) =>
                  entry.scope === block.scope &&
                  entry.provider === block.provider &&
                  entry.version === block.version &&
                  entry.coverage === block.coverage
              )
          ) &&
          reply.remove.every(
            (key) =>
              !reply.manifest.some(
                (entry) => entry.scope === key.scope && entry.provider === key.provider
              )
          ) &&
          (reply.state !== 'unchanged' || (!reply.replace.length && !reply.remove.length))
      ) satisfies z.ZodType<UsageDashboardSyncReply>
)

export const UsageDashboardSyncParams = usageDashboardSyncRequestSchema
export const BackendUsageDashboardSyncParams = lazyZodSchema(() =>
  z.strictObject({ request: usageDashboardSyncRequestSchema, caller: z.string().max(512) })
)
export { usageDashboardReportBlockSchema }
