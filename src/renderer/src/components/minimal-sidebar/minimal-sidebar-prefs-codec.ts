import {
  LOCAL_EXECUTION_HOST_ID,
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type {
  MinimalSidebarClosedSession,
  MinimalSidebarDeviceScope,
  MinimalSidebarFolds,
  MinimalSidebarPrefs
} from './minimal-sidebar-types'

export const MINIMAL_SIDEBAR_PREFS_VERSION = 3
export const MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS = 200
export const MAX_MINIMAL_SIDEBAR_CLOSED_SESSIONS = 100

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
  closedSessions: {},
  deviceAliases: {},
  hiddenHostIds: [],
  unhiddenHostIds: []
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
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

export function capClosedSessionsMap(
  entries: readonly (readonly [string, MinimalSidebarClosedSession])[]
): Record<string, MinimalSidebarClosedSession> {
  if (entries.length <= MAX_MINIMAL_SIDEBAR_CLOSED_SESSIONS) {
    return Object.fromEntries(entries)
  }
  const sorted = [...entries].sort(
    (left, right) => right[1].closedAt - left[1].closedAt || left[0].localeCompare(right[0])
  )
  return Object.fromEntries(sorted.slice(0, MAX_MINIMAL_SIDEBAR_CLOSED_SESSIONS))
}

function parseTimestampMap(value: unknown, capped: boolean): Readonly<Record<string, number>> {
  if (!isRecord(value)) {
    return {}
  }
  const entries: [string, number][] = []
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'number' && Number.isFinite(entry) && entry > 0) {
      entries.push([key, entry])
    }
  }
  return capped ? capSettlementMap(entries) : Object.fromEntries(entries)
}

function parseClosedSessionsMap(
  value: unknown
): Readonly<Record<string, MinimalSidebarClosedSession>> {
  if (!isRecord(value)) {
    return {}
  }
  const entries: [string, MinimalSidebarClosedSession][] = []
  for (const [key, raw] of Object.entries(value)) {
    if (!isRecord(raw)) {
      continue
    }
    const hostId = typeof raw.hostId === 'string' ? parseExecutionHostId(raw.hostId)?.id : null
    if (
      !hostId ||
      typeof raw.sessionId !== 'string' ||
      !raw.sessionId ||
      typeof raw.workspaceId !== 'string' ||
      !raw.workspaceId ||
      typeof raw.projectKey !== 'string' ||
      typeof raw.projectName !== 'string' ||
      typeof raw.title !== 'string' ||
      typeof raw.path !== 'string' ||
      typeof raw.closedAt !== 'number' ||
      !Number.isFinite(raw.closedAt)
    ) {
      continue
    }
    entries.push([
      key,
      {
        sessionId: raw.sessionId,
        workspaceId: raw.workspaceId,
        hostId,
        projectKey: raw.projectKey,
        projectName: raw.projectName,
        ...(typeof raw.branchBadge === 'string' && raw.branchBadge
          ? { branchBadge: raw.branchBadge }
          : {}),
        title: raw.title,
        ...(typeof raw.agent === 'string' && raw.agent ? { agent: raw.agent } : {}),
        isStructuredChat:
          typeof raw.isStructuredChat === 'boolean' ? raw.isStructuredChat : undefined,
        ...(typeof raw.filePath === 'string' && raw.filePath ? { filePath: raw.filePath } : {}),
        ...(typeof raw.resumeCommand === 'string' && raw.resumeCommand
          ? { resumeCommand: raw.resumeCommand }
          : {}),
        ...(typeof raw.hostPairingRevision === 'number' && Number.isFinite(raw.hostPairingRevision)
          ? { hostPairingRevision: raw.hostPairingRevision }
          : {}),
        path: raw.path,
        closedAt: raw.closedAt
      }
    ])
  }
  return capClosedSessionsMap(entries)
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
    const isV3Plus = storedVersion >= MINIMAL_SIDEBAR_PREFS_VERSION
    return {
      version: MINIMAL_SIDEBAR_PREFS_VERSION,
      view: parsed.view === 'bots' ? 'bots' : 'status',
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
        openBotKeys: parseBooleanMap(rawFolds.openBotKeys),
        hasExplicitBotFolds: rawFolds.hasExplicitBotFolds === true,
        collapsedProjectKeys: parseBooleanMap(rawFolds.collapsedProjectKeys)
      },
      // Exempt active unsettledRows from 200-entry LRU eviction; cap settled history only (A5).
      unsettledRows: isV2Plus ? parseTimestampMap(parsed.unsettledRows, false) : {},
      settledRows: isV2Plus ? parseTimestampMap(parsed.settledRows, true) : {},
      closedSessions: isV3Plus ? parseClosedSessionsMap(parsed.closedSessions) : {},
      deviceAliases: parseDeviceAliases(parsed.deviceAliases),
      hiddenHostIds: parseHostIdList(parsed.hiddenHostIds, false),
      unhiddenHostIds: parseHostIdList(parsed.unhiddenHostIds, false)
    }
  } catch {
    return DEFAULT_MINIMAL_SIDEBAR_PREFS
  }
}
