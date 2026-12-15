import {
  capMinimalSidebarReadLedger,
  positiveEventNumber
} from './minimal-sidebar-read-ledger-codec'
export {
  parseMinimalSidebarReadLedger,
  parseMinimalSidebarReadVersions,
  positiveEventNumber
} from './minimal-sidebar-read-ledger-codec'
import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import { agentVerdictDisplayMark } from '../../../../shared/agent-status/lifecycle/agent-main-agent-verdict'
import { parseBotItemEventId } from '../../../../shared/bots/bot-items'
import { minimalSidebarRowSettlementKey } from './minimal-sidebar-row-classification'
import type { MinimalSidebarAttributedItem, MinimalSidebarRow } from './minimal-sidebar-types'

export type MinimalSidebarCompletion = {
  readonly at: number
  readonly startedAt?: number
  readonly paneKey?: string
}

export type MinimalSidebarCompletionEvidence = MinimalSidebarCompletion & {
  readonly source: string
  readonly unread: boolean
}

export type MinimalSidebarReadVersion = MinimalSidebarCompletion & {
  readonly unread: boolean
  readonly manuallyRead?: true
}
export type MinimalSidebarReadEntry = {
  readonly versions: Readonly<Record<string, MinimalSidebarReadVersion>>
  readonly paneKey?: string
  readonly retiredPaneKeys?: readonly string[]
  readonly stopped?: true
  readonly turnInProgress?: true
}
export type MinimalSidebarReadLedger = Readonly<Record<string, MinimalSidebarReadEntry>>

export function agentCompletionEvidence(
  entry: AgentStatusEntry | undefined,
  unread: boolean
): MinimalSidebarCompletionEvidence | undefined {
  if (!entry || entry.state !== 'done' || entry.sessionBoundary || entry.restoredUnconfirmed) {
    return undefined
  }
  const verdict = agentVerdictDisplayMark(entry)
  if (
    verdict !== null ||
    (!unread &&
      entry.mainAgent?.outcome !== 'success' &&
      !(entry.turnEndDisposition === 'identified' && positiveEventNumber(entry.turnEndedAt)))
  ) {
    return undefined
  }
  const at = entry.mainAgent?.stateStartedAt || entry.turnEndedAt || entry.stateStartedAt
  return positiveEventNumber(at)
    ? {
        source: 'turn',
        at,
        unread,
        ...(positiveEventNumber(entry.turnStartedAt) && !entry.structuredHostOwned
          ? { startedAt: entry.turnStartedAt }
          : {})
      }
    : undefined
}

export function itemCompletionEvidence(
  items: readonly MinimalSidebarAttributedItem[]
): MinimalSidebarCompletionEvidence[] {
  const evidence: MinimalSidebarCompletionEvidence[] = []
  for (const { uid, item, unread } of items) {
    const at = item.status === 'done' ? parseBotItemEventId(item.othersLastEventId ?? '') : null
    if (positiveEventNumber(at)) {
      evidence.push({ source: `item:${uid}`, at, unread })
    }
  }
  return evidence
}

function compareVersions(left: MinimalSidebarCompletion, right: MinimalSidebarCompletion): number {
  if (left.startedAt && right.startedAt) {
    return left.startedAt - right.startedAt
  }
  return left.at - right.at
}

function observeRow(
  previous: MinimalSidebarReadEntry | undefined,
  row: MinimalSidebarRow,
  legacyViewedAt: number | undefined
): MinimalSidebarReadEntry | undefined {
  if (row.suppressReadLedger || row.kind === 'closed_session') {
    return previous
  }
  const paneKey = row.completionPaneKey ?? previous?.paneKey
  if (paneKey && previous?.retiredPaneKeys?.includes(paneKey)) {
    return previous
  }
  const paneChanged = Boolean(paneKey && previous?.paneKey && paneKey !== previous.paneKey)
  const turnInProgress =
    row.turnInProgress ?? (row.target.kind === 'session' && row.status === 'working')
  const retiredPaneKeys =
    paneChanged && previous?.paneKey
      ? [...(previous.retiredPaneKeys ?? []), previous.paneKey]
      : previous?.retiredPaneKeys
  let stopped = Boolean(row.endedWithoutCompletion || previous?.stopped)
  let versions = previous?.versions ?? {}
  const turn = versions.turn
  if (turn?.unread && (row.endedWithoutCompletion || (turn.paneKey && turn.paneKey !== paneKey))) {
    versions = { ...versions, turn: { ...turn, unread: false } }
  }
  for (const { source, unread, ...event } of row.completionEvidence ?? []) {
    const next = source === 'turn' && paneKey ? { ...event, paneKey } : event
    if (source === 'turn' && row.endedWithoutCompletion) {
      continue
    }
    const current = versions[source]
    if (
      current &&
      (!next.paneKey || !current.paneKey || next.paneKey === current.paneKey) &&
      compareVersions(next, current) <= 0
    ) {
      continue
    }
    // A newly hydrated stream may already contain history. Subsequent versions are independent of native ack.
    const completionAt = source.startsWith('item:')
      ? row.attributedItems?.find((e) => e.uid === source.slice(5))?.lastActivityAt ||
        row.lastActivityAt
      : next.at
    const initialUnread =
      legacyViewedAt !== undefined &&
      positiveEventNumber(completionAt) &&
      completionAt <= legacyViewedAt
        ? false
        : unread
    const advanced =
      current !== undefined ||
      (source === 'turn' && !paneChanged && previous?.turnInProgress && !turnInProgress)
    versions = { ...versions, [source]: { ...next, unread: advanced || initialUnread } }
    if (source === 'turn') {
      stopped = false
    }
  }
  if (
    previous?.versions === versions &&
    previous.paneKey === paneKey &&
    Boolean(previous.stopped) === stopped &&
    Boolean(previous.turnInProgress) === turnInProgress
  ) {
    return previous
  }
  if (!previous && row.completionEvidence === undefined && !turnInProgress) {
    return undefined
  }
  return {
    versions,
    ...(paneKey ? { paneKey } : {}),
    ...(retiredPaneKeys ? { retiredPaneKeys } : {}),
    ...(stopped ? { stopped: true } : {}),
    ...(turnInProgress ? { turnInProgress: true } : {})
  }
}

