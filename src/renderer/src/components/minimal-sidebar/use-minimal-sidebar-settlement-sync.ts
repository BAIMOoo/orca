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
    const resurfaced: Parameters<typeof resurfaceMinimalSidebarRows>[0][number][] = []
    const resurfacedTopics = new Set(prefs.resurfacedBotTopicKeys)
    const openedTopics = new Set<string>()
    const reopened: string[] = []
    const now = Date.now()
    for (const row of allActiveRows) {
      const key = minimalSidebarRowSettlementKey(row)
      const topic = row.isTopicChat && row.target.kind === 'chat' ? row.target.chat : undefined
      const keepTopicActive = Boolean(topic && (topic.tab === false || topic.closed))
      if (
        prefs.settledRows[key] !== undefined ||
        prefs.settledBotChats[key] !== undefined ||
        (keepTopicActive && !resurfacedTopics.has(key))
      ) {
        resurfaced.push({ key, timestamp: now, promoteToUnsettled: !topic, keepTopicActive })
      }
      // A fresh open tab takes over the resurfaced Topic's lifecycle.
      if (
        topic?.tab === true &&
        !topic.closed &&
        row.botKey &&
        data.freshChatBotKeys.has(row.botKey) &&
        resurfacedTopics.has(key)
      ) {
        openedTopics.add(key)
      }
      if (prefs.closedSessions[key] !== undefined) {
        reopened.push(key)
      }
    }
    resurfaceMinimalSidebarRows(resurfaced, now, openedTopics)
    removeMinimalSidebarClosedSessions(reopened)
  }, [
    allActiveRows,
    data.freshChatBotKeys,
    prefs.closedSessions,
    prefs.resurfacedBotTopicKeys,
    prefs.settledBotChats,
    prefs.settledRows
  ])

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
