import { minimalSidebarRowSettlementKey } from './minimal-sidebar-row-classification'
import type { MinimalSidebarManualOrder, MinimalSidebarRow } from './minimal-sidebar-types'

export type MinimalSidebarOrderGroup =
  | { readonly list: 'projects' | 'bots' | 'unboundBotSessions' | 'personalSessionsInBots' }
  | { readonly list: 'sessionsByProject' | 'topicsByBot'; readonly groupKey: string }

export type MinimalSidebarOrderEntry = {
  readonly key: string
  readonly previousKeys?: readonly string[]
}

export type MinimalSidebarOrderInventory = readonly {
  readonly group: MinimalSidebarOrderGroup
  readonly entries: readonly MinimalSidebarOrderEntry[]
}[]

const EMPTY_ORDER: MinimalSidebarManualOrder = {
  projects: [],
  sessionsByProject: {},
  unboundBotSessions: [],
  bots: [],
  topicsByBot: {},
  personalSessionsInBots: []
}

export function minimalSidebarRowOrderEntry(row: MinimalSidebarRow): MinimalSidebarOrderEntry {
  const key = minimalSidebarRowSettlementKey(row)
  const { target } = row
  if (target.kind !== 'session' || !target.sessionId) {
    return { key }
  }
  const fallback = `tab:${row.hostId}\u0000${target.worktreeId}\u0000${target.tabId}\u0000${target.paneKey}`
  if (!target.isStructuredChat && target.providerSessionId) {
    const paneSuffix = key.startsWith(`session:${row.hostId}\u0000${target.sessionId}\u0000`)
      ? `\u0000${target.paneKey}`
      : ''
    return {
      key: `session:${row.hostId}\u0000${target.providerSessionId}${paneSuffix}`,
      previousKeys: [key, fallback]
    }
  }
  return {
    key,
    previousKeys: [fallback]
  }
}

export function minimalSidebarOrderKeys(
  order: MinimalSidebarManualOrder | undefined,
  group: MinimalSidebarOrderGroup
): readonly string[] {
  const current = order ?? EMPTY_ORDER
  return 'groupKey' in group
    ? Object.hasOwn(current[group.list], group.groupKey)
      ? current[group.list][group.groupKey]!
      : []
    : current[group.list]
}

function withOrderKeys(
  order: MinimalSidebarManualOrder | undefined,
  group: MinimalSidebarOrderGroup,
  keys: readonly string[]
): MinimalSidebarManualOrder {
  const current = order ?? EMPTY_ORDER
  return 'groupKey' in group
    ? { ...current, [group.list]: { ...current[group.list], [group.groupKey]: keys } }
    : { ...current, [group.list]: keys }
}

export function mergeMinimalSidebarOrder(
  stored: readonly string[],
  entries: readonly MinimalSidebarOrderEntry[],
  insert: 'first' | 'last'
): readonly string[] {
  const storedKeys = new Set(stored)
  const replacements = new Map<string, string>()
  const additions = new Set<string>()
  for (const { key, previousKeys } of entries) {
    if (storedKeys.has(key)) {
      continue
    }
    const previousKey = previousKeys?.find((candidate) => storedKeys.has(candidate))
    if (previousKey) {
      replacements.set(previousKey, key)
    } else {
      additions.add(key)
    }
  }
  if (additions.size === 0 && replacements.size === 0) {
    return stored
  }
  const existing = stored.map((key) => replacements.get(key) ?? key)
  return insert === 'first' ? [...additions, ...existing] : [...existing, ...additions]
}

export function registerMinimalSidebarOrder(
  order: MinimalSidebarManualOrder | undefined,
  inventory: MinimalSidebarOrderInventory
): MinimalSidebarManualOrder | undefined {
  let next = order
  for (const { group, entries } of inventory) {
    const previous = minimalSidebarOrderKeys(next, group)
    const insert = group.list === 'projects' || group.list === 'bots' ? 'last' : 'first'
    const keys = mergeMinimalSidebarOrder(previous, entries, insert)
    if (keys !== previous) {
      next = withOrderKeys(next, group, keys)
    }
  }
  return next
}

export function orderMinimalSidebarEntries<T>(
  entries: readonly T[],
  identity: (entry: T) => MinimalSidebarOrderEntry,
  stableInitialOrder: (left: T, right: T) => number,
  stored: readonly string[],
  insert: 'first' | 'last'
): T[] {
  const initial = entries.toSorted(stableInitialOrder)
  const positions = new Map(
    mergeMinimalSidebarOrder(stored, initial.map(identity), insert).map((key, index) => [
      key,
      index
    ])
  )
  return initial.sort(
    (left, right) => positions.get(identity(left).key)! - positions.get(identity(right).key)!
  )
}

export function orderMinimalSidebarRows(
  rows: readonly MinimalSidebarRow[],
  stored: readonly string[]
): MinimalSidebarRow[] {
  return orderMinimalSidebarEntries(
    rows,
    minimalSidebarRowOrderEntry,
    (left, right) => left.id.localeCompare(right.id),
    stored,
    'first'
  )
}

export type MinimalSidebarReorderRequest = {
  readonly group: MinimalSidebarOrderGroup
  readonly visibleKeys: readonly string[]
  readonly activeKey: string
  readonly overKey: string
  readonly query: string
}

export function reorderMinimalSidebarOrder(
  order: MinimalSidebarManualOrder | undefined,
  request: MinimalSidebarReorderRequest
): MinimalSidebarManualOrder | undefined {
  const { group, visibleKeys, activeKey, overKey, query } = request
  if (query.trim() || activeKey === overKey) {
    return order
  }
  const stored = minimalSidebarOrderKeys(order, group)
  const visible = new Set(visibleKeys)
  const slots = stored.filter((key) => visible.has(key))
  const from = slots.indexOf(activeKey)
  const to = slots.indexOf(overKey)
  if (from === -1 || to === -1) {
    return order
  }
  slots.splice(from, 1)
  slots.splice(to, 0, activeKey)
  let index = 0
  return withOrderKeys(
    order,
    group,
    stored.map((key) => (visible.has(key) ? slots[index++]! : key))
  )
}
