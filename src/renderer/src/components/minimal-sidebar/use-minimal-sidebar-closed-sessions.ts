import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../shared/worktree/types'
import {
  recordMinimalSidebarClosedSessions,
  removeMinimalSidebarClosedSessions
} from './minimal-sidebar-prefs'
import type { MinimalSidebarRepoIndex } from './minimal-sidebar-devices'
import type {
  MinimalSidebarProjectDescriptor,
  MinimalSidebarWorktreeProjectInfo
} from './minimal-sidebar-project-catalog'
import type {
  MinimalSidebarClosedSession,
  MinimalSidebarDeviceScope,
  MinimalSidebarRow
} from './minimal-sidebar-types'
import { useMinimalSidebarAiVaultClosedSessions } from './use-minimal-sidebar-ai-vault-sessions'
import { minimalSidebarRowSettlementKey } from './minimal-sidebar-row-classification'

export {
  buildVaultProjectLookup,
  chunkAiVaultScopePaths,
  findExternallyDeletedClosedSessionKeys,
  mapAiVaultResultToClosedSessions
} from './minimal-sidebar-vault-history'
export { useMinimalSidebarAiVaultClosedSessions } from './use-minimal-sidebar-ai-vault-sessions'

const EMPTY_STRING_SET: ReadonlySet<string> = new Set()

type HeldClose = {
  readonly row: MinimalSidebarRow
  readonly closed: MinimalSidebarClosedSession | null
  readonly failed: boolean
}

let heldCloses: ReadonlyMap<string, HeldClose> = new Map()
const closeListeners = new Set<() => void>()
const readHeldCloses = () => heldCloses
const subscribeHeldCloses = (listener: () => void) => {
  closeListeners.add(listener)
  return () => closeListeners.delete(listener)
}

function updateHeldClose(key: string, entry?: HeldClose): void {
  const next = new Map(heldCloses)
  if (entry) {
    next.set(key, entry)
  } else {
    next.delete(key)
  }
  heldCloses = next
  closeListeners.forEach((listener) => listener())
}

function captureClosedSession(row: MinimalSidebarRow): MinimalSidebarClosedSession | null {
  const { target } = row
  if (target.kind !== 'session') {
    return null
  }
  const sessionId =
    (!target.isStructuredChat && target.providerSessionId) ||
    target.sessionId ||
    target.providerSessionId
  if (!sessionId) {
    return null
  }
  return {
    sessionId,
    ...(target.providerSessionId ? { providerSessionId: target.providerSessionId } : {}),
    workspaceId: target.worktreeId,
    hostId: row.hostId,
    ...(target.hostId !== row.hostId ? { physicalHostId: target.hostId } : {}),
    projectKey: row.projectKey ?? '',
    projectName: row.projectName ?? row.repoName,
    ...(row.branchBadge ? { branchBadge: row.branchBadge } : {}),
    title: row.title,
    ...(target.agent ? { agent: target.agent } : {}),
    isStructuredChat: target.isStructuredChat,
    path: row.path,
    lastActivityAt: row.lastActivityAt,
    closedAt: row.lastActivityAt
  }
}

export function holdMinimalSidebarSettlingRow(
  row: MinimalSidebarRow
): ((settled: boolean, stillOpen?: boolean) => void) | null {
  const key = minimalSidebarRowSettlementKey(row)
  if (heldCloses.has(key)) {
    return null
  }
  const closed = captureClosedSession(row)
  updateHeldClose(key, { row, closed, failed: false })
  return (settled, stillOpen) => {
    if (!settled) {
      updateHeldClose(key, { row, closed, failed: true })
      return
    }
    if (closed && !stillOpen) {
      const closedKey = `session:${closed.hostId}\u0000${closed.sessionId}`
      recordMinimalSidebarClosedSessions([[closedKey, { ...closed, closedAt: Date.now() }]])
    }
    updateHeldClose(key)
  }
}

export function useMinimalSidebarHeldCloseRows(
  sessionRows: readonly MinimalSidebarRow[],
  botRows: readonly MinimalSidebarRow[]
): {
  readonly sessionRows: readonly MinimalSidebarRow[]
  readonly botRows: readonly MinimalSidebarRow[]
} {
  const held = useSyncExternalStore(subscribeHeldCloses, readHeldCloses, readHeldCloses)
  useEffect(() => {
    if (held.size === 0) {
      return
    }
    const openKeys = new Set(
      [...sessionRows, ...botRows]
        .filter((row) => row.target.kind !== 'chat' || !row.target.chat.closed)
        .map(minimalSidebarRowSettlementKey)
    )
    for (const [key, entry] of held) {
      if (entry.failed && openKeys.has(key) && heldCloses.get(key) === entry) {
        updateHeldClose(key)
      }
    }
  }, [held, sessionRows, botRows])

  return useMemo(() => {
    if (held.size === 0) {
      return { sessionRows, botRows }
    }
    const sessions = new Map(sessionRows.map((row) => [minimalSidebarRowSettlementKey(row), row]))
    const bots = new Map(botRows.map((row) => [minimalSidebarRowSettlementKey(row), row]))
    for (const [key, entry] of held) {
      const { row, closed } = entry
      if (closed && !sessions.has(key)) {
        sessions.set(key, {
          ...row,
          selected: false,
          target: {
            kind: 'closed_session',
            workspaceId: closed.workspaceId,
            sessionId: closed.sessionId,
            hostId: closed.hostId,
            physicalHostId: closed.physicalHostId,
            isStructuredChat: true,
            agent: closed.agent
          }
        })
      }
      const current = bots.get(key)
      if (
        row.target.kind === 'chat' &&
        (!current || (current.target.kind === 'chat' && current.target.chat.closed))
      ) {
        bots.set(key, row)
      }
    }
    return { sessionRows: [...sessions.values()], botRows: [...bots.values()] }
  }, [held, sessionRows, botRows])
}

