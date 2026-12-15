import {
  observeMinimalSidebarRows,
  updateMinimalSidebarReadState
} from './minimal-sidebar-read-ledger'
import { readMinimalSidebarPrefs, updateMinimalSidebarPrefs } from './minimal-sidebar-prefs-store'
import { minimalSidebarRowSettlementKey } from './minimal-sidebar-row-classification'
import type { MinimalSidebarRow } from './minimal-sidebar-types'

export function recordMinimalSidebarReadEvidence(rows: readonly MinimalSidebarRow[]): void {
  updateMinimalSidebarPrefs((prefs) => {
    const current = prefs.readLedger ?? {}
    const readLedger = observeMinimalSidebarRows(current, rows, prefs.legacyViewedRows)
    if (readLedger === current) {
      return prefs
    }
    const legacyViewedRows = Object.fromEntries(
      Object.entries(prefs.legacyViewedRows ?? {}).filter(([key]) => !readLedger[key])
    )
    return { ...prefs, readLedger, legacyViewedRows }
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
