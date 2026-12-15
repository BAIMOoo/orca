import { capSettlementMap } from './minimal-sidebar-prefs-codec'
import { omitPrefsRecordKey, updateMinimalSidebarPrefs } from './minimal-sidebar-prefs-store'
import type { MinimalSidebarArchiveBaseline } from './minimal-sidebar-types'

export function markMinimalSidebarRowUnsettled(rowId: string, timestamp = Date.now()): void {
  if (rowId.startsWith('bot-home:')) {
    return
  }
  const stamped = Math.max(1, timestamp)
  updateMinimalSidebarPrefs((current) => ({
    ...current,
    // Exempt active unsettledRows from 200-entry LRU eviction so ready-to-settle items never vanish (A5).
    unsettledRows: { ...current.unsettledRows, [rowId]: stamped },
    settledRows: omitPrefsRecordKey(current.settledRows, rowId),
    settledRowBaselines: omitPrefsRecordKey(current.settledRowBaselines ?? {}, rowId),
    openSettledKeys: current.openSettledKeys.filter((key) => key !== rowId),
    settledBotChats: omitPrefsRecordKey(current.settledBotChats, rowId)
  }))
}

export function restoreMinimalSidebarRowSettlement(
  rowId: string,
  previous: { readonly unsettledAt?: number; readonly settledAt?: number }
): void {
  updateMinimalSidebarPrefs((current) => {
    const nextUnsettled =
      previous.unsettledAt !== undefined
        ? { ...current.unsettledRows, [rowId]: previous.unsettledAt }
        : omitPrefsRecordKey(current.unsettledRows, rowId)
    const protectedSet = new Set(current.openSettledKeys)
    const nextSettled =
      previous.settledAt !== undefined
        ? capSettlementMap(
            Object.entries({ ...current.settledRows, [rowId]: previous.settledAt }),
            protectedSet
          )
        : omitPrefsRecordKey(current.settledRows, rowId)
    return {
      ...current,
      unsettledRows: nextUnsettled,
      settledRows: nextSettled,
      openSettledKeys: current.openSettledKeys.filter((key) => Object.hasOwn(nextSettled, key))
    }
  })
}

export function settleMinimalSidebarRow(
  rowId: string,
  settledAt: number,
  protectedOpenKeys?: ReadonlySet<string>,
  baseline?: MinimalSidebarArchiveBaseline
): void {
  if (rowId.startsWith('bot-home:')) {
    return
  }
  const stamped = Math.max(1, settledAt)
  updateMinimalSidebarPrefs((current) => {
    const nextProtected = new Set<string>()
    for (const key of current.openSettledKeys) {
      if (Object.hasOwn(current.settledRows, key)) {
        nextProtected.add(key)
      }
    }
    if (protectedOpenKeys) {
      for (const key of protectedOpenKeys) {
        if (key === rowId || Object.hasOwn(current.settledRows, key)) {
          nextProtected.add(key)
        }
      }
    }
    const nextSettled = capSettlementMap(
      Object.entries({ ...current.settledRows, [rowId]: stamped }),
      nextProtected
    )
    const openSettledKeys = [...nextProtected].filter((key) => Object.hasOwn(nextSettled, key))
    return {
      ...current,
      resurfacedBotTopicKeys: current.resurfacedBotTopicKeys?.filter((key) => key !== rowId),
      unsettledRows: omitPrefsRecordKey(current.unsettledRows, rowId),
      settledRows: nextSettled,
      settledRowBaselines: {
        ...Object.fromEntries(
          Object.entries(current.settledRowBaselines ?? {}).filter(
            ([key]) => key !== rowId && Object.hasOwn(nextSettled, key)
          )
        ),
        ...(baseline ? { [rowId]: baseline } : {})
      },
      openSettledKeys
    }
  })
}

export function resurfaceMinimalSidebarRows(
  entries: readonly {
    readonly key: string
    readonly timestamp: number
    readonly promoteToUnsettled?: boolean
    readonly keepTopicActive?: boolean
  }[],
  now = Date.now(),
  openedTopicKeys: ReadonlySet<string> = new Set()
): void {
  if (entries.length === 0 && openedTopicKeys.size === 0) {
    return
  }
  updateMinimalSidebarPrefs((current) => {
    const evictKeys = new Set(entries.map((entry) => entry.key))
    const nextSettled = Object.fromEntries(
      Object.entries(current.settledRows).filter(([key]) => !evictKeys.has(key))
    )
    const nextSettledBotChats = Object.fromEntries(
      Object.entries(current.settledBotChats).filter(([key]) => !evictKeys.has(key))
    )
    const nextOpenSettledKeys = current.openSettledKeys.filter((key) => !evictKeys.has(key))
    const resurfacedBotTopicKeys = new Set(current.resurfacedBotTopicKeys)
    for (const key of openedTopicKeys) {
      resurfacedBotTopicKeys.delete(key)
    }
    let nextUnsettled: Record<string, number> | null = null
    for (const entry of entries) {
      if (entry.keepTopicActive) {
        resurfacedBotTopicKeys.add(entry.key)
      }
      if (entry.promoteToUnsettled === false) {
        continue
      }
      nextUnsettled ??= { ...current.unsettledRows }
      const prev = nextUnsettled[entry.key]
      const stamped = Math.max(1, entry.timestamp, now)
      nextUnsettled[entry.key] = prev !== undefined ? Math.max(prev, stamped) : stamped
    }
    return {
      ...current,
      resurfacedBotTopicKeys: [...resurfacedBotTopicKeys],
      unsettledRows: nextUnsettled ?? current.unsettledRows,
      settledRows: nextSettled,
      settledRowBaselines: Object.fromEntries(
        Object.entries(current.settledRowBaselines ?? {}).filter(([key]) => !evictKeys.has(key))
      ),
      openSettledKeys: nextOpenSettledKeys,
      settledBotChats: nextSettledBotChats
    }
  })
}

/** Keeps open-settled exemption keys in sync when open tabs close without creating closedSessions entries (B27). */
export function syncMinimalSidebarOpenSettledKeys(
  openKeys: ReadonlySet<string>,
  onlyDropKeys?: ReadonlySet<string>
): void {
  updateMinimalSidebarPrefs((current) => {
    if (current.openSettledKeys.length === 0) {
      return current
    }
    const retained = onlyDropKeys
      ? current.openSettledKeys.filter(
          (key) => !onlyDropKeys.has(key) && Object.hasOwn(current.settledRows, key)
        )
      : current.openSettledKeys.filter(
          (key) => openKeys.has(key) && Object.hasOwn(current.settledRows, key)
        )
    if (retained.length === current.openSettledKeys.length) {
      return current
    }
    return {
      ...current,
      openSettledKeys: retained,
      settledRows: capSettlementMap(Object.entries(current.settledRows), new Set(retained))
    }
  })
}