export function useMinimalSidebarMergedClosedSessions(input: {
  readonly sessionRows: readonly MinimalSidebarRow[]
  readonly activeWorktreeIdentities: ReadonlySet<string>
  readonly excludedWorktreeIdentities?: ReadonlySet<string>
  readonly allOpenSessionKeys?: ReadonlySet<string>
  readonly deletedSessionKeysRef: React.RefObject<Set<string>>
  readonly deletedSessionKeys: ReadonlySet<string>
  readonly storedClosedSessions: Readonly<Record<string, MinimalSidebarClosedSession>>
  readonly loadAiVaultClosed: boolean
  readonly activeDevice?: MinimalSidebarDeviceScope
  readonly offlineHostIds?: ReadonlySet<ExecutionHostId>
  readonly catalog: readonly MinimalSidebarProjectDescriptor[]
  readonly projectInfoByWorktreeIdentity?: ReadonlyMap<string, MinimalSidebarWorktreeProjectInfo>
  readonly worktrees: readonly Worktree[]
  readonly repoIndex: MinimalSidebarRepoIndex
}): readonly MinimalSidebarClosedSession[] {
  const excludedIdentities = input.excludedWorktreeIdentities ?? EMPTY_STRING_SET
  const allOpenKeys = input.allOpenSessionKeys ?? EMPTY_STRING_SET

  const openSessionSnapshots = useMemo(() => {
    const map = new Map<string, MinimalSidebarClosedSession>()
    for (const row of input.sessionRows) {
      const snapshot = captureClosedSession(row)
      if (snapshot) {
        map.set(`session:${row.hostId}\u0000${snapshot.sessionId}`, snapshot)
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
    activeDevice: input.activeDevice,
    offlineHostIds: input.offlineHostIds,
    projects: input.catalog,
    projectInfoByWorktreeIdentity: input.projectInfoByWorktreeIdentity,
    excludedWorktreeIdentities: excludedIdentities,
    worktrees: input.worktrees,
    repoIndex: input.repoIndex,
    deletedSessionKeys: input.deletedSessionKeys,
    storedClosedSessions: input.storedClosedSessions
  })

  return useMemo<readonly MinimalSidebarClosedSession[]>(() => {
    const merged = new Map<string, MinimalSidebarClosedSession>()
    const providerKeysSeen = new Set<string>()
    const isExcludedClosed = (session: MinimalSidebarClosedSession): boolean => {
      const wtId = composeWorktreeHostIdentity(
        session.physicalHostId ?? session.hostId,
        session.workspaceId
      )
      const scopeWtId = composeWorktreeHostIdentity(session.hostId, session.workspaceId)
      if (excludedIdentities.has(wtId) || excludedIdentities.has(scopeWtId)) {
        return true
      }
      if (allOpenKeys.has(`${session.hostId}\u0000${session.sessionId}`)) {
        return true
      }
      return Boolean(
        session.providerSessionId &&
        allOpenKeys.has(`${session.hostId}\u0000${session.providerSessionId}`)
      )
    }

    for (const session of vaultSessions) {
      const key = `session:${session.hostId}\u0000${session.sessionId}`
      if (input.deletedSessionKeys.has(key) || isExcludedClosed(session)) {
        continue
      }
      merged.set(key, session)
      if (session.providerSessionId) {
        providerKeysSeen.add(`session:${session.hostId}\u0000${session.providerSessionId}`)
      }
    }
    for (const [key, session] of Object.entries(input.storedClosedSessions)) {
      const providerKey = session.providerSessionId
        ? `session:${session.hostId}\u0000${session.providerSessionId}`
        : null
      if (
        !merged.has(key) &&
        !(providerKey && (merged.has(providerKey) || providerKeysSeen.has(providerKey))) &&
        !input.deletedSessionKeys.has(key) &&
        !(providerKey && input.deletedSessionKeys.has(providerKey)) &&
        !reconciledDropKeys.has(key) &&
        !isExcludedClosed(session)
      ) {
        merged.set(key, session)
      }
    }
    return [...merged.values()]
  }, [
    allOpenKeys,
    excludedIdentities,
    input.deletedSessionKeys,
    input.storedClosedSessions,
    reconciledDropKeys,
    vaultSessions
  ])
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

    for (const [key, snapshot] of prev) {
      if (input.openSessionSnapshots.has(key) || heldCloses.has(key)) {
        continue
      }
      if (input.deletedSessionKeysRef.current.has(key)) {
        continue
      }
      // Check against the worktree's physical host identity so paired-HUB SSH tabs record on close (N3).
      const physicalWtIdentity = composeWorktreeHostIdentity(
        snapshot.physicalHostId ?? snapshot.hostId,
        snapshot.workspaceId
      )
      const scopeWtIdentity = composeWorktreeHostIdentity(snapshot.hostId, snapshot.workspaceId)
      if (
        !input.activeWorktreeIdentities.has(physicalWtIdentity) &&
        !input.activeWorktreeIdentities.has(scopeWtIdentity)
      ) {
        continue
      }
      closedEntries.push([key, { ...snapshot, closedAt: Date.now() }])
    }

    const reopenedKeys = [...input.openSessionSnapshots.keys()].filter((key) => !prev.has(key))

    previousRef.current = input.openSessionSnapshots
    if (closedEntries.length > 0) {
      recordMinimalSidebarClosedSessions(closedEntries)
    }
    if (reopenedKeys.length > 0) {
      removeMinimalSidebarClosedSessions(reopenedKeys)
    }
  }, [input.activeWorktreeIdentities, input.deletedSessionKeysRef, input.openSessionSnapshots])
}
