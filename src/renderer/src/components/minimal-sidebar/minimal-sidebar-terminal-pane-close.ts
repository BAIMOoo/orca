import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import { toast } from 'sonner'
import { renameStructuredChatTab } from '@/runtime/native-chat/naming/structured-chat-rename'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { botTarget } from '@/lib/bot-hosts'
import { closeMountedTerminalLeaf } from '@/components/terminal-pane/layout/close/mounted-terminal-leaf-close-registry'
import { createTerminalPtyOwnershipIndex } from '@/store/terminals/retirement/terminal-pty-ownership-index'
import {
  closeUnmountedTerminalSplitPane,
  collectTerminalTabLeafIds
} from '@/components/right-sidebar/ai-vault/session-actions/ai-vault-unmounted-split-close'
import {
  getRuntimeEnvironmentRevision,
  resolveContinuedRuntimeEnvironmentRevision
} from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import {
  parseRoutableExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import {
  parseLegacyNumericPaneKey,
  parsePaneKey
} from '../../../../shared/workspace-layout/stable-pane-id'
import { resolveRuntimePaneTitleLeafId } from '../../../../shared/workspace-layout/terminal-topology/runtime-pane-title-leaf-id'
import type { MinimalSidebarRow } from './minimal-sidebar-types'

export async function renameMinimalSidebarSessionTarget(
  row: MinimalSidebarRow,
  nextName: string,
  errorFallback: string
): Promise<void> {
  const state = useAppStore.getState()
  const { target } = row
  if (target.kind === 'session') {
    const tab = (state.unifiedTabsByWorktree[target.worktreeId] ?? []).find(
      (entry) => entry.id === target.tabId
    )
    if (!tab) {
      return
    }
    if (target.isStructuredChat) {
      await renameStructuredChatTab(useAppStore.getState, tab, nextName, undefined, () => {
        useAppStore.getState().setTabCustomLabel(tab.id, nextName)
        return true
      })
    } else {
      state.setTabCustomLabel(tab.id, nextName)
    }
    return
  }
  if (target.kind === 'chat') {
    const homeId = folderWorkspaceKey(target.bot.folderWorkspaceId)
    const openTab = (state.unifiedTabsByWorktree[homeId] ?? []).find(
      (entry) => entry.contentType === 'agent-session' && entry.entityId === target.chat.chatId
    )
    if (openTab) {
      await renameStructuredChatTab(useAppStore.getState, openTab, nextName, undefined, () => {
        useAppStore.getState().setTabCustomLabel(openTab.id, nextName)
        return true
      })
      return
    }
    try {
      await callRuntimeRpc(botTarget(target.bot), 'agentSession.rename', {
        sessionId: target.chat.chatId,
        name: nextName
      })
    } catch (error) {
      toast.error(error instanceof Error && error.message.trim() ? error.message : errorFallback)
    }
  }
}

export type PinnedRuntimePairing = {
  readonly environmentId: string | null
  readonly revision: number | undefined
}

/** Pins a runtime host's pairing revision BEFORE showing a destructive confirmation dialog (N6). */
export function pinRuntimePairingRevision(
  hostId: ExecutionHostId,
  existingRevision?: number
): PinnedRuntimePairing {
  const parsed = parseRoutableExecutionHostId(hostId)
  if (parsed?.kind !== 'runtime') {
    return { environmentId: null, revision: existingRevision }
  }
  const revision =
    existingRevision !== undefined
      ? resolveContinuedRuntimeEnvironmentRevision(parsed.environmentId, existingRevision)
      : getRuntimeEnvironmentRevision(parsed.environmentId)
  return { environmentId: parsed.environmentId, revision }
}

/** True when a previously pinned runtime pairing revision is still valid for the same machine (N6). */
export function isPinnedRuntimePairingStillValid(pinned: PinnedRuntimePairing): boolean {
  if (!pinned.environmentId) {
    return true
  }
  if (pinned.revision === undefined) {
    return false
  }
  return (
    resolveContinuedRuntimeEnvironmentRevision(pinned.environmentId, pinned.revision) !== undefined
  )
}

function resolveTargetLeafId(
  state: AppState,
  terminalTabId: string,
  unifiedTabId: string,
  paneKey: string,
  leafIds: ReadonlySet<string>
): string | null {
  const stable = parsePaneKey(paneKey)
  if (stable && (stable.tabId === terminalTabId || stable.tabId === unifiedTabId)) {
    return stable.leafId
  }
  const legacy = parseLegacyNumericPaneKey(paneKey)
  if (legacy && (legacy.tabId === terminalTabId || legacy.tabId === unifiedTabId)) {
    return resolveRuntimePaneTitleLeafId(
      state.terminalLayoutsByTabId?.[terminalTabId],
      legacy.numericPaneId
    )
  }
  const sep = paneKey.indexOf(':')
  if (sep > 0) {
    const prefix = paneKey.slice(0, sep)
    const suffix = paneKey.slice(sep + 1)
    if ((prefix === terminalTabId || prefix === unifiedTabId) && leafIds.has(suffix)) {
      return suffix
    }
  }
  return null
}

function hasSiblingAgentPaneInTab(
  state: AppState,
  terminalTabId: string,
  unifiedTabId: string,
  targetPaneKey: string
): boolean {
  const statusMap = state.agentStatusByPaneKey
  if (!statusMap || statusMap.size <= 1) {
    return false
  }
  const prefixes = new Set<string>([`${terminalTabId}:`, `${unifiedTabId}:`])
  for (const [paneKey, entry] of statusMap) {
    if (paneKey === targetPaneKey) {
      continue
    }
    if (entry.tabId === terminalTabId || entry.tabId === unifiedTabId) {
      return true
    }
    for (const prefix of prefixes) {
      if (paneKey.startsWith(prefix)) {
        return true
      }
    }
  }
  return false
}

/**
 * Closes a single deleted terminal session pane without ever closing sibling panes in a split tab (N1).
 * Only closes the whole tab when the tab has at most one pane and no sibling agent panes.
 */
export function closeMinimalSidebarTerminalSessionPane(target: {
  readonly worktreeId: string
  readonly tabId: string
  readonly paneKey: string
}): 'closed-tab' | 'closed-pane' | 'retired-pane' {
  const state = useAppStore.getState()
  const unifiedTab = (state.unifiedTabsByWorktree?.[target.worktreeId] ?? []).find(
    (entry) => entry.id === target.tabId
  )
  const terminalTabId = unifiedTab?.entityId ?? target.tabId
  const layout = state.terminalLayoutsByTabId?.[terminalTabId]
  const leafIds = collectTerminalTabLeafIds(layout)
  const hasSiblingAgent = hasSiblingAgentPaneInTab(
    state,
    terminalTabId,
    target.tabId,
    target.paneKey
  )
  const isMultiPane = leafIds.size > 1 || hasSiblingAgent

  if (!isMultiPane) {
    state.closeUnifiedTab(target.tabId)
    return 'closed-tab'
  }

  const leafId = resolveTargetLeafId(state, terminalTabId, target.tabId, target.paneKey, leafIds)
  if (leafId) {
    if (closeMountedTerminalLeaf(terminalTabId, leafId)) {
      return 'closed-pane'
    }
    const ownershipIndex = createTerminalPtyOwnershipIndex(state)
    if (
      closeUnmountedTerminalSplitPane(
        {
          paneKey: target.paneKey,
          worktreeId: target.worktreeId,
          tabId: terminalTabId,
          leafId
        },
        ownershipIndex
      )
    ) {
      return 'closed-pane'
    }
  }

  // Fallback for split tabs without mounted/indexed layout leaves: retire only the targeted pane's status authority.
  state.retireAgentPaneAuthority?.(target.paneKey)
  return 'retired-pane'
}
