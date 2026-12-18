import { USAGE_DASHBOARD_PROVIDERS } from '../../../../../shared/usage-dashboard/constants'
import type { PublicKnownRuntimeEnvironment } from '../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { RuntimeEnvironmentStatus } from '../../../../../shared/remote-runtime/host-status/runtime-host-status'
import type { RuntimeStatus } from '../../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import type { UsageDashboardReplica } from '../../../../../shared/usage-dashboard/replica-types'
import type {
  UsageDashboardBlockBucket,
  UsageDashboardManifestEntry,
  UsageDashboardReportBlock,
  UsageDashboardSyncReply
} from '../../../../../shared/usage-dashboard/sync-types'
import type {
  UsageDashboardProviderId,
  UsageDashboardScope
} from '../../../../../shared/usage-dashboard/types'
import { HOUR_MS, formatLocalDayKey, formatLocalHourKey } from '../usage-dashboard-buckets'

export const FIXED_TEST_NOW_MS = new Date(2026, 11, 15, 15, 30, 0, 0).getTime()

export function makeVerifiedRemoteEnv(
  id: string,
  name: string,
  options?: { readonly pairingRevision?: number; readonly fingerprint?: string }
): PublicKnownRuntimeEnvironment {
  return {
    id,
    name,
    createdAt: 1,
    updatedAt: 1,
    pairingRevision: options?.pairingRevision ?? 1,
    lastUsedAt: null,
    runtimeId: `rt-${id}`,
    hostKeyFingerprint: options?.fingerprint ?? `aabbccddeeff001122334455667788${id.slice(-2)}`,
    endpoints: [
      { id: `ws-${id}`, kind: 'websocket', label: 'WebSocket', endpoint: 'wss://example.test' }
    ],
    preferredEndpointId: `ws-${id}`
  }
}

export function makeVerifiedRuntimeStatus(
  envId: string,
  pairingRevision = 1
): RuntimeEnvironmentStatus {
  const status: RuntimeStatus = {
    runtimeId: `rt-${envId}`,
    rendererGraphEpoch: 1,
    graphStatus: 'ready',
    authoritativeWindowId: 1,
    liveTabCount: 0,
    liveLeafCount: 0
  }
  return {
    checkedAt: 1,
    status,
    snapshot: {
      environmentId: envId,
      pairingRevision,
      sequence: 1,
      checkedAt: 1,
      status,
      verification: 'verified',
      transport: 'ready'
    }
  }
}

function makeHourlyBuckets(
  asOfMs: number,
  tokens: number,
  costUsd: number
): UsageDashboardBlockBucket[] {
  const dt = new Date(asOfMs)
  const endHourStart =
    asOfMs - ((dt.getMinutes() * 60 + dt.getSeconds()) * 1000 + dt.getMilliseconds())
  const buckets: UsageDashboardBlockBucket[] = []
  for (let offset = 23; offset >= 0; offset -= 1) {
    const startMs = endHourStart - offset * HOUR_MS
    const isLast = offset === 0
    buckets.push({
      bucketStartMs: startMs,
      bucketKey: formatLocalHourKey(new Date(startMs)),
      tokens: isLast ? tokens : 0,
      costUsd: isLast ? costUsd : 0,
      cacheSavingsUsd: isLast ? costUsd * 0.2 : 0
    })
  }
  return buckets
}

function makeDailyBuckets(
  asOfMs: number,
  dayCount: number,
  tokens: number,
  costUsd: number
): UsageDashboardBlockBucket[] {
  const now = new Date(asOfMs)
  const endDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0)
  const buckets: UsageDashboardBlockBucket[] = []
  for (let offset = dayCount - 1; offset >= 0; offset -= 1) {
    const day = new Date(endDay.getFullYear(), endDay.getMonth(), endDay.getDate() - offset)
    const isLast = offset === 0
    buckets.push({
      bucketStartMs: day.getTime(),
      bucketKey: formatLocalDayKey(day),
      tokens: isLast ? tokens : 0,
      costUsd: isLast ? costUsd : 0,
      cacheSavingsUsd: isLast ? costUsd * 0.2 : 0
    })
  }
  return buckets
}

