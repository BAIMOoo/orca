import { defineMethod } from '../../core'
import { UsageCallParams } from '../../../../../shared/backend/backend-service-contract'
import { invokeHostUsageAnalytics } from '../../../../usage/host-usage-analytics'
import {
  USAGE_DASHBOARD_QUERY_METHOD,
  UsageDashboardQueryParams
} from '../../../../../shared/usage-dashboard/protocol'

// The host that holds the agent transcripts computes their usage; clients only read it.
export const USAGE_ANALYTICS_METHODS = [
  defineMethod({
    name: 'usage.call',
    permission: 'workspace',
    share: 'not-shared',
    params: UsageCallParams,
    handler: async (params) => invokeHostUsageAnalytics(params)
  }),
  defineMethod({
    name: USAGE_DASHBOARD_QUERY_METHOD,
    permission: 'workspace',
    share: 'not-shared',
    params: UsageDashboardQueryParams,
    handler: async (params) =>
      invokeHostUsageAnalytics({ method: USAGE_DASHBOARD_QUERY_METHOD, params })
  })
]
