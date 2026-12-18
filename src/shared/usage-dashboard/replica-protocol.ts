import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  usageDashboardBlockBucketSchema,
  usageDashboardBlockWindowSchema,
  usageDashboardReportBlockSchema,
  usageCoverageSchema,
  usageCutSchema,
  usageOpaqueSchema,
  usageProviderSchema,
  usageRangeSchema,
  usageScopeSchema,
  validLegacyWindow,
  validWindow
} from './sync-block-schema'
import { usageDashboardPublicationSchema } from './sync-protocol'
import type { UsageDashboardReplica, UsageDashboardReplicaHostBinding } from './replica-types'

export const usageDashboardReplicaHostBindingSchema = lazyZodSchema(
  () =>
    z.strictObject({
      profileId: usageOpaqueSchema,
      tenantKey: usageOpaqueSchema,
      hostIdentity: usageOpaqueSchema,
      pairingEpoch: usageOpaqueSchema,
      authEpoch: usageOpaqueSchema
    }) satisfies z.ZodType<UsageDashboardReplicaHostBinding>
)

const times = { observedAtMs: usageCutSchema, verifiedAtMs: usageCutSchema }
const rangeBuckets = { '24h': 24, '7d': 7, '30d': 30, '90d': 90 }

export const usageDashboardReplicaSchema = lazyZodSchema(
  () =>
    z.union([
      z
        .strictObject({
          kind: z.literal('v2'),
          ...times,
          block: usageDashboardReportBlockSchema,
          publication: usageDashboardPublicationSchema.omit({ manifest: true }),
          status: z.enum(['ready', 'stale', 'building', 'unavailable', 'partial'])
        })
        .refine(({ block, publication }) =>
          Object.values(block.windows).every(
            ({ startMs, endMs }) => startMs <= publication.asOfMs && publication.asOfMs < endMs
          )
        ),
      z
        .strictObject({
          kind: z.enum(['v1', 'legacy']),
          ...times,
          scope: usageScopeSchema,
          provider: usageProviderSchema,
          range: usageRangeSchema,
          window: usageDashboardBlockWindowSchema,
          buckets: z.array(usageDashboardBlockBucketSchema).max(90),
          coverage: usageCoverageSchema,
          asOfMs: usageCutSchema
        })
        .refine(
          ({ kind, window, buckets, provider, range, asOfMs }) =>
            window.startMs <= asOfMs &&
            asOfMs < window.endMs &&
            buckets.length === rangeBuckets[range] &&
            buckets.every(
              (bucket, index) =>
                index === 0 || bucket.bucketStartMs >= buckets[index - 1].bucketStartMs
            ) &&
            (kind === 'legacy' ? validLegacyWindow : validWindow)(
              window,
              buckets,
              provider,
              range === '24h'
            )
        )
    ]) satisfies z.ZodType<UsageDashboardReplica>
)

export const usageDashboardReadReplicasSchema = lazyZodSchema(() =>
  z.strictObject({ binding: usageDashboardReplicaHostBindingSchema })
)
export const usageDashboardWriteReplicaSchema = lazyZodSchema(() =>
  z.strictObject({
    binding: usageDashboardReplicaHostBindingSchema,
    replica: usageDashboardReplicaSchema
  })
)
export const usageDashboardEvictReplicaHostSchema = lazyZodSchema(() =>
  usageDashboardReplicaHostBindingSchema.pick({ profileId: true, hostIdentity: true })
)
export const usageDashboardClearReplicaCacheSchema = lazyZodSchema(() =>
  z.strictObject({ profileId: usageOpaqueSchema })
)
export const usageDashboardLocalAdmissionSchema = lazyZodSchema(() =>
  z.strictObject({ target: z.literal('local'), admitted: z.boolean() })
)
export const usageDashboardReplicaAdmissionSchema = lazyZodSchema(() =>
  z.strictObject({
    target: z.literal('replica'),
    admitted: z.boolean(),
    binding: usageDashboardReplicaHostBindingSchema
  })
)
export const usageDashboardSetAllScopeAdmittedSchema = lazyZodSchema(() =>
  z.union([usageDashboardLocalAdmissionSchema, usageDashboardReplicaAdmissionSchema])
)
