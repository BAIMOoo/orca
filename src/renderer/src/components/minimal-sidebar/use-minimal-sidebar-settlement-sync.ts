import { useEffect, useMemo, useRef } from 'react'
import { useAppStore } from '@/store/index'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import { collectConfirmedClosedOpenSettledKeys } from './minimal-sidebar-prefs-records'
import { minimalSidebarRowSettlementKey } from './minimal-sidebar-row-classification'
import {
  buildSettledBotChatMetaEntry,
  recordMinimalSidebarSettledBotChats,
  removeMinimalSidebarClosedSessions,
  resurfaceMinimalSidebarRows,
  syncMinimalSidebarOpenSettledKeys
} from './minimal-sidebar-prefs'
import type { MinimalSidebarPrefs, MinimalSidebarRow } from './minimal-sidebar-types'
import type { MinimalSidebarData } from './use-minimal-sidebar-data'

export function useMinimalSidebarOpenSettlementKeys(
  data: MinimalSidebarData,
  allLiveRows: readonly MinimalSidebarRow[],
  openSettledKeys: readonly string[]
): ReadonlySet<string> {
  const hydrationSucceeded = useAppStore((s) => s.hydrationSucceeded)
  const prevOpenSessionsRef = useRef<ReadonlyMap<string, readonly string[]>>(new Map())

  const openRowSettlementKeys = useMemo<ReadonlySet<string>>(
    () =>
      new Set(
        allLiveRows
          .filter(
            (row) =>
              row.target.kind !== 'chat' || !row.target.chat.closed || Boolean(row.target.chat.tab)
          )
          .map((row) => minimalSidebarRowSettlementKey(row))
      ),
    [allLiveRows]
  )
  useEffect(() => {
    const prevOpenSessions = prevOpenSessionsRef.current
    const nextOpenSessions = new Map<string, readonly string[]>()
    for (const row of data.sessionRows) {
      if (row.target.kind === 'session') {
        nextOpenSessions.set(minimalSidebarRowSettlementKey(row), [
          composeWorktreeHostIdentity(row.target.hostId, row.target.worktreeId),
          composeWorktreeHostIdentity(row.hostId, row.target.worktreeId)
        ])
      }
    }
    prevOpenSessionsRef.current = nextOpenSessions
    if (openSettledKeys.length === 0) {
      return
    }
    // Remove openSettledKeys ONLY on positive closure evidence; never overwrite during phased startup (B27).
    const confirmedClosed = collectConfirmedClosedOpenSettledKeys({
      openSettledKeys,
      openRowSettlementKeys,
      prevOpenSessions,
      loadedWorkspaceIdentities: data.loadedWorkspaceIdentities,
      freshChatBotKeys: data.freshChatBotKeys,
      liveChatsByBotKey: data.liveChatsByBotKey,
      hydrationSucceeded,
      unifiedTabsByWorktree: useAppStore.getState().unifiedTabsByWorktree
    })
    if (confirmedClosed.size > 0) {
      syncMinimalSidebarOpenSettledKeys(openRowSettlementKeys, confirmedClosed)
    }
  }, [
    data.freshChatBotKeys,
    data.liveChatsByBotKey,
    data.loadedWorkspaceIdentities,
    data.sessionRows,
    hydrationSucceeded,
    openRowSettlementKeys,
    openSettledKeys
  ])

  return openRowSettlementKeys
}

export function useMinimalSidebarArchiveSync(
  data: MinimalSidebarData,
  prefs: MinimalSidebarPrefs,
  allActiveRows: readonly MinimalSidebarRow[],
  settledTopicChats: readonly MinimalSidebarRow[]
): void {
  useEffect(() => {
    const resurfaced: { key: string; timestamp: number; promoteToUnsettled: boolean }[] = []
    const reopened: string[] = []
    for (const row of allActiveRows) {
      const key = minimalSidebarRowSettlementKey(row)
      if (prefs.settledRows[key] !== undefined || prefs.settledBotChats[key] !== undefined) {
        resurfaced.push({ key, timestamp: Date.now(), promoteToUnsettled: true })
      }
      if (prefs.closedSessions[key] !== undefined) {
        reopened.push(key)
      }
    }
    resurfaceMinimalSidebarRows(resurfaced)
    removeMinimalSidebarClosedSessions(reopened)
  }, [allActiveRows, prefs.closedSessions, prefs.settledBotChats, prefs.settledRows])

  const stalePersistedBotChatKeys = useMemo(() => {
    const stale: string[] = []
    for (const [key, meta] of Object.entries(prefs.settledBotChats)) {
      const liveChats = data.freshChatBotKeys.has(meta.botKey)
        ? data.liveChatsByBotKey.get(meta.botKey)
        : undefined
      if (liveChats && !liveChats.some((chat) => chat.chatId === meta.chatId)) {
        stale.push(key)
      }
    }
    return stale
  }, [data.freshChatBotKeys, data.liveChatsByBotKey, prefs.settledBotChats])

  useEffect(() => {
    const entries = settledTopicChats
      .map((row) => buildSettledBotChatMetaEntry(row))
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    if (entries.length > 0 || stalePersistedBotChatKeys.length > 0) {
      recordMinimalSidebarSettledBotChats(entries, stalePersistedBotChatKeys)
    }
  }, [stalePersistedBotChatKeys, settledTopicChats])
}
