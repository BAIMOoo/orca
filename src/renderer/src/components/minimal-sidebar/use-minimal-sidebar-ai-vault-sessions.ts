import { useEffect, useRef, useState } from 'react'
import {
  AI_VAULT_SCOPE_PATHS_MAX_COUNT,
  type AiVaultListArgs,
  type AiVaultListResult
} from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { mapWithConcurrencyUntilFailure } from '../../../../shared/concurrency/map-with-concurrency'
import {
  LOCAL_EXECUTION_HOST_ID,
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { Worktree } from '../../../../shared/worktree/types'
import { removeMinimalSidebarClosedSessions } from './minimal-sidebar-prefs'
import type { MinimalSidebarRepoIndex } from './minimal-sidebar-devices'
import type {
  MinimalSidebarProjectDescriptor,
  MinimalSidebarWorktreeProjectInfo
} from './minimal-sidebar-project-catalog'
import type {
  MinimalSidebarClosedSession,
  MinimalSidebarDeviceScope
} from './minimal-sidebar-types'
import {
  buildVaultProjectLookup,
  chunkAiVaultScopePaths,
  mapAiVaultResultToClosedSessions,
  mergeBatchedVaultResults,
  reconcileClosedSessionsAgainstVault,
  type MinimalSidebarVaultUnverifiedSession
} from './minimal-sidebar-vault-history'

const AI_VAULT_LIST_LIMIT = 200
const MAX_CONCURRENT_SCOPE_BATCHES = 4
const EMPTY_CLOSED_RECORD: Readonly<Record<string, MinimalSidebarClosedSession>> = {}
const EMPTY_WORKTREES: readonly Worktree[] = []

type AiVaultListFn = (args: AiVaultListArgs) => Promise<AiVaultListResult>

async function verifyOlderClosedSessionsUnlimited(input: {
  readonly unverifiedOlder: readonly MinimalSidebarVaultUnverifiedSession[]
  readonly storedClosedSessions: Readonly<Record<string, MinimalSidebarClosedSession>>
  readonly listSessions: AiVaultListFn
  readonly isCancelled: () => boolean
}): Promise<readonly string[]> {
  const byHost = new Map<
    ExecutionHostId,
    {
      readonly paths: Set<string>
      readonly subset: Record<string, MinimalSidebarClosedSession>
    }
  >()
  for (const candidate of input.unverifiedOlder) {
    const stored = input.storedClosedSessions[candidate.key]
    if (!stored) {
      continue
    }
    let group = byHost.get(candidate.hostId)
    if (!group) {
      group = { paths: new Set(), subset: {} }
      byHost.set(candidate.hostId, group)
    }
    group.paths.add(candidate.scopePath)
    group.subset[candidate.key] = stored
  }

  const confirmedStale: string[] = []
  for (const [hostId, group] of byHost) {
    if (input.isCancelled()) {
      return []
    }
    const hostPaths = [...group.paths]
    const chunks = chunkAiVaultScopePaths(hostPaths, undefined, AI_VAULT_SCOPE_PATHS_MAX_COUNT)
    try {
      const results = await mapWithConcurrencyUntilFailure(
        chunks,
        MAX_CONCURRENT_SCOPE_BATCHES,
        (chunk) =>
          input.isCancelled()
            ? Promise.resolve<AiVaultListResult>({
                sessions: [],
                issues: [],
                scannedAt: '',
                cancelled: true
              })
            : input.listSessions({
                executionHostScope: hostId,
                scopePaths: chunk,
                scopeOnly: true,
                unlimited: true
              })
      )
      if (input.isCancelled() || results.some((entry) => entry.cancelled)) {
        continue
      }
      const { merged } = mergeBatchedVaultResults(results, Number.POSITIVE_INFINITY)
      const reconciled = reconcileClosedSessionsAgainstVault({
        storedClosedSessions: group.subset,
        authoritativeResult: merged,
        limit: Number.POSITIVE_INFINITY,
        unlimited: true,
        scannedHostIds: new Set([hostId]),
        scannedScopePathsByHost: new Map([[hostId, hostPaths]])
      })
      confirmedStale.push(...reconciled.staleKeys)
    } catch {
      // Keep older records intact when verification fails so we never prune on error.
    }
  }
  return confirmedStale
}

/** Lazily loads recent local + remote AI Vault sessions across all <=64-path chunks with scope-safe reconciliation (B6/B7/N2). */
export function useMinimalSidebarAiVaultClosedSessions(input: {
  readonly enabled: boolean
  readonly activeDevice?: MinimalSidebarDeviceScope
  readonly offlineHostIds?: ReadonlySet<ExecutionHostId>
  readonly projects: readonly MinimalSidebarProjectDescriptor[]
  readonly projectInfoByWorktreeIdentity?: ReadonlyMap<string, MinimalSidebarWorktreeProjectInfo>
  readonly excludedWorktreeIdentities?: ReadonlySet<string>
  readonly worktrees?: readonly Worktree[]
  readonly repoIndex?: MinimalSidebarRepoIndex
  readonly deletedSessionKeys: ReadonlySet<string>
  readonly storedClosedSessions?: Readonly<Record<string, MinimalSidebarClosedSession>>
}): {
  readonly vaultSessions: readonly MinimalSidebarClosedSession[]
  readonly reconciledDropKeys: ReadonlySet<string>
} {
  const [vaultSessions, setVaultSessions] = useState<readonly MinimalSidebarClosedSession[]>([])
  const [reconciledDropKeys, setReconciledDropKeys] = useState<ReadonlySet<string>>(() => new Set())
  const storedClosedSessions = input.storedClosedSessions ?? EMPTY_CLOSED_RECORD
  const storedRef = useRef(storedClosedSessions)
  const worktrees = input.worktrees ?? EMPTY_WORKTREES

  useEffect(() => {
    storedRef.current = storedClosedSessions
  }, [storedClosedSessions])

  useEffect(() => {
    if (!input.enabled) {
      return
    }
    if (typeof window === 'undefined' || typeof window.api?.aiVault?.listSessions !== 'function') {
      return
    }
    const { scopePaths, scopePathsByHost } = buildVaultProjectLookup({
      projects: input.projects,
      worktrees,
      repoIndex: input.repoIndex,
      projectInfoByWorktreeIdentity: input.projectInfoByWorktreeIdentity,
      excludedWorktreeIdentities: input.excludedWorktreeIdentities
    })
    const activeDevice = input.activeDevice ?? 'all'
    const preferredPaths = activeDevice !== 'all' ? scopePathsByHost.get(activeDevice) : undefined
    const parsedActive = activeDevice !== 'all' ? parseExecutionHostId(activeDevice) : null
    const useSingleHostScope =
      parsedActive !== null &&
      parsedActive.kind !== 'ssh' &&
      !input.offlineHostIds?.has(parsedActive.id)
    const targetPaths = useSingleHostScope ? (preferredPaths ?? []) : scopePaths
    // Scan every valid <=64-path chunk in bounded concurrency with no artificial 512-path cap (B6).
    const chunks = chunkAiVaultScopePaths(
      targetPaths,
      preferredPaths,
      AI_VAULT_SCOPE_PATHS_MAX_COUNT
    )
    if (chunks.length === 0) {
      return
    }

    const sentPathSet = new Set(chunks.flat())
    const executionHostScope = useSingleHostScope ? parsedActive.id : 'all'
    const scannedHostIds = new Set<ExecutionHostId>()
    const scannedScopePathsByHost = new Map<ExecutionHostId, readonly string[]>()
    const registerScannedHost = (hostId: ExecutionHostId): void => {
      const hostPaths = (scopePathsByHost.get(hostId) ?? []).filter((p) => sentPathSet.has(p))
      if (hostPaths.length > 0) {
        scannedHostIds.add(hostId)
        scannedScopePathsByHost.set(hostId, hostPaths)
      }
    }
    if (useSingleHostScope) {
      registerScannedHost(parsedActive.id)
    } else {
      registerScannedHost(LOCAL_EXECUTION_HOST_ID)
      for (const project of input.projects) {
        const parsed = parseExecutionHostId(project.hostId)
        if (parsed?.kind === 'runtime' && !input.offlineHostIds?.has(project.hostId)) {
          registerScannedHost(project.hostId)
        }
      }
    }

    let cancelled = false
    const listSessions = window.api.aiVault.listSessions
    void mapWithConcurrencyUntilFailure(chunks, MAX_CONCURRENT_SCOPE_BATCHES, (chunk) =>
      cancelled
        ? Promise.resolve<AiVaultListResult>({
            sessions: [],
            issues: [],
            scannedAt: '',
            cancelled: true
          })
        : listSessions({
            executionHostScope,
            scopePaths: chunk,
            scopeOnly: true,
            limit: AI_VAULT_LIST_LIMIT
          })
    )
      .then(async (results) => {
        if (cancelled || results.some((entry) => entry.cancelled)) {
          return
        }
        const { merged, cappedHostCutoffByHost, cappedHostIds, anyBatchHitCap } =
          mergeBatchedVaultResults(results, AI_VAULT_LIST_LIMIT)
        const mapped = mapAiVaultResultToClosedSessions({
          sessions: merged.sessions,
          projects: input.projects,
          worktrees,
          repoIndex: input.repoIndex,
          projectInfoByWorktreeIdentity: input.projectInfoByWorktreeIdentity,
          excludedWorktreeIdentities: input.excludedWorktreeIdentities,
          deletedSessionKeys: input.deletedSessionKeys
        })
        const stage1 = reconcileClosedSessionsAgainstVault({
          storedClosedSessions: storedRef.current,
          authoritativeResult: merged,
          limit: AI_VAULT_LIST_LIMIT,
          scannedHostIds,
          scannedScopePathsByHost,
          cappedHostCutoffByHost,
          cappedHostIds,
          anyBatchHitCap
        })
        const allStaleKeys = [...stage1.staleKeys]
        if (stage1.unverifiedOlder.length > 0) {
          const verifiedOlderStale = await verifyOlderClosedSessionsUnlimited({
            unverifiedOlder: stage1.unverifiedOlder,
            storedClosedSessions: storedRef.current,
            listSessions,
            isCancelled: () => cancelled
          })
          if (cancelled) {
            return
          }
          allStaleKeys.push(...verifiedOlderStale)
        }
        if (allStaleKeys.length > 0) {
          removeMinimalSidebarClosedSessions(allStaleKeys)
          setReconciledDropKeys(new Set(allStaleKeys))
        } else {
          setReconciledDropKeys(new Set())
        }
        setVaultSessions(mapped)
      })
      .catch(() => {
        // Keep retryable on next open or dependency change without locking out future reads (B7).
      })
    return () => {
      cancelled = true
    }
  }, [
    input.activeDevice,
    input.deletedSessionKeys,
    input.enabled,
    input.excludedWorktreeIdentities,
    input.offlineHostIds,
    input.projectInfoByWorktreeIdentity,
    input.projects,
    input.repoIndex,
    worktrees
  ])

  return { vaultSessions, reconciledDropKeys }
}