export function makeReportBlock(input: {
  readonly scope: UsageDashboardScope
  readonly provider: UsageDashboardProviderId
  readonly version: string
  readonly baseTokens: number
  readonly baseCostUsd?: number
  readonly asOfMs?: number
  readonly extraModelCount?: number
}): UsageDashboardReportBlock {
  const asOfMs = input.asOfMs ?? FIXED_TEST_NOW_MS
  const baseCost = input.baseCostUsd ?? 10
  const extraCount = input.extraModelCount ?? 0

  const makeWin = (
    buckets: UsageDashboardBlockBucket[],
    mult: number,
    hourly: boolean
  ): UsageDashboardReportBlock['windows']['24h'] => {
    const totalTokens = input.baseTokens * mult
    const totalCost = baseCost * mult
    const savings = totalCost * 0.2
    const models =
      totalTokens > 0
        ? Array.from({ length: 1 + extraCount }, (_, idx) => {
            const share = idx === 0 ? totalTokens - extraCount * 100 : 100
            const modelName =
              idx === 0 ? `${input.provider}-main-model` : `${input.provider}-m-${idx}`
            return {
              provider: input.provider,
              model: modelName,
              rawModels: [modelName],
              sessionCount: 2,
              uncachedInputTokens: share,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              outputTokens: 0,
              reasoningTokens: 0,
              totalProcessedTokens: share,
              costUsd: idx === 0 ? totalCost : 0,
              cacheSavingsUsd: idx === 0 ? savings : 0,
              unpriced: false
            }
          })
        : []
    const lastStart = buckets.at(-1)!.bucketStartMs
    const endMs = Math.max(lastStart + (hourly ? HOUR_MS : 86_400_000), asOfMs + 1)
    const providerSummary = {
      provider: input.provider,
      sessionCount: totalTokens > 0 ? 2 : 0,
      uncachedInputTokens: totalTokens,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      totalProcessedTokens: totalTokens,
      costUsd: totalCost,
      cacheSavingsUsd: savings,
      hasUnpricedModels: false
    }
    return { startMs: buckets[0].bucketStartMs, endMs, providerSummary, models }
  }

  const hours24 = makeHourlyBuckets(asOfMs, input.baseTokens, baseCost)
  const days7 = makeDailyBuckets(asOfMs, 7, input.baseTokens * 2, baseCost * 2)
  const days30 = makeDailyBuckets(asOfMs, 30, input.baseTokens * 3, baseCost * 3)
  const days90 = makeDailyBuckets(asOfMs, 90, input.baseTokens * 4, baseCost * 4)

  return {
    scope: input.scope,
    provider: input.provider,
    version: input.version,
    windows: {
      '24h': makeWin(hours24, 1, true),
      '7d': makeWin(days7, 2, false),
      '30d': makeWin(days30, 3, false),
      '90d': makeWin(days90, 4, false)
    },
    hours24,
    days7,
    days30,
    days90,
    diagnostics: {
      zstFilesScanned: 0,
      zstFilesSkipped: 0,
      corruptFilesSkipped: 0,
      scanDurationMs: 1
    },
    coverage: 'complete'
  }
}

export function makeV2SyncReply(input: {
  readonly epoch: string
  readonly revision: number
  readonly blocks: readonly UsageDashboardReportBlock[]
  readonly state?: UsageDashboardSyncReply['state']
  readonly asOfMs?: number
  readonly replace?: readonly UsageDashboardReportBlock[]
  readonly remove?: UsageDashboardSyncReply['remove']
  readonly job?: UsageDashboardSyncReply['job']
  readonly nextPage?: string
}): UsageDashboardSyncReply {
  const asOfMs = input.asOfMs ?? FIXED_TEST_NOW_MS
  const manifest: UsageDashboardManifestEntry[] = input.blocks.map((block) => ({
    scope: block.scope,
    provider: block.provider,
    version: block.version,
    status: 'ready',
    coverage: block.coverage,
    observedAtMs: asOfMs
  }))
  return {
    schema: 2,
    epoch: input.epoch,
    revision: input.revision,
    asOfMs,
    indexedAtMs: asOfMs,
    lastReconciledMs: asOfMs,
    zone: 'UTC',
    calendarVersion: 1,
    pricingVersion: 1,
    attributionVersion: 1,
    state: input.state ?? 'reset',
    manifest,
    replace: [...(input.replace ?? input.blocks)],
    remove: input.remove ?? [],
    ...(input.job ? { job: input.job } : {}),
    ...(input.nextPage ? { nextPage: input.nextPage } : {})
  }
}

export function makeHostBlocksForScopes(input: {
  readonly scopes: readonly UsageDashboardScope[]
  readonly baseTokensPerProvider: number
  readonly versionPrefix: string
  readonly asOfMs?: number
  readonly extraModelCount?: number
}): UsageDashboardReportBlock[] {
  const out: UsageDashboardReportBlock[] = []
  for (const scope of input.scopes) {
    const scopeMult = scope === 'all' ? 2 : 1
    for (const provider of USAGE_DASHBOARD_PROVIDERS) {
      out.push(
        makeReportBlock({
          scope,
          provider,
          version: `${input.versionPrefix}-${scope}-${provider}`,
          baseTokens: input.baseTokensPerProvider * scopeMult,
          baseCostUsd: 5 * scopeMult,
          asOfMs: input.asOfMs,
          extraModelCount: input.extraModelCount
        })
      )
    }
  }
  return out
}

export function makeV2ReplicasFromBlocks(
  epoch: string,
  revision: number,
  blocks: readonly UsageDashboardReportBlock[],
  asOfMs = FIXED_TEST_NOW_MS
): UsageDashboardReplica[] {
  const pub = {
    epoch,
    revision,
    asOfMs,
    indexedAtMs: asOfMs,
    lastReconciledMs: asOfMs,
    zone: 'UTC',
    calendarVersion: 1,
    pricingVersion: 1,
    attributionVersion: 1
  }
  return blocks.map((block) => ({
    kind: 'v2',
    block,
    publication: pub,
    status: 'ready',
    observedAtMs: asOfMs,
    verifiedAtMs: asOfMs
  }))
}
