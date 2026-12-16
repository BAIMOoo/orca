import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore
} from 'react'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import {
  selectDetectedWorktreesByRepo,
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import type { WorktreeRuntimeOwnerState } from '@/lib/workspace/ownership/worktree-runtime-owner-state'
import { collectLeafIds } from '../../../../shared/workspace-layout/terminal-topology/terminal-pane-layout-tree'
import {
  lookupMinimalTabStatus,
  type MinimalSidebarTabDisplayStatus,
  type MinimalSidebarTabStatusIndex,
  type MinimalTabStatusQuery
} from './minimal-sidebar-tab-status'

export type MinimalTabStatusSource = {
  readonly getSnapshot: () => MinimalSidebarTabStatusIndex | null
  readonly subscribe: (listener: () => void) => () => void
}

const noopSubscribe = (): (() => void) => () => {}
const EMPTY_TAB_STATUS_SOURCE: MinimalTabStatusSource = {
  getSnapshot: () => null,
  subscribe: noopSubscribe
}

export const MinimalTabStatusContext = createContext<MinimalTabStatusSource | null>(null)

export function resolveSortableTabMinimalStatusQuery(
  tabType: string,
  worktreeId: string,
  unifiedTabId: string,
  visibleTabId: string,
  sessionId?: string
): MinimalTabStatusQuery | null {
  return tabType === 'agent-session' && sessionId
    ? { worktreeId, tabType: 'agent-session', unifiedTabId, entityId: sessionId }
    : tabType === 'terminal'
      ? { worktreeId, tabType: 'terminal', unifiedTabId, entityId: visibleTabId }
      : null
}

export function useSortableTabMinimalStatusLookup(
  tabType: string,
  worktreeId: string,
  unifiedTabId: string,
  visibleTabId: string,
  sessionId?: string
): {
  readonly lookup: MinimalTabStatusQuery | null
  readonly status: MinimalSidebarTabDisplayStatus | null
} {
  const lookup = useMemo(
    () =>
      resolveSortableTabMinimalStatusQuery(
        tabType,
        worktreeId,
        unifiedTabId,
        visibleTabId,
        sessionId
      ),
    [tabType, worktreeId, unifiedTabId, visibleTabId, sessionId]
  )
  return { lookup, status: useMinimalSidebarTabStatus(lookup) }
}

export function useSortableTabMinimalStatus(
  tabType: string,
  worktreeId: string,
  unifiedTabId: string,
  visibleTabId: string,
  sessionId?: string
): MinimalSidebarTabDisplayStatus | null {
  return useMinimalSidebarTabStatus(
    resolveSortableTabMinimalStatusQuery(tabType, worktreeId, unifiedTabId, visibleTabId, sessionId)
  )
}

export function useMinimalSidebarTabStatus(
  query: MinimalTabStatusQuery | null
): MinimalSidebarTabDisplayStatus | null {
  const source = useContext(MinimalTabStatusContext) ?? EMPTY_TAB_STATUS_SOURCE
  const worktreeId = query?.worktreeId ?? ''
  const tabType = query?.tabType ?? null
  const unifiedTabId = query?.unifiedTabId ?? ''
  const entityId = query?.entityId ?? ''
  const active = Boolean(tabType && worktreeId && unifiedTabId && entityId)
  const getSnapshot = useCallback((): MinimalSidebarTabDisplayStatus | null => {
    if (!tabType || !worktreeId || !unifiedTabId || !entityId) {
      return null
    }
    return lookupMinimalTabStatus(source.getSnapshot(), worktreeId, tabType, unifiedTabId, entityId)
  }, [source, worktreeId, tabType, unifiedTabId, entityId])
  return useSyncExternalStore(active ? source.subscribe : noopSubscribe, getSnapshot, getSnapshot)
}

export type MinimalTabStatusStoreInputs = {
  readonly unifiedTabsByWorktree: AppState['unifiedTabsByWorktree']
  readonly terminalLayoutsByTabId: AppState['terminalLayoutsByTabId']
  readonly ownerState: WorktreeRuntimeOwnerState
}

const EMPTY_UNIFIED_TABS: AppState['unifiedTabsByWorktree'] = {}
const EMPTY_TERMINAL_LAYOUTS: AppState['terminalLayoutsByTabId'] = {}
const getAppStoreState = (): AppState => useAppStore.getState()
const subscribeAppStore = (listener: () => void): (() => void) => useAppStore.subscribe(listener)

function sameTerminalLayoutLeaves(
  left: AppState['terminalLayoutsByTabId'],
  right: AppState['terminalLayoutsByTabId']
): boolean {
  if (left === right) {
    return true
  }
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  if (leftKeys.length !== rightKeys.length) {
    return false
  }
  for (const key of leftKeys) {
    if (!Object.hasOwn(right, key)) {
      return false
    }
    const leftRoot = left[key]?.root ?? null
    const rightRoot = right[key]?.root ?? null
    if (leftRoot === rightRoot) {
      continue
    }
    const leftLeaves = collectLeafIds(leftRoot)
    const rightLeaves = collectLeafIds(rightRoot)
    if (leftLeaves.length !== rightLeaves.length) {
      return false
    }
    const rightSet = new Set(rightLeaves)
    for (const leafId of leftLeaves) {
      if (!rightSet.has(leafId)) {
        return false
      }
    }
  }
  return true
}

function sameNonCatalogOwnerState(left: WorktreeRuntimeOwnerState, right: AppState): boolean {
  return (
    left.repos === right.repos &&
    left.projectGroups === right.projectGroups &&
    left.runtimeEnvironments === right.runtimeEnvironments &&
    left.runtimeEnvironmentCatalogHydrated === right.runtimeEnvironmentCatalogHydrated &&
    left.settings === right.settings &&
    left.restoredRuntimeHostIdByWorkspaceSessionKey ===
      right.restoredRuntimeHostIdByWorkspaceSessionKey &&
    left.removedRuntimeEnvironmentIds === right.removedRuntimeEnvironmentIds
  )
}

function createTabStatusInputsSelector(): (state: AppState) => MinimalTabStatusStoreInputs {
  let previous: MinimalTabStatusStoreInputs | null = null
  let prevWorktrees: unknown
  let prevDetected: unknown
  let prevFolders: unknown
  return (state: AppState): MinimalTabStatusStoreInputs => {
    const unifiedTabsByWorktree = state.unifiedTabsByWorktree ?? EMPTY_UNIFIED_TABS
    const terminalLayoutsByTabId = state.terminalLayoutsByTabId ?? EMPTY_TERMINAL_LAYOUTS
    const worktrees = selectWorktreesByRepo(state)
    const detected = selectDetectedWorktreesByRepo(state)
    const folders = selectFolderWorkspaces(state)
    if (
      previous !== null &&
      previous.unifiedTabsByWorktree === unifiedTabsByWorktree &&
      sameTerminalLayoutLeaves(previous.terminalLayoutsByTabId, terminalLayoutsByTabId) &&
      prevWorktrees === worktrees &&
      prevDetected === detected &&
      prevFolders === folders &&
      sameNonCatalogOwnerState(previous.ownerState, state)
    ) {
      return previous
    }
    prevWorktrees = worktrees
    prevDetected = detected
    prevFolders = folders
    previous = {
      unifiedTabsByWorktree,
      terminalLayoutsByTabId,
      ownerState: {
        repos: state.repos,
        worktreesByRepo: worktrees,
        detectedWorktreesByRepo: detected,
        folderWorkspaces: folders,
        projectGroups: state.projectGroups,
        runtimeEnvironments: state.runtimeEnvironments,
        runtimeEnvironmentCatalogHydrated: state.runtimeEnvironmentCatalogHydrated,
        settings: state.settings,
        restoredRuntimeHostIdByWorkspaceSessionKey:
          state.restoredRuntimeHostIdByWorkspaceSessionKey,
        removedRuntimeEnvironmentIds: state.removedRuntimeEnvironmentIds
      }
    }
    return previous
  }
}

export function useMinimalTabStatusInputs(): MinimalTabStatusStoreInputs {
  const [select] = useState(createTabStatusInputsSelector)
  const getSnapshot = useCallback(() => select(getAppStoreState()), [select])
  return useSyncExternalStore(subscribeAppStore, getSnapshot, getSnapshot)
}
