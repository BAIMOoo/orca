import { useEffect, useMemo, useRef, useState } from 'react'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import {
  recordMinimalSidebarClosedSessions,
  removeMinimalSidebarClosedSessions
} from './minimal-sidebar-prefs'
import type { MinimalSidebarProjectDescriptor } from './minimal-sidebar-project-catalog'
import type { MinimalSidebarClosedSession, MinimalSidebarRow } from './minimal-sidebar-types'

export function useMinimalSidebarMergedClosedSessions(input: {
  readonly sessionRows: readonly MinimalSidebarRow[]
  readonly activeWorktreeIdentities: ReadonlySet<string>
  readonly deletedSessionKeysRef: React.RefObject<Set<string>>
  readonly deletedSessionKeys: ReadonlySet<string>
  readonly storedClosedSessions: Readonly<Record<string, MinimalSidebarClosedSession>>
  readonly loadAiVaultClosed: boolean
  readonly catalog: readonly MinimalSidebarProjectDescriptor[]
}): readonly MinimalSidebarClosedSession[] {
  const openSessionSnapshots = useMemo(() => {
    const map = new Map<string, MinimalSidebarClosedSession>()
    for (const row of input.sessionRows) {
      if (row.target.kind === 'session' && row.target.isStructuredChat && row.target.sessionId) {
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

  const vaultClosedSessions = useMinimalSidebarAiVaultClosedSessions({
    enabled: input.loadAiVaultClosed,
    projects: input.catalog,
    deletedSessionKeys: input.deletedSessionKeys
  })

  return useMemo<readonly MinimalSidebarClosedSession[]>(() => {
    const merged = new Map<string, MinimalSidebarClosedSession>()
    for (const [key, session] of Object.entries(input.storedClosedSessions)) {
      if (!input.deletedSessionKeys.has(key)) {
        merged.set(key, session)
      }
    }
    for (const session of vaultClosedSessions) {
      const key = `session:${session.hostId}\u0000${session.sessionId}`
      if (!merged.has(key) && !input.deletedSessionKeys.has(key)) {
        merged.set(key, session)
      }
    }
    return [...merged.values()]
  }, [input.deletedSessionKeys, input.storedClosedSessions, vaultClosedSessions])
}

/**
 * Observes closed structured chat tabs (when closed via top tab `x` or menu) and records them
 * into persisted `closedSessions` so they move to Settled immediately and restore via AI Vault.
 */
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

/** Lazily loads recent structured AI Vault sessions when the Settled drawer or search is active. */
export function useMinimalSidebarAiVaultClosedSessions(input: {
  readonly enabled: boolean
  readonly projects: readonly MinimalSidebarProjectDescriptor[]
  readonly deletedSessionKeys: ReadonlySet<string>
}): readonly MinimalSidebarClosedSession[] {
  const [vaultSessions, setVaultSessions] = useState<readonly MinimalSidebarClosedSession[]>([])
  const loadedRef = useRef(false)

  useEffect(() => {
    if (!input.enabled || loadedRef.current) {
      return
    }
    if (typeof window === 'undefined' || typeof window.api?.aiVault?.listSessions !== 'function') {
      return
    }
    const scopePaths = input.projects
      .map((project) => project.path)
      .filter(Boolean)
      .slice(0, 32)
    if (scopePaths.length === 0) {
      return
    }
    loadedRef.current = true
    let cancelled = false
    void window.api.aiVault
      .listSessions({ scopePaths, scopeOnly: true, limit: 40 })
      .then((result) => {
        if (cancelled) {
          return
        }
        const projectByWorktreeId = new Map<string, MinimalSidebarProjectDescriptor>()
        for (const project of input.projects) {
          projectByWorktreeId.set(project.primaryWorktreeId, project)
        }
        const mapped: MinimalSidebarClosedSession[] = []
        for (const session of result.sessions) {
          if (!session.structuredSession) {
            continue
          }
          const { sessionId, workspaceId } = session.structuredSession
          const key = `session:${session.executionHostId}\u0000${sessionId}`
          if (input.deletedSessionKeys.has(key)) {
            continue
          }
          const project =
            projectByWorktreeId.get(workspaceId) ??
            input.projects.find(
              (candidate) =>
                candidate.hostId === session.executionHostId &&
                (candidate.repo ? workspaceId.startsWith(`${candidate.repo.id}::`) : false)
            )
          if (!project) {
            continue
          }
          const timestamp = Date.parse(session.updatedAt || session.modifiedAt || '') || Date.now()
          mapped.push({
            sessionId,
            workspaceId,
            hostId: session.executionHostId,
            projectKey: project.projectKey,
            projectName: project.name,
            ...(session.branch && workspaceId !== project.primaryWorktreeId
              ? { branchBadge: session.branch }
              : {}),
            title: session.title.trim() || sessionId.slice(0, 8),
            agent: session.agent,
            path: session.cwd || project.path,
            closedAt: timestamp
          })
        }
        setVaultSessions(mapped)
      })
      .catch(() => {
        loadedRef.current = false
      })
    return () => {
      cancelled = true
    }
  }, [input.deletedSessionKeys, input.enabled, input.projects])

  return vaultSessions
}
