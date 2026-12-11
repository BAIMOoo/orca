import { useEffect, useMemo, useRef, useState } from 'react'
import { boundedAiVaultScopeArgs } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../shared/worktree/types'
import {
  recordMinimalSidebarClosedSessions,
  removeMinimalSidebarClosedSessions
} from './minimal-sidebar-prefs'
import type { MinimalSidebarRepoIndex } from './minimal-sidebar-devices'
import type { MinimalSidebarProjectDescriptor } from './minimal-sidebar-project-catalog'
import type { MinimalSidebarClosedSession, MinimalSidebarRow } from './minimal-sidebar-types'
import {
  buildVaultProjectLookup,
  findExternallyDeletedClosedSessionKeys,
  mapAiVaultResultToClosedSessions
} from './minimal-sidebar-vault-history'

export {
  buildVaultProjectLookup,
  findExternallyDeletedClosedSessionKeys,
  mapAiVaultResultToClosedSessions
} from './minimal-sidebar-vault-history'

const AI_VAULT_LIST_LIMIT = 200
const EMPTY_CLOSED_RECORD: Readonly<Record<string, MinimalSidebarClosedSession>> = {}
const EMPTY_WORKTREES: readonly Worktree[] = []

export function useMinimalSidebarMergedClosedSessions(input: {
  readonly sessionRows: readonly MinimalSidebarRow[]
  readonly activeWorktreeIdentities: ReadonlySet<string>
  readonly deletedSessionKeysRef: React.RefObject<Set<string>>
  readonly deletedSessionKeys: ReadonlySet<string>
  readonly storedClosedSessions: Readonly<Record<string, MinimalSidebarClosedSession>>
  readonly loadAiVaultClosed: boolean
  readonly catalog: readonly MinimalSidebarProjectDescriptor[]
  readonly worktrees: readonly Worktree[]
  readonly repoIndex: MinimalSidebarRepoIndex
}): readonly MinimalSidebarClosedSession[] {
  const openSessionSnapshots = useMemo(() => {
    const map = new Map<string, MinimalSidebarClosedSession>()
    for (const row of input.sessionRows) {
      if (row.target.kind === 'session' && row.target.sessionId) {
        const key = `session:${row.hostId}\u0000${row.target.sessionId}`
        map.set(key, {
          sessionId: row.target.sessionId,
          workspaceId: row.target.worktreeId,
          hostId: row.hostId,
          projectKey: row.projectKey ?? '',
          projectName: row.projectName ?? row.repoName,
          ...(row.branchBadge ? { branchBadge: row.branchBadge } : {}),
          title: row.title,
          ...(row.target.agent ? { agent: row.target.agent } : {}),
          isStructuredChat: row.target.isStructuredChat,
          path: row.path,
          closedAt: row.lastActivityAt
        })
      }
    }
    return map
  }, [input.sessionRows])

  useMinimalSidebarClosedTabTracker({
    openSessionSnapshots,
    activeWorktreeIdentities: input.activeWorktreeIdentities,
    deletedSessionKeysRef: input.deletedSessionKeysRef
  })

  const { vaultSessions, reconciledDropKeys } = useMinimalSidebarAiVaultClosedSessions({
    enabled: input.loadAiVaultClosed,
    projects: input.catalog,
    worktrees: input.worktrees,
    repoIndex: input.repoIndex,
    deletedSessionKeys: input.deletedSessionKeys,
    storedClosedSessions: input.storedClosedSessions
  })

  return useMemo<readonly MinimalSidebarClosedSession[]>(() => {
    const merged = new Map<string, MinimalSidebarClosedSession>()
    for (const session of vaultSessions) {
      const key = `session:${session.hostId}\u0000${session.sessionId}`
      if (!input.deletedSessionKeys.has(key)) {
        merged.set(key, session)
      }
    }
    for (const [key, session] of Object.entries(input.storedClosedSessions)) {
      if (!merged.has(key) && !input.deletedSessionKeys.has(key) && !reconciledDropKeys.has(key)) {
        merged.set(key, session)
      }
    }
    return [...merged.values()]
  }, [input.deletedSessionKeys, input.storedClosedSessions, reconciledDropKeys, vaultSessions])
}

export function useMinimalSidebarClosedTabTracker(input: {
  readonly openSessionSnapshots: ReadonlyMap<string, MinimalSidebarClosedSession>
  readonly activeWorktreeIdentities: ReadonlySet<string>
  readonly deletedSessionKeysRef: React.RefObject<Set<string>>
}): void {
  const previousRef = useRef<ReadonlyMap<string, MinimalSidebarClosedSession>>(new Map())

  useEffect(() => {
    const prev = previousRef.current
    const closedEntries: [string, MinimalSidebarClosedSession][] = []
    const reopenedKeys: string[] = []

    for (const [key, snapshot] of prev) {
      if (input.openSessionSnapshots.has(key)) {
        continue
      }
      if (input.deletedSessionKeysRef.current.has(key)) {
        continue
      }
      const wtIdentity = composeWorktreeHostIdentity(snapshot.hostId, snapshot.workspaceId)
      if (!input.activeWorktreeIdentities.has(wtIdentity)) {
        continue
      }
      closedEntries.push([key, { ...snapshot, closedAt: Date.now() }])
    }

    for (const key of input.openSessionSnapshots.keys()) {
      if (!prev.has(key)) {
        reopenedKeys.push(key)
      }
    }

    previousRef.current = input.openSessionSnapshots
    if (closedEntries.length > 0) {
      recordMinimalSidebarClosedSessions(closedEntries)
    }
    if (reopenedKeys.length > 0) {
      removeMinimalSidebarClosedSessions(reopenedKeys)
    }
  }, [input.activeWorktreeIdentities, input.deletedSessionKeysRef, input.openSessionSnapshots])
}

/** Lazily loads recent local + remote AI Vault sessions (with cancellation retry & external-delete reconciliation — B6/B7). */
export function useMinimalSidebarAiVaultClosedSessions(input: {
  readonly enabled: boolean
  readonly projects: readonly MinimalSidebarProjectDescriptor[]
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
    const { scopePaths } = buildVaultProjectLookup({
      projects: input.projects,
      worktrees,
      repoIndex: input.repoIndex
    })
    if (scopePaths.length === 0) {
      return
    }
    let cancelled = false
    void window.api.aiVault
      .listSessions({
        executionHostScope: 'all',
        ...boundedAiVaultScopeArgs(scopePaths, true),
        limit: AI_VAULT_LIST_LIMIT
      })
      .then((result) => {
        if (cancelled || result.cancelled) {
          return
        }
        const mapped = mapAiVaultResultToClosedSessions({
          sessions: result.sessions,
          projects: input.projects,
          worktrees,
          repoIndex: input.repoIndex,
          deletedSessionKeys: input.deletedSessionKeys
        })
        const staleKeys = findExternallyDeletedClosedSessionKeys({
          storedClosedSessions: storedRef.current,
          authoritativeResult: result,
          limit: AI_VAULT_LIST_LIMIT
        })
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
  }, [input.deletedSessionKeys, input.enabled, input.projects, input.repoIndex, worktrees])

  return { vaultSessions, reconciledDropKeys }
}