export function observeMinimalSidebarRows(
  ledger: MinimalSidebarReadLedger,
  rows: readonly MinimalSidebarRow[],
  legacyViewedRows?: Readonly<Record<string, number>>,
  allLiveRows = true
): MinimalSidebarReadLedger {
  let next: Record<string, MinimalSidebarReadEntry> | undefined
  const activeKeys = allLiveRows ? new Set<string>() : undefined
  for (const row of rows) {
    const key = minimalSidebarRowSettlementKey(row)
    const alias = row.completionAlias
    const exact = (next ?? ledger)[key]
    const provisional = alias && alias !== key ? (next ?? ledger)[alias] : undefined
    activeKeys?.add(key)
    const keyAt = legacyViewedRows?.[key]
    const aliasAt = alias ? legacyViewedRows?.[alias] : undefined
    const entry = observeRow(
      exact ?? provisional,
      row,
      keyAt !== undefined && aliasAt !== undefined ? Math.max(keyAt, aliasAt) : (keyAt ?? aliasAt)
    )
    if (entry && (entry !== exact || provisional)) {
      next ??= { ...ledger }
      if (alias && provisional) {
        delete next[alias]
      }
      delete next[key]
      next[key] = entry
    }
  }
  return activeKeys ? capMinimalSidebarReadLedger(next ?? ledger, activeKeys) : (next ?? ledger)
}

export function projectMinimalSidebarReadState(
  row: MinimalSidebarRow,
  ledger: MinimalSidebarReadLedger
): MinimalSidebarRow {
  if (
    row.status === 'needs_you' ||
    row.status === 'working' ||
    row.status === 'failed' ||
    row.settledState === 'settled' ||
    row.suppressReadLedger
  ) {
    return row
  }
  const entry = ledger[minimalSidebarRowSettlementKey(row)]
  const versions = Object.fromEntries(
    Object.entries(entry?.versions ?? {}).filter(
      ([source, event]) =>
        source !== 'turn' ||
        (!row.endedWithoutCompletion &&
          !entry?.stopped &&
          (!event.paneKey ||
            (event.paneKey === entry?.paneKey &&
              (!row.completionPaneKey || event.paneKey === row.completionPaneKey))))
    )
  )
  const unread = Object.values(versions).some((event) => event.unread)
  return {
    ...row,
    status: unread ? 'done_unread' : 'idle',
    unread,
    readVersions: versions,
    canMarkRead: unread,
    canMarkUnread: !unread && Object.keys(versions).length > 0,
    settledState: unread ? 'unread' : undefined
  }
}

export function updateMinimalSidebarReadState(
  ledger: MinimalSidebarReadLedger,
  row: MinimalSidebarRow,
  unread: boolean
): MinimalSidebarReadLedger {
  const key = minimalSidebarRowSettlementKey(row)
  const entry = ledger[key]
  if (!entry || !row.readVersions) {
    return ledger
  }
  let versions = entry.versions
  for (const [source, seen] of Object.entries(row.readVersions)) {
    const current = entry.versions[source]
    if (
      current &&
      (source !== 'turn' || !entry.stopped) &&
      current.unread !== unread &&
      current.paneKey === seen.paneKey &&
      compareVersions(current, seen) === 0
    ) {
      versions = {
        ...versions,
        [source]: { ...current, unread, manuallyRead: unread ? undefined : true }
      }
    }
  }
  if (versions === entry.versions) {
    return ledger
  }
  const next = { ...ledger }
  delete next[key]
  next[key] = { ...entry, versions }
  return next
}

export function hasNewMinimalSidebarCompletion(
  row: MinimalSidebarRow,
  previous: MinimalSidebarReadEntry['versions']
): boolean {
  return (row.completionEvidence ?? []).some((event) => {
    if (event.source === 'turn' && row.readVersions && !row.readVersions.turn) {
      return false
    }
    const current = previous[event.source]
    return current
      ? compareVersions(event, current) > 0 ||
          Boolean(
            event.source === 'turn' &&
            current.paneKey &&
            row.completionPaneKey &&
            current.paneKey !== row.completionPaneKey
          )
      : event.unread || row.readVersions?.[event.source]?.unread === true
  })
}
