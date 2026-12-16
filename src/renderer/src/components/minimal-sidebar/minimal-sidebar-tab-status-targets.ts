import {
  ownWorkspaceEntries,
  viewedWorkspaceEntries
} from '@/lib/workspace/ownership/own-workspace-entries'
import { isExecutionHostForWorktree } from '@/lib/workspace/ownership/qualified-worktree-execution-owner'
import { recordedWorkspaceOwner } from '@/lib/workspace/ownership/recorded-workspace-owner'
import type { WorktreeRuntimeOwnerState } from '@/lib/workspace/ownership/worktree-runtime-owner-state'
import { structuredAgentSessionTargetForHost } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { parsePaneKey } from '../../../../shared/workspace-layout/stable-pane-id'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import {
  isWebTerminalSurfaceTabId,
  toWebTerminalSurfaceTabId
} from '../../../../shared/workspace-layout/terminal-surface-id'
import type { TerminalLayoutSnapshot } from '../../../../shared/workspace-layout/terminal-tab-types'
import { terminalLayoutContainsLeaf } from '../../../../shared/workspace-session/workspace-session-pane-ownership'

export type MinimalTabStatusTabType = 'agent-session' | 'terminal'
export type MinimalTabStatusTab = Pick<
  Tab,
  'id' | 'entityId' | 'contentType' | 'worktreeId' | 'executionHostId'
>
export type MinimalTabStatusTerminalLayouts = Readonly<
  Record<string, Pick<TerminalLayoutSnapshot, 'root'> | undefined>
>

type TypeBucket = {
  readonly byTabId: Map<string, MinimalTabStatusTab[]>
  readonly byEntityId: Map<string, MinimalTabStatusTab[]>
}

export type WorkspaceTabBucket = Record<MinimalTabStatusTabType, TypeBucket> & {
  readonly ambiguousTabs: WeakSet<MinimalTabStatusTab>
}

export function getOrCreate<K, V>(map: Map<K, V>, key: K, create: () => V): V {
  const existing = map.get(key)
  if (existing !== undefined) {
    return existing
  }
  const created = create()
  map.set(key, created)
  return created
}

export function indexWorkspaceTabs(
  unifiedTabsByWorktree: Readonly<Record<string, readonly MinimalTabStatusTab[]>>
): Map<string, WorkspaceTabBucket> {
  const buckets = new Map<string, WorkspaceTabBucket>()
  for (const [workspaceId, tabs] of [
    ...ownWorkspaceEntries(unifiedTabsByWorktree),
    ...viewedWorkspaceEntries(unifiedTabsByWorktree)
  ]) {
    if (!tabs?.length) {
      continue
    }
    const bucket: WorkspaceTabBucket = {
      'agent-session': { byTabId: new Map(), byEntityId: new Map() },
      terminal: { byTabId: new Map(), byEntityId: new Map() },
      ambiguousTabs: new WeakSet()
    }
    let hasEligible = false
    for (const tab of tabs) {
      if (
        tab.worktreeId !== workspaceId ||
        (tab.contentType !== 'agent-session' && tab.contentType !== 'terminal')
      ) {
        continue
      }
      hasEligible = true
      const typed = bucket[tab.contentType]
      const byId = getOrCreate(typed.byTabId, tab.id, () => [])
      // Reject colliding (contentType, id, entityId) entries inside one workspace so hosts never alias.
      for (const prior of byId) {
        if (prior.entityId === tab.entityId) {
          bucket.ambiguousTabs.add(prior)
          bucket.ambiguousTabs.add(tab)
        }
      }
      byId.push(tab)
      if (tab.entityId) {
        getOrCreate(typed.byEntityId, tab.entityId, () => []).push(tab)
      }
    }
    if (hasEligible) {
      buckets.set(workspaceId, bucket)
    }
  }
  return buckets
}

export function resolveVerifiedTabHost(
  ownerState: WorktreeRuntimeOwnerState,
  tab: MinimalTabStatusTab,
  cache: Map<string, ExecutionHostId | null>
): ExecutionHostId | null {
  if (tab.executionHostId) {
    return tab.executionHostId
  }
  let recorded = cache.get(tab.worktreeId)
  if (recorded === undefined) {
    const owner = recordedWorkspaceOwner(ownerState, tab.worktreeId)
    const restored = ownerState.restoredRuntimeHostIdByWorkspaceSessionKey?.[tab.worktreeId]
    recorded =
      owner === LOCAL_EXECUTION_HOST_ID && restored && restored !== LOCAL_EXECUTION_HOST_ID
        ? null
        : owner
    cache.set(tab.worktreeId, recorded)
  }
  return !recorded ||
    (tab.contentType === 'agent-session' && !structuredAgentSessionTargetForHost(recorded))
    ? null
    : recorded
}

export function matchAutomationRunTerminal(args: {
  readonly worktreeId: string
  readonly paneKey: string
  readonly botHostId: ExecutionHostId
  readonly buckets: ReadonlyMap<string, WorkspaceTabBucket>
  readonly terminalLayoutsByTabId?: MinimalTabStatusTerminalLayouts
  readonly ownerState: WorktreeRuntimeOwnerState
  readonly ownerCache: Map<string, ExecutionHostId | null>
}): {
  readonly bucket: WorkspaceTabBucket
  readonly tab: MinimalTabStatusTab
  readonly leafId: string
} | null {
  const pane = parsePaneKey(args.paneKey)
  const bucket = pane ? args.buckets.get(args.worktreeId) : undefined
  if (!pane || !bucket) {
    return null
  }
  const candidateTabIds =
    args.botHostId !== LOCAL_EXECUTION_HOST_ID && !isWebTerminalSurfaceTabId(pane.tabId)
      ? [pane.tabId, toWebTerminalSurfaceTabId(pane.tabId)]
      : [pane.tabId]
  const seen = new Set<MinimalTabStatusTab>()
  const matched: MinimalTabStatusTab[] = []
  for (const candidateTabId of candidateTabIds) {
    for (const tab of [
      ...(bucket.terminal.byEntityId.get(candidateTabId) ?? []),
      ...(bucket.terminal.byTabId.get(candidateTabId) ?? [])
    ]) {
      if (seen.has(tab)) {
        continue
      }
      seen.add(tab)
      const tabHost = resolveVerifiedTabHost(args.ownerState, tab, args.ownerCache)
      if (
        tabHost === null ||
        !isExecutionHostForWorktree(args.ownerState, args.worktreeId, args.botHostId, tabHost)
      ) {
        continue
      }
      const layout =
        args.terminalLayoutsByTabId?.[tab.entityId] ?? args.terminalLayoutsByTabId?.[tab.id]
      if (terminalLayoutContainsLeaf(layout?.root, pane.leafId)) {
        matched.push(tab)
      }
    }
  }
  return matched.length === 1 ? { bucket, tab: matched[0]!, leafId: pane.leafId } : null
}
