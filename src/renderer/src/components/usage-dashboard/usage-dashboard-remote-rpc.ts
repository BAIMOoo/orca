import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { createRuntimeUsageProviderApi } from '@/runtime/usage-analytics/runtime-usage-provider-api'
import {
  USAGE_DASHBOARD_RPC_METHOD,
  type UsageDashboardQueryRequest,
  type UsageDashboardQueryResponse
} from './usage-dashboard-contract'

export type RemoteUsageRpcOptions = {
  readonly background?: boolean
  readonly wake?: boolean
  readonly expectedPairingRevision?: number
  readonly expectedRuntimeId?: string
}

export function callRemoteUsageDashboardRpc(
  environmentId: string,
  request: UsageDashboardQueryRequest,
  timeoutMs: number,
  options?: RemoteUsageRpcOptions
): Promise<UsageDashboardQueryResponse> {
  return callRuntimeRpc<UsageDashboardQueryResponse>(
    { kind: 'environment', environmentId },
    USAGE_DASHBOARD_RPC_METHOD,
    request,
    {
      timeoutMs,
      ...(options?.background !== undefined ? { background: options.background } : {}),
      ...(options?.wake !== undefined ? { wake: options.wake } : {}),
      ...(options?.expectedPairingRevision !== undefined
        ? { expectedEnvironmentPairingRevision: options.expectedPairingRevision }
        : {}),
      ...(options?.expectedRuntimeId !== undefined
        ? { expectedEnvironmentRuntimeId: options.expectedRuntimeId }
        : {})
    }
  )
}

export function createRemoteLegacyProviderApiFactory(
  environmentId: string,
  options?: RemoteUsageRpcOptions
) {
  if (!options) {
    return undefined
  }
  const target = { kind: 'environment' as const, environmentId }
  return <Key extends 'claudeUsage' | 'codexUsage' | 'openCodeUsage' | 'museUsage'>(key: Key) =>
    createRuntimeUsageProviderApi(
      (method, params, rpcTimeoutMs) =>
        callRuntimeRpc(target, method, params, {
          timeoutMs: rpcTimeoutMs,
          background: options.background,
          wake: options.wake,
          expectedEnvironmentPairingRevision: options.expectedPairingRevision,
          expectedEnvironmentRuntimeId: options.expectedRuntimeId
        }),
      key
    )
}
