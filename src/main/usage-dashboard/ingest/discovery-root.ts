import { lstat, readdir } from 'node:fs/promises'
import { isDefinitiveAbsence } from '../../../shared/errors/definitive-filesystem-absence'
import type { UsageDashboardProviderId } from '../../../shared/usage-dashboard/types'
import { usageKey } from '../usage-dashboard-event'
import { assertWslUncPathRunning } from '../../wsl/filesystem/wsl-unc-access-gate'

export type RootsSnapshot = {
  userDataPath: string
  home: string
  environment: NodeJS.ProcessEnv
  claudeProfileDirs: string[]
  openCodeAccountDataDirs: string[]
}

export type DiscoveredSourceFile = {
  path: string
  provider: UsageDashboardProviderId
  managed: boolean
  compressed?: boolean
  chunk?: boolean
  wal?: boolean
  sessionId?: string
  group?: string
  subagent?: boolean
}

export type DiscoveredRoot = {
  rootId: string
  provider: UsageDashboardProviderId
  status: 'complete' | 'partial' | 'unreadable'
  files: DiscoveredSourceFile[]
  watchDirs?: string[]
  errorCode?: string
}

export function root(provider: UsageDashboardProviderId, path: string): DiscoveredRoot {
  return {
    rootId: usageKey(JSON.stringify([provider, path])),
    provider,
    status: 'complete',
    files: []
  }
}

export function noteGap(result: DiscoveredRoot, error: unknown) {
  if (!isDefinitiveAbsence(error)) {
    result.status = 'partial'
    result.errorCode = 'source-unreadable'
  }
}

export async function entries(result: DiscoveredRoot, path: string) {
  try {
    await assertWslUncPathRunning(path)
    if (!(await lstat(path)).isDirectory()) {
      return []
    }
    const dirs = (result.watchDirs ??= [])
    if (!dirs.includes(path)) {
      dirs.push(path)
      dirs.sort((a, b) => a.length - b.length)
      if (dirs.length > 16) {
        dirs.pop()
      }
    }
    return await readdir(path, { withFileTypes: true })
  } catch (error) {
    noteGap(result, error)
    return []
  }
}
