import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const USAGE_DASHBOARD_RUNTIME_CAPABILITY = 'usage.dashboard.v1' as const
export const USAGE_DASHBOARD_QUERY_METHOD = 'usageDashboard.query' as const
export const USAGE_DASHBOARD_QUERY_CHANNEL = 'usage-dashboard:query' as const

export const USAGE_DASHBOARD_PROVIDERS = [
  'antigravity',
  'codex',
  'claude',
  'opencode',
  'muse'
] as const

export const UsageDashboardQueryParams = lazyZodSchema(() =>
  z.strictObject({
    range: z.enum(['24h', '7d', '30d', '90d']),
    scope: z.enum(['orca', 'all']),
    provider: z.enum(['all', ...USAGE_DASHBOARD_PROVIDERS]).optional(),
    forceRefresh: z.boolean().optional(),
    nowMs: z
      .number()
      .int()
      .min(0)
      .max(8_640_000_000_000_000 - 86_400_000)
      .optional()
  })
)
