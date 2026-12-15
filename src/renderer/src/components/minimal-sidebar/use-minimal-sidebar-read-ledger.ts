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
    recordMinimalSidebarReadEvidence(rows, true)
    const statuses = useAppStore.getState().agentStatusByPaneKey
    const tracked = rows.flatMap((row) => {
      const paneKey =
        row.target.kind === 'session'
          ? row.target.paneKey
          : row.kind === 'bot_home' || row.kind === 'chat'
            ? row.completionPaneKey
            : undefined
      return paneKey && !row.suppressReadLedger
        ? [{ row, paneKey, entry: statuses.get(paneKey) }]
        : []
    })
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
      for (const observed of tracked) {
        const { row, paneKey, entry: lastEntry } = observed
        const entry = state.agentStatusByPaneKey.get(paneKey)
        // Both store snapshots share the live status map.
        observed.entry = entry
        const unread = isMinimalSidebarPaneUnread(state, paneKey)
        if (
          !entry ||
          (entry === lastEntry && (!unread || isMinimalSidebarPaneUnread(previous, paneKey)))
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
          turnInProgress: entry.state === 'working',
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
