import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { USAGE_DASHBOARD_PROVIDERS } from './constants'
import type {
  UsageDashboardBlockBucket,
  UsageDashboardBlockWindow,
  UsageDashboardReportBlock
} from './sync-types'
import type { NormalizedTokenBreakdown } from './types'

export const MAX_USAGE_CUT_MS = 8_640_000_000_000_000 - 86_400_000
export const usageScopeSchema = lazyZodSchema(() => z.enum(['orca', 'all']))
export const usageProviderSchema = lazyZodSchema(() => z.enum(USAGE_DASHBOARD_PROVIDERS))
export const usageRangeSchema = lazyZodSchema(() => z.enum(['24h', '7d', '30d', '90d']))
export const usageCoverageSchema = lazyZodSchema(() =>
  z.enum(['complete', 'partial', 'building', 'unavailable'])
)
export const usageCountSchema = lazyZodSchema(() => z.number().int().nonnegative())
export const usageCutSchema = lazyZodSchema(() => usageCountSchema.max(MAX_USAGE_CUT_MS))
export const usageOpaqueSchema = lazyZodSchema(() =>
  z
    .string()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9._-]+$/)
)

export const usageBlockKeySchema = lazyZodSchema(() =>
  z.strictObject({ scope: usageScopeSchema, provider: usageProviderSchema })
)
export const usageBlockVersionSchema = lazyZodSchema(() =>
  usageBlockKeySchema.extend({ version: usageOpaqueSchema })
)

export function uniqueBlockKeys(items: { scope: string; provider: string }[]): boolean {
  return new Set(items.map(({ scope, provider }) => `${scope}:${provider}`)).size === items.length
}

const money = lazyZodSchema(() => z.number().finite().nonnegative().max(Number.MAX_SAFE_INTEGER))
export function isPathSafeUsageModelId(value: string): boolean {
  return !/^[a-z]:\/|\/\/|(?:^|\/)\.\.?\//i.test(value)
}

const modelId = lazyZodSchema(() =>
  z
    .string()
    .min(1)
    .max(160)
    .regex(/^[a-z0-9][a-z0-9._:/-]*(?:@\d{8})?(?:\[1m\])?(?: \([a-z]+\))?$/i)
    .refine(isPathSafeUsageModelId)
)
const boundary = lazyZodSchema(() =>
  z.number().int().min(-8_640_000_000_000_000).max(8_640_000_000_000_000)
)

const summary = lazyZodSchema(() =>
  z.strictObject({
    provider: usageProviderSchema,
    uncachedInputTokens: usageCountSchema,
    cacheReadTokens: usageCountSchema,
    cacheWriteTokens: usageCountSchema,
    outputTokens: usageCountSchema,
    reasoningTokens: usageCountSchema,
    totalProcessedTokens: usageCountSchema,
    costUsd: money,
    cacheSavingsUsd: money,
    sessionCount: usageCountSchema
  })
)
export const usageDashboardBlockWindowSchema = lazyZodSchema(() =>
  z.strictObject({
    startMs: boundary,
    endMs: boundary,
    providerSummary: summary.extend({ hasUnpricedModels: z.boolean() }),
    models: z
      .array(
        summary.extend({
          model: modelId,
          rawModels: z
            .array(modelId)
            .max(512)
            .refine((rows) => new Set(rows).size === rows.length),
          unpriced: z.boolean()
        })
      )
      .max(2048)
      .refine((rows) => new Set(rows.map((row) => row.model)).size === rows.length)
  })
)

export const usageDashboardBlockBucketSchema = lazyZodSchema(() =>
  z.strictObject({
    bucketStartMs: boundary,
    bucketKey: z
      .string()
      .max(24)
      .regex(/^\d{4,6}-\d{2}-\d{2}(?:T\d{2})?$/),
    tokens: usageCountSchema,
    costUsd: money,
    cacheSavingsUsd: money
  })
)

