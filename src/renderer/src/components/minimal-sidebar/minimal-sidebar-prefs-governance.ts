import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { collectChatFailedWorkerIds } from './minimal-sidebar-settlement'
import { minimalSidebarHeldCloses } from './minimal-sidebar-close-recovery'
import { capClosedSessionsMap, capSettledBotChatsMap } from './minimal-sidebar-prefs-codec'
import { omitPrefsRecordKey, updateMinimalSidebarPrefs } from './minimal-sidebar-prefs-store'
import type {
  MinimalSidebarClosedSession,
  MinimalSidebarRow,
  MinimalSidebarSettledBotChatMeta
} from './minimal-sidebar-types'
import {
  isMinimalSidebarHomeChat,
  minimalSidebarRowSettlementKey
} from './minimal-sidebar-row-classification'

export function buildSettledBotChatMetaEntry(
  row: MinimalSidebarRow,
  settledAt?: number
): readonly [string, MinimalSidebarSettledBotChatMeta] | null {
  if (row.target.kind !== 'chat' || !row.botKey || isMinimalSidebarHomeChat(row)) {
    return null
  }
  const key = minimalSidebarRowSettlementKey(row)
  let settledFailedCount =
    row.settledFailedCount !== undefined && row.settledFailedCount > 0
      ? row.settledFailedCount
      : undefined
  let settledFailedWorkerIds =
    row.settledFailedWorkerIds && row.settledFailedWorkerIds.length > 0
      ? row.settledFailedWorkerIds
      : undefined
  if (settledFailedCount === undefined && row.status === 'failed') {
    const workerIds = collectChatFailedWorkerIds(row.target.chat, row.target.bot.hostId)
    settledFailedCount = Math.max(1, workerIds.length)
    if (workerIds.length > 0) {
      settledFailedWorkerIds = workerIds
    }
  }
  return [
    key,
    {
      chatId: row.target.chat.chatId,
      botKey: row.botKey,
      botId: row.target.bot.id,
      botName: row.botName ?? row.target.bot.name,
      hostId: row.target.bot.hostId,
      title: row.title,
      origin: row.target.chat.origin,
      ...(row.target.chat.originLabel ? { originLabel: row.target.chat.originLabel } : {}),
      ...(row.path ? { path: row.path } : {}),
      settledAt: settledAt ?? row.settledAt ?? row.lastActivityAt,
      archiveBaseline: row.archiveBaseline ?? {
        activityEventAt: row.activityEventAt,
        versions: row.readVersions
      },
      ...(settledFailedCount !== undefined ? { settledFailedCount } : {}),
      ...(settledFailedWorkerIds ? { settledFailedWorkerIds } : {})
    }
  ]
}

export function forgetMinimalSidebarSession(rowId: string, closedSessionKey?: string): void {
  minimalSidebarHeldCloses.forget(rowId, closedSessionKey ?? rowId)
  updateMinimalSidebarPrefs((current) => {
    const nextUnsettled = omitPrefsRecordKey(current.unsettledRows, rowId)
    const nextSettled = omitPrefsRecordKey(current.settledRows, rowId)
    const resurfacedBotTopicKeys = current.resurfacedBotTopicKeys?.filter((key) => key !== rowId)
    const ledger = current.readLedger ?? {}
    const readLedger = omitPrefsRecordKey(
      omitPrefsRecordKey(ledger, rowId),
      closedSessionKey ?? rowId
    )
    const baselines = current.settledRowBaselines ?? {}
    const nextBaselines = omitPrefsRecordKey(baselines, rowId)
    const nextSettledBotChats = omitPrefsRecordKey(current.settledBotChats, rowId)
    const nextOpenSettledKeys = current.openSettledKeys.filter(
      (key) => key !== rowId && key !== closedSessionKey
    )
    const nextClosed = closedSessionKey
      ? omitPrefsRecordKey(current.closedSessions, closedSessionKey)
      : omitPrefsRecordKey(current.closedSessions, rowId)
    if (
      nextUnsettled === current.unsettledRows &&
      nextSettled === current.settledRows &&
      resurfacedBotTopicKeys?.length === current.resurfacedBotTopicKeys?.length &&
      readLedger === ledger &&
      nextBaselines === baselines &&
      nextSettledBotChats === current.settledBotChats &&
      nextOpenSettledKeys.length === current.openSettledKeys.length &&
      nextClosed === current.closedSessions
    ) {
      return current
    }
    return {
      ...current,
      resurfacedBotTopicKeys,
      unsettledRows: nextUnsettled,
      settledRows: nextSettled,
      openSettledKeys: nextOpenSettledKeys,
      settledBotChats: nextSettledBotChats,
      settledRowBaselines: nextBaselines,
      readLedger,
      closedSessions: nextClosed
    }
  })
}

