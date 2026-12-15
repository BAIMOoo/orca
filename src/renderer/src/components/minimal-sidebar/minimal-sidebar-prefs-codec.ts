import { parseMinimalSidebarReadLedger } from './minimal-sidebar-read-ledger'
import {
  LOCAL_EXECUTION_HOST_ID,
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import {
  capClosedSessionsMap,
  capSettledBotChatsMap,
  MAX_MINIMAL_SIDEBAR_CLOSED_SESSIONS,
  MAX_MINIMAL_SIDEBAR_SETTLED_BOT_CHATS,
  parseArchiveBaselines,
  parseClosedSessionsMap,
  parseSettledBotChatsMap
} from './minimal-sidebar-prefs-records'
import type {
  MinimalSidebarDeviceScope,
  MinimalSidebarFolds,
  MinimalSidebarManualOrder,
  MinimalSidebarPrefs
} from './minimal-sidebar-types'

export {
  capClosedSessionsMap,
  capSettledBotChatsMap,
  MAX_MINIMAL_SIDEBAR_CLOSED_SESSIONS,
  MAX_MINIMAL_SIDEBAR_SETTLED_BOT_CHATS
}

export const MINIMAL_SIDEBAR_PREFS_VERSION = 4
export const MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS = 200

export const DEFAULT_MINIMAL_SIDEBAR_FOLDS: MinimalSidebarFolds = {
  archive: false,
  settledBotChats: false,
  inactiveBots: false,
  openBotKeys: {},
  hasExplicitBotFolds: false,
  collapsedProjectKeys: {}
}

export const DEFAULT_MINIMAL_SIDEBAR_PREFS: MinimalSidebarPrefs = {
  version: MINIMAL_SIDEBAR_PREFS_VERSION,
  view: 'status',
  fuseProjectBots: true,
  activeDevice: 'all',
  folds: DEFAULT_MINIMAL_SIDEBAR_FOLDS,
  unsettledRows: {},
  settledRows: {},
  openSettledKeys: [],
  settledBotChats: {},
  closedSessions: {},
  deviceAliases: {},
  hiddenHostIds: [],
  unhiddenHostIds: []
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function normalizeMinimalSidebarSplitRatio(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0.15, Math.min(0.85, value))
    : undefined
}

function parseSplitRatio(value: unknown): MinimalSidebarPrefs['splitRatio'] {
  if (!isRecord(value)) {
    return undefined
  }
  const bots = normalizeMinimalSidebarSplitRatio(value.bots)
  const status = normalizeMinimalSidebarSplitRatio(value.status)
  if (bots === undefined && status === undefined) {
    return undefined
  }
  return {
    ...(bots !== undefined ? { bots } : {}),
    ...(status !== undefined ? { status } : {})
  }
}

export function parseMinimalSidebarEnabled(raw: string | null): boolean {
  return raw === 'true'
}

function parseDeviceScope(value: unknown): MinimalSidebarDeviceScope {
  if (typeof value !== 'string' || value === 'all') {
    return 'all'
  }
  return parseExecutionHostId(value)?.id ?? 'all'
}

function parseOrderLists(value: unknown): Readonly<Record<string, readonly string[]>> {
  return isRecord(value)
    ? Object.fromEntries(
        Object.entries(value)
          .filter(([, entries]) => Array.isArray(entries))
          .map(([key, entries]) => [key, parseUniqueStringList(entries)])
      )
    : {}
}

function parseManualOrder(value: unknown): MinimalSidebarManualOrder | undefined {
  if (!isRecord(value)) {
    return undefined
  }
  return {
    projects: parseUniqueStringList(value.projects),
    sessionsByProject: parseOrderLists(value.sessionsByProject),
    unboundBotSessions: parseUniqueStringList(value.unboundBotSessions),
    bots: parseUniqueStringList(value.bots),
    topicsByBot: parseOrderLists(value.topicsByBot),
    personalSessionsInBots: parseUniqueStringList(value.personalSessionsInBots)
  }
}

function parseBooleanMap(value: unknown): Readonly<Record<string, boolean>> {
  if (!isRecord(value)) {
    return {}
  }
  const result: Record<string, boolean> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'boolean') {
      result[key] = entry
    }
  }
  return result
}

