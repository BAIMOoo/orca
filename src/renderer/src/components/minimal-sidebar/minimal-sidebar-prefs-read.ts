import {
  observeMinimalSidebarRows,
  updateMinimalSidebarReadState
} from './minimal-sidebar-read-ledger'
import { readMinimalSidebarPrefs, updateMinimalSidebarPrefs } from './minimal-sidebar-prefs-store'
import { minimalSidebarRowSettlementKey } from './minimal-sidebar-row-classification'
import type { MinimalSidebarRow } from './minimal-sidebar-types'

export function recordMinimalSidebarReadEvidence(
  rows: readonly MinimalSidebarRow[],
  allLiveRows = false
): void {
  updateMinimalSidebarPrefs((prefs) => {
    const current = prefs.readLedger ?? {}
    const readLedger = observeMinimalSidebarRows(current, rows, prefs.legacyViewedRows, allLiveRows)
    const migratedAliases = new Set<string>()
    for (const row of rows) {
      if (
        row.completionAlias &&
        prefs.legacyViewedRows?.[row.completionAlias] !== undefined &&
        readLedger[minimalSidebarRowSettlementKey(row)]
      ) {
        migratedAliases.add(row.completionAlias)
      }
    }
    const viewed = Object.entries(prefs.legacyViewedRows ?? {})
    const unmigrated = viewed.filter(([key]) => !readLedger[key] && !migratedAliases.has(key))
    if (readLedger === current && viewed.length === unmigrated.length) {
      return prefs
    }
    return { ...prefs, readLedger, legacyViewedRows: Object.fromEntries(unmigrated) }
  })
}

export function writeMinimalSidebarRowReadState(row: MinimalSidebarRow, unread: boolean): void {
  updateMinimalSidebarPrefs((prefs) => {
    const current = prefs.readLedger ?? {}
    const readLedger = updateMinimalSidebarReadState(current, row, unread)
    return readLedger === current ? prefs : { ...prefs, readLedger }
  })
}

export function captureMinimalSidebarRowReadVersions(row: MinimalSidebarRow): MinimalSidebarRow {
  recordMinimalSidebarReadEvidence([row])
  const key = minimalSidebarRowSettlementKey(row)
  return {
    ...row,
    readVersions:
      row.readVersions ??
      row.archiveBaseline?.versions ??
      readMinimalSidebarPrefs().readLedger?.[key]?.versions
  }
}

function writeMinimalSidebarReadAction(row: MinimalSidebarRow, unread: boolean): boolean {
  let changed = false
  updateMinimalSidebarPrefs((prefs) => {
    const current = prefs.readLedger ?? {}
    const readLedger = updateMinimalSidebarReadState(current, row, unread)
    changed = readLedger !== current
    return changed ? { ...prefs, readLedger } : prefs
  })
  return changed
}

export function markMinimalSidebarRowRead(row: MinimalSidebarRow): boolean {
  return (
    row.status === 'done_unread' &&
    row.canMarkRead === true &&
    row.settledState !== 'settled' &&
    writeMinimalSidebarReadAction(row, false)
  )
}

export function markMinimalSidebarRowUnread(row: MinimalSidebarRow): boolean {
  return (
    row.status === 'idle' &&
    row.canMarkUnread === true &&
    row.settledState !== 'settled' &&
    writeMinimalSidebarReadAction(row, true)
  )
}
