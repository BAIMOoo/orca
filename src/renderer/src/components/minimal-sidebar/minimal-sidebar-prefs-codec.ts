import { parseExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type {
  MinimalSidebarDeviceScope,
  MinimalSidebarFolds,
  MinimalSidebarPrefs
} from './minimal-sidebar-types'

export const MINIMAL_SIDEBAR_PREFS_VERSION = 2
export const MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS = 200

export const DEFAULT_MINIMAL_SIDEBAR_FOLDS: MinimalSidebarFolds = {
  needs: true,
  done: true,
  working: false,
  archive: false,
  inactiveBots: false,
  openBotKeys: {},
  hasExplicitBotFolds: false
}

export const DEFAULT_MINIMAL_SIDEBAR_PREFS: MinimalSidebarPrefs = {
  version: MINIMAL_SIDEBAR_PREFS_VERSION,
  view: 'status',
  onlyAttention: false,
  showTempWorktrees: false,
  activeDevice: 'all',
  folds: DEFAULT_MINIMAL_SIDEBAR_FOLDS,
  unsettledRows: {},
  settledRows: {}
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

function parseOpenBotKeys(value: unknown): Readonly<Record<string, boolean>> {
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
  entries: readonly (readonly [string, number])[]
): Record<string, number> {
  if (entries.length <= MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS) {
    return Object.fromEntries(entries)
  }
  const sorted = [...entries].sort(
    (left, right) => right[1] - left[1] || left[0].localeCompare(right[0])
  )
  return Object.fromEntries(sorted.slice(0, MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS))
}

function parseTimestampMap(value: unknown): Readonly<Record<string, number>> {
  if (!isRecord(value)) {
    return {}
  }
  const entries: [string, number][] = []
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'number' && Number.isFinite(entry) && entry > 0) {
      entries.push([key, entry])
    }
  }
  return capSettlementMap(entries)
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
    // v2 docks settled sessions and inactive bots in collapsed bottom drawers; migrate old archive=true defaults.
    const isV2 = storedVersion >= MINIMAL_SIDEBAR_PREFS_VERSION
    return {
      version: MINIMAL_SIDEBAR_PREFS_VERSION,
      view: parsed.view === 'bots' ? 'bots' : 'status',
      onlyAttention: parsed.onlyAttention === true,
      showTempWorktrees: parsed.showTempWorktrees === true,
      activeDevice: parseDeviceScope(parsed.activeDevice),
      folds: {
        needs:
          typeof rawFolds.needs === 'boolean'
            ? rawFolds.needs
            : DEFAULT_MINIMAL_SIDEBAR_FOLDS.needs,
        done:
          typeof rawFolds.done === 'boolean' ? rawFolds.done : DEFAULT_MINIMAL_SIDEBAR_FOLDS.done,
        working:
          typeof rawFolds.working === 'boolean'
            ? rawFolds.working
            : DEFAULT_MINIMAL_SIDEBAR_FOLDS.working,
        archive:
          isV2 && typeof rawFolds.archive === 'boolean'
            ? rawFolds.archive
            : DEFAULT_MINIMAL_SIDEBAR_FOLDS.archive,
        inactiveBots:
          isV2 && typeof rawFolds.inactiveBots === 'boolean'
            ? rawFolds.inactiveBots
            : DEFAULT_MINIMAL_SIDEBAR_FOLDS.inactiveBots,
        openBotKeys: parseOpenBotKeys(rawFolds.openBotKeys),
        hasExplicitBotFolds: rawFolds.hasExplicitBotFolds === true
      },
      unsettledRows: isV2 ? parseTimestampMap(parsed.unsettledRows) : {},
      settledRows: isV2 ? parseTimestampMap(parsed.settledRows) : {}
    }
  } catch {
    return DEFAULT_MINIMAL_SIDEBAR_PREFS
  }
}