function parseUniqueStringList(value: unknown): readonly string[] {
  if (!Array.isArray(value)) {
    return []
  }
  const seen = new Set<string>()
  const result: string[] = []
  for (const entry of value) {
    if (typeof entry === 'string' && entry.length > 0 && !seen.has(entry)) {
      seen.add(entry)
      result.push(entry)
    }
  }
  return result
}

export function capSettlementMap(
  entries: readonly (readonly [string, number])[],
  protectedKeys?: ReadonlySet<string>
): Record<string, number> {
  if (!protectedKeys || protectedKeys.size === 0) {
    if (entries.length <= MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS) {
      return Object.fromEntries(entries)
    }
    const sorted = [...entries].sort(
      (left, right) => right[1] - left[1] || left[0].localeCompare(right[0])
    )
    return Object.fromEntries(sorted.slice(0, MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS))
  }
  // Keep every currently open/live row exempt from historical settledRows LRU eviction (B27).
  const retained: (readonly [string, number])[] = []
  const historical: (readonly [string, number])[] = []
  for (const entry of entries) {
    if (protectedKeys.has(entry[0])) {
      retained.push(entry)
    } else {
      historical.push(entry)
    }
  }
  if (historical.length > MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS) {
    historical.sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    historical.length = MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS
  }
  return Object.fromEntries([...retained, ...historical])
}

function parseSettlementTimestampMap(
  value: unknown,
  capped: boolean,
  protectedKeys?: ReadonlySet<string>
): Readonly<Record<string, number>> {
  if (!isRecord(value)) {
    return {}
  }
  const entries: [string, number][] = []
  for (const [key, entry] of Object.entries(value)) {
    if (
      !key.startsWith('bot-home:') &&
      typeof entry === 'number' &&
      Number.isFinite(entry) &&
      entry > 0
    ) {
      entries.push([key, entry])
    }
  }
  return capped ? capSettlementMap(entries, protectedKeys) : Object.fromEntries(entries)
}

function parseDeviceAliases(value: unknown): Readonly<Record<string, string>> {
  if (!isRecord(value)) {
    return {}
  }
  const result: Record<string, string> = {}
  for (const [key, raw] of Object.entries(value)) {
    const parsedHost = parseExecutionHostId(key)?.id
    if (parsedHost && typeof raw === 'string' && raw.trim().length > 0) {
      result[parsedHost] = raw.trim()
    }
  }
  return result
}

function parseHostIdList(value: unknown, allowLocal: boolean): readonly ExecutionHostId[] {
  if (!Array.isArray(value)) {
    return []
  }
  const seen = new Set<ExecutionHostId>()
  const result: ExecutionHostId[] = []
  for (const entry of value) {
    if (typeof entry !== 'string') {
      continue
    }
    const hostId = parseExecutionHostId(entry)?.id
    if (!hostId || (!allowLocal && hostId === LOCAL_EXECUTION_HOST_ID) || seen.has(hostId)) {
      continue
    }
    seen.add(hostId)
    result.push(hostId)
  }
  return result
}

