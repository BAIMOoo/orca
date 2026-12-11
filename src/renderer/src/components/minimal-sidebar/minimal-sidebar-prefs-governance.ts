import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { capClosedSessionsMap } from './minimal-sidebar-prefs-codec'
import { omitPrefsRecordKey, updateMinimalSidebarPrefs } from './minimal-sidebar-prefs-store'
import type { MinimalSidebarClosedSession } from './minimal-sidebar-types'

export function forgetMinimalSidebarSession(rowId: string, closedSessionKey?: string): void {
  updateMinimalSidebarPrefs((current) => {
    const nextUnsettled = omitPrefsRecordKey(current.unsettledRows, rowId)
    const nextSettled = omitPrefsRecordKey(current.settledRows, rowId)
    const nextClosed = closedSessionKey
      ? omitPrefsRecordKey(current.closedSessions, closedSessionKey)
      : omitPrefsRecordKey(current.closedSessions, rowId)
    if (
      nextUnsettled === current.unsettledRows &&
      nextSettled === current.settledRows &&
      nextClosed === current.closedSessions
    ) {
      return current
    }
    return {
      ...current,
      unsettledRows: nextUnsettled,
      settledRows: nextSettled,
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
    let nextUnsettled = current.unsettledRows
    let nextSettled = current.settledRows
    for (const [key, session] of entries) {
      merged[key] = session
      nextUnsettled = omitPrefsRecordKey(nextUnsettled, key)
      // Once a tab closes into closedSessions, drop its settledRows entry so closed tabs never consume LRU slots of open settled tabs (B27).
      nextSettled = omitPrefsRecordKey(nextSettled, key)
    }
    return {
      ...current,
      unsettledRows: nextUnsettled,
      settledRows: nextSettled,
      closedSessions: capClosedSessionsMap(Object.entries(merged))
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
