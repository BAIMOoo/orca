import type {
  AiVaultListResult,
  AiVaultSession
} from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { createAiVaultScopeCwdMatcher } from '../../../../shared/ai-vault/scanning/ai-vault-scope-cwd-match'
import {
  LOCAL_EXECUTION_HOST_ID,
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { MinimalSidebarClosedSession } from './minimal-sidebar-types'

export { deleteTerminalAiVaultRecord } from './minimal-sidebar-vault-delete'

function sessionTimestamp(session: Pick<AiVaultSession, 'updatedAt' | 'modifiedAt'>): number {
  const parsed = Date.parse(session.updatedAt || session.modifiedAt || '')
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

function storedCutoffTimestamp(stored: MinimalSidebarClosedSession): number {
  if (stored.lastActivityAt !== undefined && stored.lastActivityAt > 0) {
    return Math.min(stored.closedAt, stored.lastActivityAt)
  }
  return stored.closedAt
}

export type MinimalSidebarVaultReconcileHostInfo = {
  readonly executionHostId: ExecutionHostId
}

export type MinimalSidebarVaultUnverifiedSession = {
  readonly key: string
  readonly hostId: ExecutionHostId
  readonly scopePath: string
}

export type ReconcileClosedSessionsInput = {
  readonly storedClosedSessions: Readonly<Record<string, MinimalSidebarClosedSession>>
  readonly authoritativeResult: AiVaultListResult & {
    readonly hostInfos?: readonly MinimalSidebarVaultReconcileHostInfo[]
  }
  readonly limit: number
  readonly unlimited?: boolean
  readonly scannedHostIds?: ReadonlySet<ExecutionHostId>
  readonly scannedScopePaths?: readonly string[]
  readonly scannedScopePathsByHost?: ReadonlyMap<ExecutionHostId, readonly string[]>
  readonly cappedHostCutoffByHost?: ReadonlyMap<ExecutionHostId, number>
  readonly cappedHostIds?: ReadonlySet<ExecutionHostId>
  readonly anyBatchHitCap?: boolean
}

/** Merges <=64-path batched AI Vault scans into one result + per-host truncation signals (B6/B7). */
export function mergeBatchedVaultResults(
  results: readonly AiVaultListResult[],
  limit: number
): {
  readonly merged: AiVaultListResult
  readonly cappedHostCutoffByHost: ReadonlyMap<ExecutionHostId, number>
  readonly cappedHostIds: ReadonlySet<ExecutionHostId>
  readonly anyBatchHitCap: boolean
} {
  const sessionsByKey = new Map<string, AiVaultSession>()
  const issues: AiVaultListResult['issues'] = []
  let wslReaderPreparing = false
  let hiddenRowCount = 0
  const cappedHostCutoffByHost = new Map<ExecutionHostId, number>()
  const cappedHostIds = new Set<ExecutionHostId>()
  let anyBatchHitCap = false
  const isUnlimited = !Number.isFinite(limit)

  for (const res of results) {
    if (res.wslReaderPreparing) {
      wslReaderPreparing = true
    }
    hiddenRowCount += res.hiddenRowCount ?? 0
    issues.push(...res.issues)
    const perHost = new Map<ExecutionHostId, { count: number; oldest: number }>()
    const perHostAgent = new Map<string, number>()
    let batchOldest = Number.POSITIVE_INFINITY
    for (const session of res.sessions) {
      const sid = session.structuredSession?.sessionId ?? session.sessionId
      if (sid) {
        const key = `${session.executionHostId}\u0000${sid}`
        if (!sessionsByKey.has(key)) {
          sessionsByKey.set(key, session)
        }
      }
      const ts = sessionTimestamp(session)
      if (ts > 0 && ts < batchOldest) {
        batchOldest = ts
      }
      const current = perHost.get(session.executionHostId) ?? {
        count: 0,
        oldest: Number.POSITIVE_INFINITY
      }
      current.count += 1
      if (ts > 0 && ts < current.oldest) {
        current.oldest = ts
      }
      perHost.set(session.executionHostId, current)
      const agentKey = `${session.executionHostId}\u0000${session.agent}`
      const nextAgentCount = (perHostAgent.get(agentKey) ?? 0) + 1
      perHostAgent.set(agentKey, nextAgentCount)
      if (!isUnlimited && nextAgentCount >= limit) {
        cappedHostIds.add(session.executionHostId)
        anyBatchHitCap = true
      }
    }
    if (isUnlimited) {
      continue
    }
    const batchHitGlobalCap = res.sessions.length + (res.hiddenRowCount ?? 0) >= limit
    if (batchHitGlobalCap) {
      anyBatchHitCap = true
    }
    for (const [hostId, stats] of perHost) {
      if (!batchHitGlobalCap && stats.count < limit && !cappedHostIds.has(hostId)) {
        continue
      }
      cappedHostIds.add(hostId)
      anyBatchHitCap = true
      const cutoff = stats.count >= limit ? stats.oldest : batchOldest
      if (cutoff > 0 && Number.isFinite(cutoff)) {
        cappedHostCutoffByHost.set(
          hostId,
          Math.max(cappedHostCutoffByHost.get(hostId) ?? 0, cutoff)
        )
      }
    }
  }

  return {
    merged: {
      sessions: [...sessionsByKey.values()],
      issues,
      hiddenRowCount,
      scannedAt: results[0]?.scannedAt ?? new Date().toISOString(),
      ...(wslReaderPreparing ? { wslReaderPreparing: true } : {})
    },
    cappedHostCutoffByHost,
    cappedHostIds,
    anyBatchHitCap
  }
}

type ScopeMatcherEntry = {
  readonly scopePath: string
  readonly matches: (cwd: string | null | undefined, filePath?: string) => boolean
}

function compileScopeMatchers(paths: readonly string[]): readonly ScopeMatcherEntry[] {
  return paths
    .filter((scopePath) => scopePath.length > 0)
    .map((scopePath) => ({
      scopePath,
      matches: createAiVaultScopeCwdMatcher([scopePath])
    }))
}

function reconcileClosedSessionsInternal(
  input: ReconcileClosedSessionsInput,
  allowLegacySingleProviderCutoff: boolean
): {
  readonly staleKeys: readonly string[]
  readonly unverifiedOlder: readonly MinimalSidebarVaultUnverifiedSession[]
} {
  const { authoritativeResult } = input
  if (authoritativeResult.cancelled || authoritativeResult.wslReaderPreparing) {
    return { staleKeys: [], unverifiedOlder: [] }
  }

  const failedHosts = new Set<string>()
  for (const issue of authoritativeResult.issues) {
    if (issue.kind === 'notice') {
      continue
    }
    if (issue.executionHostId) {
      failedHosts.add(issue.executionHostId)
    } else {
      return { staleKeys: [], unverifiedOlder: [] }
    }
  }

  const liveVaultKeys = new Set<string>()
  const hostStatsByHost = new Map<
    ExecutionHostId,
    { count: number; timestamps: number[]; providers: Map<string, number> }
  >()
  for (const session of authoritativeResult.sessions) {
    const sid = session.structuredSession?.sessionId ?? session.sessionId
    if (sid) {
      liveVaultKeys.add(`session:${session.executionHostId}\u0000${sid}`)
    }
    if (session.structuredSession?.sessionId && session.sessionId) {
      liveVaultKeys.add(`session:${session.executionHostId}\u0000${session.sessionId}`)
    }
    const stats = hostStatsByHost.get(session.executionHostId) ?? {
      count: 0,
      timestamps: [],
      providers: new Map<string, number>()
    }
    stats.count += 1
    stats.providers.set(session.agent, (stats.providers.get(session.agent) ?? 0) + 1)
    const ts = sessionTimestamp(session)
    if (ts > 0) {
      stats.timestamps.push(ts)
    }
    hostStatsByHost.set(session.executionHostId, stats)
  }

  const explicitHostInfos = authoritativeResult.hostInfos
    ? new Set<ExecutionHostId>([
        LOCAL_EXECUTION_HOST_ID,
        ...authoritativeResult.hostInfos.map((info) => info.executionHostId)
      ])
    : null
  const isHostScannedCleanly = (stored: MinimalSidebarClosedSession): boolean => {
    const hostId = stored.hostId
    if (
      failedHosts.has(hostId) ||
      parseExecutionHostId(stored.physicalHostId ?? hostId)?.kind === 'ssh'
    ) {
      return false
    }
    if (explicitHostInfos) {
      return explicitHostInfos.has(hostId)
    }
    return input.scannedHostIds
      ? input.scannedHostIds.has(hostId)
      : hostId === LOCAL_EXECUTION_HOST_ID || hostStatsByHost.has(hostId)
  }

  const hasScopeFilter =
    input.scannedScopePathsByHost !== undefined || input.scannedScopePaths !== undefined
  const globalScopeMatchers = input.scannedScopePaths
    ? compileScopeMatchers(input.scannedScopePaths)
    : null
  const scopeMatchersByHost = new Map<ExecutionHostId, readonly ScopeMatcherEntry[]>(
    input.scannedScopePathsByHost
      ? [...input.scannedScopePathsByHost].map(([id, paths]) => [id, compileScopeMatchers(paths)])
      : []
  )
  const matchScannedScopePath = (stored: MinimalSidebarClosedSession): string | null => {
    if (!hasScopeFilter) {
      return stored.path || null
    }
    if (!stored.path) {
      return null
    }
    const matchers = input.scannedScopePathsByHost
      ? (scopeMatchersByHost.get(stored.hostId) ?? [])
      : (globalScopeMatchers ?? [])
    return matchers.find((entry) => entry.matches(stored.path, stored.filePath))?.scopePath ?? null
  }

  const isUnlimited = input.unlimited === true || !Number.isFinite(input.limit)
  const totalCountWithHidden =
    authoritativeResult.sessions.length + (authoritativeResult.hiddenRowCount ?? 0)
  const resultHitGlobalCap =
    !isUnlimited && (totalCountWithHidden >= input.limit || input.anyBatchHitCap === true)

  const staleKeys: string[] = []
  const unverifiedOlder: MinimalSidebarVaultUnverifiedSession[] = []
  for (const [key, stored] of Object.entries(input.storedClosedSessions)) {
    const targetHostId = stored.hostId
    const matchedScopePath = isHostScannedCleanly(stored) ? matchScannedScopePath(stored) : null
    if (!isHostScannedCleanly(stored) || (hasScopeFilter && !matchedScopePath)) {
      continue
    }
    if (
      liveVaultKeys.has(key) ||
      (stored.providerSessionId &&
        liveVaultKeys.has(`session:${targetHostId}\u0000${stored.providerSessionId}`))
    ) {
      continue
    }
    const hostStats = hostStatsByHost.get(targetHostId)
    const hostHitCap =
      (hostStats?.count ?? 0) >= input.limit ||
      Boolean(hostStats && [...hostStats.providers.values()].some((c) => c >= input.limit)) ||
      Boolean(input.cappedHostIds?.has(targetHostId)) ||
      Boolean(input.cappedHostCutoffByHost?.has(targetHostId))
    if (isUnlimited || (!resultHitGlobalCap && !hostHitCap)) {
      staleKeys.push(key)
      continue
    }
    // Never prune via cross-provider host cutoff when a finite scan hits limit; defer to unlimited verification (B7).
    const canUseLegacyCutoff =
      allowLegacySingleProviderCutoff &&
      !hasScopeFilter &&
      !input.anyBatchHitCap &&
      !input.cappedHostIds?.size &&
      !input.cappedHostCutoffByHost?.size &&
      totalCountWithHidden === input.limit &&
      hostStats !== undefined &&
      hostStats.providers.size === 1 &&
      (!stored.agent || hostStats.providers.has(stored.agent)) &&
      hostStats.timestamps.length > 0
    if (canUseLegacyCutoff && storedCutoffTimestamp(stored) > Math.min(...hostStats.timestamps)) {
      staleKeys.push(key)
    } else if (matchedScopePath) {
      unverifiedOlder.push({ key, hostId: targetHostId, scopePath: matchedScopePath })
    }
  }
  return { staleKeys, unverifiedOlder }
}

/** Reconciles persisted local `closedSessions` against an authoritative AI Vault scan (N2 + B7). */
export const reconcileClosedSessionsAgainstVault = (
  input: ReconcileClosedSessionsInput
): {
  readonly staleKeys: readonly string[]
  readonly unverifiedOlder: readonly MinimalSidebarVaultUnverifiedSession[]
} => reconcileClosedSessionsInternal(input, false)

export const findExternallyDeletedClosedSessionKeys = (
  input: ReconcileClosedSessionsInput
): readonly string[] => reconcileClosedSessionsInternal(input, true).staleKeys
