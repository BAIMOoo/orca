import type {
  MinimalSidebarReadEntry,
  MinimalSidebarReadLedger,
  MinimalSidebarReadVersion
} from './minimal-sidebar-read-ledger'

const MAX_READ_LEDGER_ENTRIES = 1_000

export function capMinimalSidebarReadLedger(
  ledger: MinimalSidebarReadLedger,
  activeKeys?: ReadonlySet<string>
): MinimalSidebarReadLedger {
  const keys = Object.keys(ledger)
  const history: string[] = []
  const active: string[] = []
  let alreadyOrdered = true
  for (const key of keys) {
    if (activeKeys?.has(key)) {
      active.push(key)
    } else {
      history.push(key)
      alreadyOrdered &&= active.length === 0
    }
  }
  const excess = Math.min(history.length, Math.max(0, keys.length - MAX_READ_LEDGER_ENTRIES))
  if (!excess && alreadyOrdered) {
    return ledger
  }
  return Object.fromEntries([...history.slice(excess), ...active].map((key) => [key, ledger[key]!]))
}

export function positiveEventNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseMinimalSidebarReadVersions(
  value: unknown
): MinimalSidebarReadEntry['versions'] | undefined {
  if (!record(value)) {
    return undefined
  }
  const versions: [string, MinimalSidebarReadVersion][] = []
  for (const [source, version] of Object.entries(value)) {
    if (
      (source === 'turn' || (source.startsWith('item:') && source.length > 5)) &&
      record(version) &&
      positiveEventNumber(version.at) &&
      typeof version.unread === 'boolean'
    ) {
      versions.push([
        source,
        {
          at: version.at,
          unread: version.unread,
          ...(version.manuallyRead === true ? { manuallyRead: true } : {}),
          ...(positiveEventNumber(version.startedAt) ? { startedAt: version.startedAt } : {}),
          ...(typeof version.paneKey === 'string' && version.paneKey
            ? { paneKey: version.paneKey }
            : {})
        }
      ])
    }
  }
  return Object.fromEntries(versions)
}

export function parseMinimalSidebarReadLedger(value: unknown): MinimalSidebarReadLedger {
  if (!record(value)) {
    return {}
  }
  const entries: [string, MinimalSidebarReadEntry][] = []
  for (const [key, entry] of Object.entries(value)) {
    if (
      !/^(bot-home|chat|session|tab):.+$/s.test(key) ||
      !record(entry) ||
      !record(entry.versions)
    ) {
      continue
    }
    entries.push([
      key,
      {
        versions: parseMinimalSidebarReadVersions(entry.versions) ?? {},
        ...(entry.stopped === true ? { stopped: true } : {}),
        ...(entry.turnInProgress === true ? { turnInProgress: true } : {}),
        ...(Array.isArray(entry.retiredPaneKeys)
          ? {
              retiredPaneKeys: entry.retiredPaneKeys.filter(
                (key): key is string => typeof key === 'string' && key.length > 0
              )
            }
          : {}),
        ...(typeof entry.paneKey === 'string' && entry.paneKey ? { paneKey: entry.paneKey } : {})
      }
    ])
  }
  return capMinimalSidebarReadLedger(Object.fromEntries(entries))
}
