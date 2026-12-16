import { lstat, readdir } from 'node:fs/promises'
import type { UsageDashboardProviderId } from '../../shared/usage-dashboard/types'
import type { UsageEvent } from './usage-dashboard-event'

export type ParsedUsageFile = {
  events: UsageEvent[]
  corrupt: boolean
  archiveSkipped?: boolean
  lastModel?: string
  sessionCwd?: string
}

export type DashboardSource = {
  path: string
  provider: UsageDashboardProviderId
  managed: boolean
  parse(signal: AbortSignal): Promise<ParsedUsageFile>
  agySession?: string
  museSession?: { id: string; isSubagent: boolean }
  compressed?: boolean
  wal?: boolean
}

export async function readSourceDirectory(path: string) {
  if (!(await lstat(path).catch(() => null))?.isDirectory()) {
    return []
  }
  return readdir(path, { withFileTypes: true }).catch(() => [])
}