export function parseMinimalSidebarPrefs(raw: string | null): MinimalSidebarPrefs {
  if (!raw) {
    return DEFAULT_MINIMAL_SIDEBAR_PREFS
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed)) {
      return DEFAULT_MINIMAL_SIDEBAR_PREFS
    }
    const rawFolds = isRecord(parsed.folds) ? parsed.folds : {}
    const storedVersion = typeof parsed.version === 'number' ? parsed.version : 1
    const isV2Plus = storedVersion >= 2
    const isV3Plus = storedVersion >= 3
    const isV4Plus = storedVersion >= 4
    const unsettledRows = isV2Plus ? parseSettlementTimestampMap(parsed.unsettledRows, false) : {}
    const manualOrder = parseManualOrder(parsed.manualOrder)
    const splitRatio = parseSplitRatio(parsed.splitRatio)
    const hasOpenSettledKeysField = isV3Plus && Array.isArray(parsed.openSettledKeys)
    const rawOpenSettledKeys = hasOpenSettledKeysField
      ? parseUniqueStringList(parsed.openSettledKeys).filter((key) => !key.startsWith('bot-home:'))
      : []
    // Keep legacy settlements uncapped until hydration confirms which tabs are open.
    const settledRows = isV2Plus
      ? parseSettlementTimestampMap(
          parsed.settledRows,
          hasOpenSettledKeysField,
          new Set(rawOpenSettledKeys)
        )
      : {}
    const openSettledKeys = hasOpenSettledKeysField
      ? rawOpenSettledKeys.filter((key) => Object.hasOwn(settledRows, key))
      : Object.keys(settledRows)

    return {
      version: MINIMAL_SIDEBAR_PREFS_VERSION,
      ...(manualOrder ? { manualOrder } : {}),
      view: parsed.view === 'bots' || parsed.view === 'working' ? parsed.view : 'status',
      ...(splitRatio ? { splitRatio } : {}),
      fuseProjectBots:
        typeof parsed.fuseProjectBots === 'boolean'
          ? parsed.fuseProjectBots
          : DEFAULT_MINIMAL_SIDEBAR_PREFS.fuseProjectBots,
      activeDevice: parseDeviceScope(parsed.activeDevice),
      folds: {
        archive:
          isV2Plus && typeof rawFolds.archive === 'boolean'
            ? rawFolds.archive
            : DEFAULT_MINIMAL_SIDEBAR_FOLDS.archive,
        settledBotChats:
          isV3Plus && typeof rawFolds.settledBotChats === 'boolean'
            ? rawFolds.settledBotChats
            : DEFAULT_MINIMAL_SIDEBAR_FOLDS.settledBotChats,
        inactiveBots:
          isV2Plus && typeof rawFolds.inactiveBots === 'boolean'
            ? rawFolds.inactiveBots
            : DEFAULT_MINIMAL_SIDEBAR_FOLDS.inactiveBots,
        ...(typeof rawFolds.unboundBotSessions === 'boolean'
          ? { unboundBotSessions: rawFolds.unboundBotSessions }
          : {}),
        ...(typeof rawFolds.personalProjectSessions === 'boolean'
          ? { personalProjectSessions: rawFolds.personalProjectSessions }
          : {}),
        openBotKeys: parseBooleanMap(rawFolds.openBotKeys),
        hasExplicitBotFolds: rawFolds.hasExplicitBotFolds === true,
        collapsedProjectKeys: parseBooleanMap(rawFolds.collapsedProjectKeys)
      },
      // Exempt active unsettledRows from 200-entry LRU eviction; cap settled history only (A5/B27).
      unsettledRows,
      resurfacedBotTopicKeys: parseUniqueStringList(parsed.resurfacedBotTopicKeys),
      ...(isV4Plus && isRecord(parsed.readLedger)
        ? { readLedger: parseMinimalSidebarReadLedger(parsed.readLedger) }
        : {}),
      legacyViewedRows: isV4Plus
        ? parseSettlementTimestampMap(parsed.legacyViewedRows, false)
        : unsettledRows,
      settledRows,
      settledRowBaselines: isV4Plus
        ? parseArchiveBaselines(parsed.settledRowBaselines, settledRows)
        : {},
      openSettledKeys,
      settledBotChats: isV3Plus ? parseSettledBotChatsMap(parsed.settledBotChats) : {},
      closedSessions: isV3Plus ? parseClosedSessionsMap(parsed.closedSessions) : {},
      deviceAliases: parseDeviceAliases(parsed.deviceAliases),
      hiddenHostIds: parseHostIdList(parsed.hiddenHostIds, false),
      unhiddenHostIds: parseHostIdList(parsed.unhiddenHostIds, false)
    }
  } catch {
    return DEFAULT_MINIMAL_SIDEBAR_PREFS
  }
}