export function recordMinimalSidebarClosedSessions(
  entries: readonly (readonly [string, MinimalSidebarClosedSession])[]
): void {
  if (entries.length === 0) {
    return
  }
  updateMinimalSidebarPrefs((current) => {
    const merged: Record<string, MinimalSidebarClosedSession> = { ...current.closedSessions }
    const closingKeys = new Set<string>()
    let nextUnsettled = current.unsettledRows
    let nextSettled = current.settledRows
    for (const [key, session] of entries) {
      if (key.startsWith('bot-home:')) {
        continue
      }
      merged[key] = session
      closingKeys.add(key)
      nextUnsettled = omitPrefsRecordKey(nextUnsettled, key)
      // Once a tab closes into closedSessions, drop its settledRows entry so closed tabs never consume LRU slots of open settled tabs (B27).
      nextSettled = omitPrefsRecordKey(nextSettled, key)
    }
    return {
      ...current,
      unsettledRows: nextUnsettled,
      settledRows: nextSettled,
      openSettledKeys: current.openSettledKeys.filter((key) => !closingKeys.has(key)),
      settledRowBaselines: Object.fromEntries(
        Object.entries(current.settledRowBaselines ?? {}).filter(([key]) => !closingKeys.has(key))
      ),
      closedSessions: capClosedSessionsMap(Object.entries(merged))
    }
  })
}

function stringArraysEqual(
  left: readonly string[] | undefined,
  right: readonly string[] | undefined
): boolean {
  if (left === right) {
    return true
  }
  if (!left || !right || left.length !== right.length) {
    return false
  }
  return left.every((value, index) => value === right[index])
}

function settledBotChatMetaEqual(
  prev: MinimalSidebarSettledBotChatMeta | undefined,
  next: MinimalSidebarSettledBotChatMeta
): boolean {
  return (
    prev !== undefined &&
    prev.chatId === next.chatId &&
    prev.botKey === next.botKey &&
    prev.botId === next.botId &&
    prev.botName === next.botName &&
    prev.hostId === next.hostId &&
    prev.title === next.title &&
    prev.origin === next.origin &&
    prev.originLabel === next.originLabel &&
    prev.path === next.path &&
    prev.settledAt === next.settledAt &&
    JSON.stringify(prev.archiveBaseline) === JSON.stringify(next.archiveBaseline) &&
    prev.settledFailedCount === next.settledFailedCount &&
    stringArraysEqual(prev.settledFailedWorkerIds, next.settledFailedWorkerIds)
  )
}

function settledBotChatsMapsEqual(
  left: Readonly<Record<string, MinimalSidebarSettledBotChatMeta>>,
  right: Readonly<Record<string, MinimalSidebarSettledBotChatMeta>>
): boolean {
  const rightEntries = Object.entries(right)
  if (Object.keys(left).length !== rightEntries.length) {
    return false
  }
  for (const [key, nextMeta] of rightEntries) {
    if (!Object.hasOwn(left, key) || !settledBotChatMetaEqual(left[key], nextMeta)) {
      return false
    }
  }
  return true
}

/**
 * Persists lightweight settled Bot Topic metadata so global Settled chats survives collapse/pause/20-cap (B18).
 * Compares the final post-cap map against current prefs before publishing to prevent >200-topic update loops (P0).
 */
