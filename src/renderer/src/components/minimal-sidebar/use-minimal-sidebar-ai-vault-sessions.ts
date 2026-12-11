import { useEffect, useRef, useState } from 'react'
import { AI_VAULT_SCOPE_PATHS_MAX_COUNT } from '../../../../shared/ai-vault/contracts/ai-vault-types'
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
  findExternallyDeletedClosedSessionKeys,
  mapAiVaultResultToClosedSessions,
  mergeBatchedVaultResults
} from './minimal-sidebar-vault-history'

const AI_VAULT_LIST_LIMIT = 200
const MAX_SCOPE_BATCHES = 8
const EMPTY_CLOSED_RECORD: Readonly<Record<string, MinimalSidebarClosedSession>> = {}
const EMPTY_WORKTREES: readonly Worktree[] = []

/** Lazily loads recent local + remote AI Vault sessions in <=64-path chunks with safe reconciliation (B6/B7/N2). */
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
    const chunks = chunkAiVaultScopePaths(
      targetPaths,
      preferredPaths,
      AI_VAULT_SCOPE_PATHS_MAX_COUNT
    ).slice(0, MAX_SCOPE_BATCHES)
    if (chunks.length === 0) {
      return
    }

    const executionHostScope = useSingleHostScope ? parsedActive.id : 'all'
    const scannedHostIds = new Set<ExecutionHostId>()
    if (useSingleHostScope) {
      scannedHostIds.add(parsedActive.id)
    } else {
      scannedHostIds.add(LOCAL_EXECUTION_HOST_ID)
      for (const project of input.projects) {
        const parsed = parseExecutionHostId(project.hostId)
        if (parsed?.kind === 'runtime' && !input.offlineHostIds?.has(project.hostId)) {
          scannedHostIds.add(project.hostId)
        }
      }
    }

    let cancelled = false
    const listSessions = window.api.aiVault.listSessions
    void Promise.all(
      chunks.map((chunk) =>
        listSessions({
          executionHostScope,
          scopePaths: chunk,
          scopeOnly: true,
          limit: AI_VAULT_LIST_LIMIT
        })
      )
    )
      .then((results) => {
        if (cancelled || results.some((entry) => entry.cancelled)) {
          return
        }
        const { merged, cappedHostCutoffByHost } = mergeBatchedVaultResults(
          results,
          AI_VAULT_LIST_LIMIT
        )
        const mapped = mapAiVaultResultToClosedSessions({
          sessions: merged.sessions,
          projects: input.projects,
          worktrees,
          repoIndex: input.repoIndex,
          projectInfoByWorktreeIdentity: input.projectInfoByWorktreeIdentity,
          excludedWorktreeIdentities: input.excludedWorktreeIdentities,
          deletedSessionKeys: input.deletedSessionKeys
        })
        const coveredAllPaths =
          targetPaths.length <= MAX_SCOPE_BATCHES * AI_VAULT_SCOPE_PATHS_MAX_COUNT
        const staleKeys = coveredAllPaths
          ? findExternallyDeletedClosedSessionKeys({
              storedClosedSessions: storedRef.current,
              authoritativeResult: merged,
              limit: AI_VAULT_LIST_LIMIT,
              scannedHostIds,
              cappedHostCutoffByHost
            })
          : []
        if (staleKeys.length > 0) {
          removeMinimalSidebarClosedSessions(staleKeys)
          setReconciledDropKeys(new Set(staleKeys))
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
