import { useLayoutEffect } from 'react'
import { useAppStore } from '@/store/index'
import { agentCompletionEvidence } from './minimal-sidebar-read-ledger'
import { recordMinimalSidebarReadEvidence } from './minimal-sidebar-prefs-read'
import {
  isEndedWithoutCompletion,
  isMinimalSidebarPaneUnread
} from './use-minimal-sidebar-workspace-sessions'
import type { MinimalSidebarRow } from './minimal-sidebar-types'

export function useMinimalSidebarReadEvidence(rows: readonly MinimalSidebarRow[]): void {
  useLayoutEffect(() => {
    recordMinimalSidebarReadEvidence(rows)
    // Observe store writes before React batches native completion and acknowledgement.
    return useAppStore.subscribe((state, previous) => {
      if (
        state.agentStatusByPaneKey === previous.agentStatusByPaneKey &&
        state.unreadAgentCompletionPanes === previous.unreadAgentCompletionPanes &&
        state.manuallyUnreadTurnsByPaneKey === previous.manuallyUnreadTurnsByPaneKey
      ) {
        return
      }
      const changes: MinimalSidebarRow[] = []
      for (const row of rows) {
        const paneKey =
          row.target.kind === 'session'
            ? row.target.paneKey
            : row.kind === 'bot_home'
              ? row.completionPaneKey
              : undefined
        if (!paneKey || row.suppressReadLedger) {
          continue
        }
        const entry = state.agentStatusByPaneKey.get(paneKey)
        const unread = isMinimalSidebarPaneUnread(state, paneKey)
        if (
          !entry ||
          (entry === previous.agentStatusByPaneKey.get(paneKey) &&
            (!unread || isMinimalSidebarPaneUnread(previous, paneKey)))
        ) {
          continue
        }
        if (
          row.target.kind === 'session' &&
          entry.worktreeId &&
          entry.worktreeId !== row.target.worktreeId
        ) {
          continue
        }
        const event = agentCompletionEvidence(entry, unread)
        changes.push({
          ...row,
          endedWithoutCompletion: isEndedWithoutCompletion(entry),
          completionEvidence: event ? [event] : []
        })
      }
      if (changes.length > 0) {
        recordMinimalSidebarReadEvidence(changes)
      }
    })
  }, [rows])
}
