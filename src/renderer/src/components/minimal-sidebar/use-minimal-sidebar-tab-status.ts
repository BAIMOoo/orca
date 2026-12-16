import { createContext, useCallback, useContext, useState, useSyncExternalStore } from 'react'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import {
  selectDetectedWorktreesByRepo,
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import type { WorktreeRuntimeOwnerState } from '@/lib/workspace/ownership/worktree-runtime-owner-state'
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

export function useSortableTabMinimalStatus(
  tabType: string,
  worktreeId: string,
  unifiedTabId: string,
  visibleTabId: string,
  sessionId?: string
): MinimalSidebarTabDisplayStatus | null {
  return useMinimalSidebarTabStatus(
    tabType === 'agent-session' && sessionId
      ? { worktreeId, tabType: 'agent-session', unifiedTabId, entityId: sessionId }
      : tabType === 'terminal'
        ? { worktreeId, tabType: 'terminal', unifiedTabId, entityId: visibleTabId }
        : null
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
  readonly ownerState: WorktreeRuntimeOwnerState
}

const EMPTY_UNIFIED_TABS: AppState['unifiedTabsByWorktree'] = {}
const getAppStoreState = (): AppState => useAppStore.getState()
const subscribeAppStore = (listener: () => void): (() => void) => useAppStore.subscribe(listener)

function sameTabStatusStoreInputs(left: MinimalTabStatusStoreInputs, right: AppState): boolean {
  const nextTabs = right.unifiedTabsByWorktree ?? EMPTY_UNIFIED_TABS
  return (
    left.unifiedTabsByWorktree === nextTabs &&
    left.ownerState.repos === right.repos &&
    left.ownerState.worktreesByRepo === selectWorktreesByRepo(right) &&
    left.ownerState.detectedWorktreesByRepo === selectDetectedWorktreesByRepo(right) &&
    left.ownerState.folderWorkspaces === selectFolderWorkspaces(right) &&
    left.ownerState.projectGroups === right.projectGroups &&
    left.ownerState.runtimeEnvironments === right.runtimeEnvironments &&
    left.ownerState.runtimeEnvironmentCatalogHydrated === right.runtimeEnvironmentCatalogHydrated &&
    left.ownerState.settings === right.settings &&
    left.ownerState.restoredRuntimeHostIdByWorkspaceSessionKey ===
      right.restoredRuntimeHostIdByWorkspaceSessionKey &&
    left.ownerState.removedRuntimeEnvironmentIds === right.removedRuntimeEnvironmentIds
  )
}

function createTabStatusInputsSelector(): (state: AppState) => MinimalTabStatusStoreInputs {
  let previous: MinimalTabStatusStoreInputs | null = null
  return (state: AppState): MinimalTabStatusStoreInputs => {
    if (previous !== null && sameTabStatusStoreInputs(previous, state)) {
      return previous
    }
    previous = {
      unifiedTabsByWorktree: state.unifiedTabsByWorktree ?? EMPTY_UNIFIED_TABS,
      ownerState: {
        repos: state.repos,
        worktreesByRepo: selectWorktreesByRepo(state),
        detectedWorktreesByRepo: selectDetectedWorktreesByRepo(state),
        folderWorkspaces: selectFolderWorkspaces(state),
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