const buckets = (count: number) =>
  z
    .array(usageDashboardBlockBucketSchema)
    .length(count)
    .refine((rows) =>
      rows.every((row, index) => index === 0 || rows[index - 1].bucketStartMs <= row.bucketStartMs)
    )

function validTokens(value: NormalizedTokenBreakdown): boolean {
  return (
    value.reasoningTokens <= value.outputTokens &&
    value.totalProcessedTokens ===
      value.uncachedInputTokens +
        value.cacheReadTokens +
        value.cacheWriteTokens +
        value.outputTokens
  )
}

export function validWindow(
  window: UsageDashboardBlockWindow,
  curve: UsageDashboardBlockBucket[],
  provider: string,
  hourly: boolean
): boolean {
  return (
    validLegacyWindow(window, curve, provider, hourly) &&
    window.models.every(
      (model) => model.sessionCount > 0 && model.sessionCount <= window.providerSummary.sessionCount
    )
  )
}

export function validLegacyWindow(
  window: UsageDashboardBlockWindow,
  curve: UsageDashboardBlockBucket[],
  provider: string,
  hourly: boolean
): boolean {
  const summary = window.providerSummary
  return (
    curve.length > 0 &&
    window.startMs === curve[0].bucketStartMs &&
    window.endMs > curve.at(-1)!.bucketStartMs &&
    summary.provider === provider &&
    validTokens(summary) &&
    window.models.every(
      (model) =>
        model.provider === provider &&
        validTokens(model) &&
        Number.isInteger(model.sessionCount) &&
        model.sessionCount >= 0
    ) &&
    summary.hasUnpricedModels === window.models.some((model) => model.unpriced) &&
    summary.totalProcessedTokens ===
      window.models.reduce((sum, model) => sum + model.totalProcessedTokens, 0) &&
    summary.totalProcessedTokens === curve.reduce((sum, bucket) => sum + bucket.tokens, 0) &&
    curve.every((bucket, index) =>
      hourly
        ? bucket.bucketKey.includes('T') &&
          (index === 0 || bucket.bucketStartMs - curve[index - 1].bucketStartMs === 3_600_000)
        : !bucket.bucketKey.includes('T')
    )
  )
}

export const usageDashboardDiagnosticsSchema = lazyZodSchema(() =>
  z.strictObject({
    zstFilesScanned: usageCountSchema,
    zstFilesSkipped: usageCountSchema,
    corruptFilesSkipped: usageCountSchema,
    scanDurationMs: usageCountSchema
  })
)

export const usageDashboardReportBlockSchema = lazyZodSchema(
  () =>
    usageBlockVersionSchema
      .extend({
        windows: z.strictObject({
          '24h': usageDashboardBlockWindowSchema,
          '7d': usageDashboardBlockWindowSchema,
          '30d': usageDashboardBlockWindowSchema,
          '90d': usageDashboardBlockWindowSchema
        }),
        hours24: buckets(24),
        days90: buckets(90),
        days7: buckets(7).optional(),
        days30: buckets(30).optional(),
        diagnostics: usageDashboardDiagnosticsSchema,
        coverage: usageCoverageSchema,
        degradedReasons: z
          .array(
            z
              .string()
              .max(64)
              .regex(/^[a-z][a-z0-9_-]*$/)
          )
          .max(16)
          .optional()
      })
      .refine((block) => {
        const { windows, provider } = block
        return (
          validWindow(windows['24h'], block.hours24, provider, true) &&
          validWindow(windows['90d'], block.days90, provider, false) &&
          validWindow(windows['7d'], block.days7 ?? block.days90.slice(-7), provider, false) &&
          validWindow(windows['30d'], block.days30 ?? block.days90.slice(-30), provider, false) &&
          windows['7d'].endMs === windows['90d'].endMs &&
          windows['30d'].endMs === windows['90d'].endMs
        )
      }) satisfies z.ZodType<UsageDashboardReportBlock>
)
