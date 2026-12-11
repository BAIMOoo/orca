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
}

/** Merges <=64-path batched AI Vault scans into one result + per-host truncation cutoffs (B6/B7). */
export function mergeBatchedVaultResults(
  results: readonly AiVaultListResult[],
  limit: number
): {
  readonly merged: AiVaultListResult
  readonly cappedHostCutoffByHost: ReadonlyMap<ExecutionHostId, number>
} {
  const sessionsByKey = new Map<string, AiVaultSession>()
  const issues: AiVaultListResult['issues'] = []
  let wslReaderPreparing = false
  let hiddenRowCount = 0
  const cappedHostCutoffByHost = new Map<ExecutionHostId, number>()
  const isUnlimited = !Number.isFinite(limit)

  for (const res of results) {
    if (res.wslReaderPreparing) {
      wslReaderPreparing = true
    }
    hiddenRowCount += res.hiddenRowCount ?? 0
    issues.push(...res.issues)
    const perHostOldest = new Map<ExecutionHostId, { count: number; oldest: number }>()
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
      const current = perHostOldest.get(session.executionHostId)
      if (current) {
        current.count += 1
        if (ts > 0 && ts < current.oldest) {
          current.oldest = ts
        }
      } else {
        perHostOldest.set(session.executionHostId, {
          count: 1,
          oldest: ts > 0 ? ts : Number.POSITIVE_INFINITY
        })
      }
    }
    if (isUnlimited) {
      continue
    }
    const batchHitGlobalCap = res.sessions.length + (res.hiddenRowCount ?? 0) >= limit
    for (const [hostId, stats] of perHostOldest) {
      const cutoff =
        stats.count >= limit
          ? stats.oldest
          : batchHitGlobalCap && Number.isFinite(batchOldest)
            ? batchOldest
            : 0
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
    cappedHostCutoffByHost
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

/**
 * Reconciles persisted local `closedSessions` against an authoritative AI Vault scan (N2 + B7):
 * - Any unscoped non-notice issue protects all hosts; failed hosts, SSH hosts, and unscanned hosts are skipped.
 * - When `scannedScopePaths` / `scannedScopePathsByHost` is provided (all `scopeOnly:true` scans), a stored session
 *   is eligible ONLY if its path falls inside an actually scanned scope path for its host (prevents partial startup wipes).
 * - Untruncated / `unlimited:true` scans prune all missing eligible entries; finite capped scans prune entries strictly
 *   newer than the cutoff and return older missing entries in `unverifiedOlder` for targeted `unlimited:true` verification.
 */
export function reconcileClosedSessionsAgainstVault(input: ReconcileClosedSessionsInput): {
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
  const sessionsByHost = new Map<ExecutionHostId, number[]>()
  let globalOldestTimestamp = Number.POSITIVE_INFINITY
  for (const session of authoritativeResult.sessions) {
    const sid = session.structuredSession?.sessionId ?? session.sessionId
    if (sid) {
      liveVaultKeys.add(`session:${session.executionHostId}\u0000${sid}`)
    }
    const ts = sessionTimestamp(session)
    if (ts > 0) {
      if (ts < globalOldestTimestamp) {
        globalOldestTimestamp = ts
      }
      const list = sessionsByHost.get(session.executionHostId)
      if (list) {
        list.push(ts)
      } else {
        sessionsByHost.set(session.executionHostId, [ts])
      }
    } else if (!sessionsByHost.has(session.executionHostId)) {
      sessionsByHost.set(session.executionHostId, [])
    }
  }

  const explicitHostInfos = authoritativeResult.hostInfos
    ? new Set<ExecutionHostId>([
        LOCAL_EXECUTION_HOST_ID,
        ...authoritativeResult.hostInfos.map((info) => info.executionHostId)
      ])
    : null
  const isHostScannedCleanly = (stored: MinimalSidebarClosedSession): boolean => {
    const hostId = stored.hostId
    if (failedHosts.has(hostId)) {
      return false
    }
    if (parseExecutionHostId(stored.physicalHostId ?? hostId)?.kind === 'ssh') {
      return false
    }
    if (explicitHostInfos) {
      return explicitHostInfos.has(hostId)
    }
    if (input.scannedHostIds) {
      return input.scannedHostIds.has(hostId)
    }
    return hostId === LOCAL_EXECUTION_HOST_ID || sessionsByHost.has(hostId)
  }

  const hasScopeFilter =
    input.scannedScopePathsByHost !== undefined || input.scannedScopePaths !== undefined
  const globalScopeMatchers =
    input.scannedScopePaths !== undefined ? compileScopeMatchers(input.scannedScopePaths) : null
  const scopeMatchersByHost = new Map<ExecutionHostId, readonly ScopeMatcherEntry[]>()
  if (input.scannedScopePathsByHost) {
    for (const [hostId, paths] of input.scannedScopePathsByHost) {
      scopeMatchersByHost.set(hostId, compileScopeMatchers(paths))
    }
  }
  const matchScannedScopePath = (stored: MinimalSidebarClosedSession): string | null => {
    if (!hasScopeFilter) {
      return stored.path || null
    }
    if (!stored.path) {
      return null
    }
    const matchers =
      input.scannedScopePathsByHost !== undefined
        ? (scopeMatchersByHost.get(stored.hostId) ?? [])
        : (globalScopeMatchers ?? [])
    for (const entry of matchers) {
      if (entry.matches(stored.path, stored.filePath)) {
        return entry.scopePath
      }
    }
    return null
  }

  const isUnlimited = input.unlimited === true || !Number.isFinite(input.limit)
  const totalCountWithHidden =
    authoritativeResult.sessions.length + (authoritativeResult.hiddenRowCount ?? 0)
  const resultHitGlobalCap = !isUnlimited && totalCountWithHidden >= input.limit

  const staleKeys: string[] = []
  const unverifiedOlder: MinimalSidebarVaultUnverifiedSession[] = []
  for (const [key, stored] of Object.entries(input.storedClosedSessions)) {
    const targetHostId = stored.hostId
    if (!isHostScannedCleanly(stored)) {
      continue
    }
    const matchedScopePath = matchScannedScopePath(stored)
    if (hasScopeFilter && !matchedScopePath) {
      continue
    }
    const candidateKeys = [key]
    if (stored.providerSessionId) {
      candidateKeys.push(`session:${targetHostId}\u0000${stored.providerSessionId}`)
    }
    if (candidateKeys.some((candidateKey) => liveVaultKeys.has(candidateKey))) {
      continue
    }
    if (isUnlimited) {
      staleKeys.push(key)
      continue
    }

    const hostTimestamps = sessionsByHost.get(targetHostId) ?? []
    const hostHitCap =
      hostTimestamps.length >= input.limit || input.cappedHostCutoffByHost?.has(targetHostId)
    if (!resultHitGlobalCap && !hostHitCap) {
      staleKeys.push(key)
      continue
    }

    const explicitBatchCutoff = input.cappedHostCutoffByHost?.get(targetHostId)
    let cutoff = explicitBatchCutoff ?? 0
    if (hostHitCap && hostTimestamps.length > 0) {
      cutoff = Math.max(cutoff, Math.min(...hostTimestamps))
    } else if (
      resultHitGlobalCap &&
      hostTimestamps.length > 0 &&
      Number.isFinite(globalOldestTimestamp)
    ) {
      cutoff = Math.max(cutoff, globalOldestTimestamp)
    }

    if (cutoff > 0 && storedCutoffTimestamp(stored) > cutoff) {
      staleKeys.push(key)
    } else if (matchedScopePath) {
      unverifiedOlder.push({ key, hostId: targetHostId, scopePath: matchedScopePath })
    }
  }
  return { staleKeys, unverifiedOlder }
}

export function findExternallyDeletedClosedSessionKeys(
  input: ReconcileClosedSessionsInput
): readonly string[] {
  return reconcileClosedSessionsAgainstVault(input).staleKeys
}
