import {
  isAiVaultAgent,
  type AiVaultListResult,
  type AiVaultSession
} from '../../../../shared/ai-vault/contracts/ai-vault-types'
import {
  LOCAL_EXECUTION_HOST_ID,
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { MinimalSidebarClosedSession } from './minimal-sidebar-types'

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

/**
 * Reconciles persisted local `closedSessions` against an authoritative AI Vault scan (N2 + B7):
 * - Any unscoped non-notice issue (e.g. remote host discovery error without `executionHostId`) protects all hosts.
 * - Any host with an error issue, direct SSH host, or host missing from `scannedHostIds`/`hostInfos` is never pruned.
 * - For cleanly scanned hosts: `< limit` performs full reconciliation; `>= limit` prunes only missing records
 *   whose timestamp is strictly newer than that host's oldest returned record in the capped window.
 */
export function findExternallyDeletedClosedSessionKeys(input: {
  readonly storedClosedSessions: Readonly<Record<string, MinimalSidebarClosedSession>>
  readonly authoritativeResult: AiVaultListResult & {
    readonly hostInfos?: readonly MinimalSidebarVaultReconcileHostInfo[]
  }
  readonly limit: number
  readonly scannedHostIds?: ReadonlySet<ExecutionHostId>
  readonly cappedHostCutoffByHost?: ReadonlyMap<ExecutionHostId, number>
}): readonly string[] {
  const { authoritativeResult } = input
  if (authoritativeResult.cancelled || authoritativeResult.wslReaderPreparing) {
    return []
  }

  const failedHosts = new Set<string>()
  let hasUnscopedError = false
  for (const issue of authoritativeResult.issues) {
    if (issue.kind === 'notice') {
      continue
    }
    if (issue.executionHostId) {
      failedHosts.add(issue.executionHostId)
    } else {
      hasUnscopedError = true
    }
  }
  if (hasUnscopedError) {
    return []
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
  const isHostScannedCleanly = (hostId: ExecutionHostId): boolean => {
    if (failedHosts.has(hostId)) {
      return false
    }
    if (parseExecutionHostId(hostId)?.kind === 'ssh') {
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

  const totalCountWithHidden =
    authoritativeResult.sessions.length + (authoritativeResult.hiddenRowCount ?? 0)
  const resultHitGlobalCap = totalCountWithHidden >= input.limit

  const stale: string[] = []
  for (const [key, stored] of Object.entries(input.storedClosedSessions)) {
    const targetHostId = stored.hostId
    if (!isHostScannedCleanly(targetHostId)) {
      continue
    }
    const candidateKeys = [key]
    if (stored.providerSessionId) {
      candidateKeys.push(`session:${targetHostId}\u0000${stored.providerSessionId}`)
    }
    if (candidateKeys.some((candidateKey) => liveVaultKeys.has(candidateKey))) {
      continue
    }

    const hostTimestamps = sessionsByHost.get(targetHostId) ?? []
    const hostHitCap =
      hostTimestamps.length >= input.limit || input.cappedHostCutoffByHost?.has(targetHostId)
    if (!resultHitGlobalCap && !hostHitCap) {
      stale.push(key)
      continue
    }

    // Capped scan: only prune when strictly newer than the host/window truncation cutoff (B7).
    const explicitBatchCutoff = input.cappedHostCutoffByHost?.get(targetHostId)
    let cutoff = explicitBatchCutoff ?? 0
    if (hostHitCap && hostTimestamps.length > 0) {
      const hostOldest = Math.min(...hostTimestamps)
      cutoff = Math.max(cutoff, hostOldest)
    } else if (
      resultHitGlobalCap &&
      hostTimestamps.length > 0 &&
      Number.isFinite(globalOldestTimestamp)
    ) {
      cutoff = Math.max(cutoff, globalOldestTimestamp)
    } else if (cutoff <= 0) {
      continue
    }

    if (cutoff > 0 && storedCutoffTimestamp(stored) > cutoff) {
      stale.push(key)
    }
  }
  return stale
}

/**
 * Deletes a non-structured CLI session's persisted AI Vault record.
 * Prefers `providerSessionId` over display `orcaSessionId` when matching Vault records (B5).
 */
export async function deleteTerminalAiVaultRecord(args: {
  readonly sessionId: string
  readonly providerSessionId?: string | null
  readonly hostId: ExecutionHostId
  readonly path: string
  readonly agent?: string
  readonly filePath?: string
  readonly hostPairingRevision?: number
}): Promise<boolean> {
  if (typeof window === 'undefined' || typeof window.api?.aiVault?.deleteSession !== 'function') {
    return true
  }
  let agent = args.agent && isAiVaultAgent(args.agent) ? args.agent : undefined
  let filePath = args.filePath
  let pairingRevision = args.hostPairingRevision
  let vaultSessionId = args.providerSessionId?.trim() || args.sessionId

  if ((!agent || !filePath) && typeof window.api.aiVault.listSessions === 'function') {
    try {
      const listed = await window.api.aiVault.listSessions({
        executionHostScope: args.hostId,
        ...(args.path ? { scopePaths: [args.path], scopeOnly: true } : {}),
        limit: 100
      })
      const preferredId = args.providerSessionId?.trim()
      const match =
        (preferredId
          ? listed.sessions.find((candidate) => candidate.sessionId === preferredId)
          : undefined) ??
        listed.sessions.find((candidate) => candidate.sessionId === args.sessionId)
      if (!match) {
        return true
      }
      agent = match.agent
      filePath = match.filePath
      vaultSessionId = match.sessionId
      pairingRevision = pairingRevision ?? match.hostPairingRevision
    } catch {
      return true
    }
  }
  if (!agent || !filePath) {
    return true
  }
  try {
    const result = await window.api.aiVault.deleteSession({
      agent,
      sessionId: vaultSessionId,
      filePath,
      executionHostId: args.hostId,
      ...(pairingRevision !== undefined
        ? { expectedEnvironmentPairingRevision: pairingRevision }
        : {})
    })
    return result.outcome === 'deleted'
  } catch {
    return false
  }
}