export function recordMinimalSidebarSettledBotChats(
  entries: readonly (readonly [string, MinimalSidebarSettledBotChatMeta])[],
  pruneKeys?: readonly string[]
): void {
  if (entries.length === 0 && (!pruneKeys || pruneKeys.length === 0)) {
    return
  }
  updateMinimalSidebarPrefs((current) => {
    const merged: Record<string, MinimalSidebarSettledBotChatMeta> = { ...current.settledBotChats }
    if (pruneKeys) {
      for (const key of pruneKeys) {
        delete merged[key]
      }
    }
    for (const [key, meta] of entries) {
      if (key.startsWith('bot-home:')) {
        continue
      }
      const prev = merged[key]
      const inherited =
        prev?.settledAt === meta.settledAt && !meta.archiveBaseline && prev.archiveBaseline
          ? { ...meta, archiveBaseline: prev.archiveBaseline }
          : meta
      const inheritPrevFailure =
        prev !== undefined &&
        meta.settledFailedCount === undefined &&
        prev.settledFailedCount !== undefined &&
        prev.settledAt === meta.settledAt
      merged[key] = inheritPrevFailure
        ? {
            ...inherited,
            settledFailedCount: prev.settledFailedCount,
            ...(prev.settledFailedWorkerIds
              ? { settledFailedWorkerIds: prev.settledFailedWorkerIds }
              : {})
          }
        : inherited
    }
    const cappedNext = capSettledBotChatsMap(Object.entries(merged))
    if (settledBotChatsMapsEqual(current.settledBotChats, cappedNext)) {
      return current
    }
    return {
      ...current,
      settledBotChats: cappedNext
    }
  })
}

export function removeMinimalSidebarClosedSessions(keys: readonly string[]): void {
  if (keys.length === 0) {
    return
  }
  updateMinimalSidebarPrefs((current) => {
    const drop = new Set(keys)
    const remaining = Object.entries(current.closedSessions).filter(([key]) => !drop.has(key))
    if (remaining.length === Object.keys(current.closedSessions).length) {
      return current
    }
    return { ...current, closedSessions: Object.fromEntries(remaining) }
  })
}

export function setMinimalSidebarDeviceAlias(hostId: ExecutionHostId, alias: string): void {
  const trimmed = alias.trim()
  updateMinimalSidebarPrefs((current) => {
    if (!trimmed) {
      return Object.hasOwn(current.deviceAliases, hostId)
        ? { ...current, deviceAliases: omitPrefsRecordKey(current.deviceAliases, hostId) }
        : current
    }
    if (current.deviceAliases[hostId] === trimmed) {
      return current
    }
    return { ...current, deviceAliases: { ...current.deviceAliases, [hostId]: trimmed } }
  })
}

export const clearMinimalSidebarDeviceAlias = (hostId: ExecutionHostId): void =>
  setMinimalSidebarDeviceAlias(hostId, '')

export function hideMinimalSidebarDevice(hostId: ExecutionHostId): void {
  if (hostId === LOCAL_EXECUTION_HOST_ID) {
    return
  }
  updateMinimalSidebarPrefs((current) => ({
    ...current,
    activeDevice: current.activeDevice === hostId ? 'all' : current.activeDevice,
    hiddenHostIds: current.hiddenHostIds.includes(hostId)
      ? current.hiddenHostIds
      : [...current.hiddenHostIds, hostId],
    unhiddenHostIds: current.unhiddenHostIds.filter((id) => id !== hostId)
  }))
}

export function unhideMinimalSidebarDevice(hostId: ExecutionHostId): void {
  if (hostId === LOCAL_EXECUTION_HOST_ID) {
    return
  }
  updateMinimalSidebarPrefs((current) => ({
    ...current,
    hiddenHostIds: current.hiddenHostIds.filter((id) => id !== hostId),
    unhiddenHostIds: current.unhiddenHostIds.includes(hostId)
      ? current.unhiddenHostIds
      : [...current.unhiddenHostIds, hostId]
  }))
}
