import type { AppState } from '@/store/types'
import { isAgentSubjectUnread } from '@/attention/agent-attention-acknowledgement'
import { isExecutionHostForWorktree } from '@/lib/workspace/ownership/qualified-worktree-execution-owner'
import { getAgentPaneExecutionHost } from '@/store/slices/agent-status/pane-authority/agent-pane-execution-host'
import { workspaceAgentPaneKeys } from '@/store/slices/workspace-attention/workspace-agent-pane-index'
import {
  paneKeyTabId,
  workspaceMarkerTabs
} from '@/store/slices/workspace-attention/workspace-live-markers'
import {
  workspaceMarkerPaneKeysForHost,
  workspaceMarkerTabIdsForHost
} from '@/store/slices/workspace-attention/workspace-marker-host'
import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

const EMPTY_RECORD: Record<string, never> = {}

export function hasOtherUnacknowledgedWorkspacePanes(
  store: AppState,
  workspaceId: string,
  executionHostId: ExecutionHostId,
  selfPaneKeys: ReadonlySet<string>
): boolean {
  if (
    !store.tabsByWorktree ||
    !store.unifiedTabsByWorktree ||
    !store.terminalLayoutsByTabId ||
    !store.ptyIdsByTabId
  ) {
    return false
  }
  const unreadTabs = store.unreadTerminalTabs ?? EMPTY_RECORD
  if (Object.keys(unreadTabs).length > 0) {
    const hostTabIds = workspaceMarkerTabIdsForHost(store, workspaceId, executionHostId)
    for (const tab of workspaceMarkerTabs(store, workspaceId)) {
      if (tab.sessionId !== null && selfPaneKeys.has(chatPaneKey(tab.sessionId))) {
        continue
      }
      if (unreadTabs[tab.id] && hostTabIds.has(tab.id)) {
        return true
      }
    }
  }
  const unreadCompletions = store.unreadAgentCompletionPanes ?? EMPTY_RECORD
  const completionKeys = Object.keys(unreadCompletions)
  if (completionKeys.length > 0) {
    const hostCompletions = workspaceMarkerPaneKeysForHost(
      store,
      workspaceId,
      executionHostId,
      completionKeys
    )
    if ([...hostCompletions].some((paneKey) => !selfPaneKeys.has(paneKey))) {
      return true
    }
  }
  if (!store.agentStatusByPaneKey?.size) {
    return false
  }
  const tabsById = new Map((store.tabsByWorktree[workspaceId] ?? []).map((tab) => [tab.id, tab]))
  const stampedHosts = new Map(
    (store.unifiedTabsByWorktree[workspaceId] ?? [])
      .filter((tab) => tab.contentType === 'terminal')
      .map((tab) => [tab.entityId, tab.executionHostId])
  )
  const turnRecords = {
    liveTurns: store.agentStatusByPaneKey,
    acknowledgedTurnStartedAt: store.acknowledgedAgentsByPaneKey ?? EMPTY_RECORD
  }
  for (const paneKey of workspaceAgentPaneKeys(store, workspaceId)) {
    if (selfPaneKeys.has(paneKey)) {
      continue
    }
    const entry = store.agentStatusByPaneKey.get(paneKey)
    const tabId = paneKeyTabId(paneKey)
    const paneHost = getAgentPaneExecutionHost(
      store,
      paneKey,
      entry,
      tabId ? tabsById.get(tabId)?.ptyId : undefined,
      tabId ? stampedHosts.get(tabId) : undefined
    )
    if (!isExecutionHostForWorktree(store, workspaceId, executionHostId, paneHost)) {
      continue
    }
    if (
      Boolean(unreadCompletions[paneKey]) ||
      Boolean(store.manuallyUnreadTurnsByPaneKey?.[paneKey]) ||
      isAgentSubjectUnread(turnRecords, paneKey)
    ) {
      return true
    }
  }
  return false
}
