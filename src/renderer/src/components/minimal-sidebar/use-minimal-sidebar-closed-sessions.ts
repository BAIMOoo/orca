import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { useAppStore } from '@/store/index'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../shared/worktree/types'
import {
  recordMinimalSidebarClosedSessions,
  readMinimalSidebarPrefs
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
import {
  captureMinimalSidebarClosedSession,
  minimalSidebarHeldCloses,
  projectMinimalSidebarHeldCloses
} from './minimal-sidebar-close-recovery'

export {
  buildVaultProjectLookup,
  chunkAiVaultScopePaths,
  findExternallyDeletedClosedSessionKeys,
  mapAiVaultResultToClosedSessions
} from './minimal-sidebar-vault-history'
export { useMinimalSidebarAiVaultClosedSessions } from './use-minimal-sidebar-ai-vault-sessions'

const EMPTY_STRING_SET: ReadonlySet<string> = new Set()

export function useMinimalSidebarHeldCloseRows(
  sessionRows: readonly MinimalSidebarRow[],
  botRows: readonly MinimalSidebarRow[],
  liveChatBotKeys: ReadonlySet<string>
): {
  readonly sessionRows: readonly MinimalSidebarRow[]
  readonly botRows: readonly MinimalSidebarRow[]
} {
  const held = useSyncExternalStore(
    minimalSidebarHeldCloses.subscribe,
    minimalSidebarHeldCloses.read,
    minimalSidebarHeldCloses.read
  )
  useEffect(() => {
    if (held.size === 0) {
      return
    }
    const rows = [...sessionRows, ...botRows]
    const release = (state: ReturnType<typeof useAppStore.getState>) =>
      minimalSidebarHeldCloses.releaseRecoveredRows(rows, liveChatBotKeys, state)
    release(useAppStore.getState())
    return useAppStore.subscribe((state, previous) => {
      if (state.unifiedTabsByWorktree !== previous.unifiedTabsByWorktree) {
        release(state)
      }
    })
  }, [held, sessionRows, botRows, liveChatBotKeys])
  return useMemo(
    () => projectMinimalSidebarHeldCloses(held, sessionRows, botRows),
    [held, sessionRows, botRows]
  )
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
      const snapshot = captureMinimalSidebarClosedSession(row)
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
    const isExcludedClosed = (session: MinimalSidebarClosedSession, stored = false): boolean => {
      const wtId = composeWorktreeHostIdentity(
        session.physicalHostId ?? session.hostId,
        session.workspaceId
      )
      const scopeWtId = composeWorktreeHostIdentity(session.hostId, session.workspaceId)
      if (excludedIdentities.has(wtId) || excludedIdentities.has(scopeWtId)) {
        return true
      }
      if (stored) {
        return false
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
        !isExcludedClosed(session, true)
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
      if (input.openSessionSnapshots.has(key) || minimalSidebarHeldCloses.read().has(key)) {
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
      const prefs = readMinimalSidebarPrefs()
      if (!prefs.closedSessions[key]) {
        closedEntries.push([
          key,
          {
            ...snapshot,
            closedAt: Date.now(),
            archiveBaseline: {
              ...snapshot.archiveBaseline,
              versions: prefs.readLedger?.[key]?.versions
            }
          }
        ])
      }
    }

    previousRef.current = input.openSessionSnapshots
    if (closedEntries.length > 0) {
      recordMinimalSidebarClosedSessions(closedEntries)
    }
  }, [input.activeWorktreeIdentities, input.deletedSessionKeysRef, input.openSessionSnapshots])
}
