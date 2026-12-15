import { lstat } from 'node:fs/promises'
import { basename, isAbsolute, join } from 'node:path'
import {
  parseCodexUsageRecord,
  type CodexUsageParseContext
} from '../codex-usage/codex-usage-record-parser'
import { readOwnedHostCodexManagedHome } from '../codex-accounts/managed-homes/host-codex-managed-home-ownership'
import { GUEST_CODEX_ACCOUNTS_ROOT_SEGMENTS } from '../codex-accounts/managed-homes/guest-codex-account-homes'
import { readSourceDirectory, type DashboardSource } from './dashboard-source'
import { readUsageJsonl } from './read-usage-jsonl'
import { countTokens, toUsageEvent } from './usage-dashboard-event'

export async function parseDashboardCodexFile(path: string, signal: AbortSignal) {
  const context: CodexUsageParseContext = {
    sessionId: basename(path).replace(/\.jsonl(?:\.zst)?$/, ''),
    sessionCwd: null,
    currentCwd: null,
    currentModel: null,
    previousTotals: null
  }
  return readUsageJsonl(path, path.endsWith('.zst'), signal, (row, line) => {
    if (row.type !== 'session_meta' && row.type !== 'turn_context' && row.type !== 'event_msg') {
      return null
    }
    const event = parseCodexUsageRecord(line, context)
    if (!event) {
      return null
    }
    const input = countTokens(event.inputTokens)
    const cached = countTokens(event.cachedInputTokens)
    return toUsageEvent(event, event.eventKey, {
      uncachedInputTokens: Math.max(input - cached, 0),
      cacheReadTokens: cached,
      outputTokens: event.outputTokens,
      reasoningTokens: event.reasoningOutputTokens,
      // The upstream parser only marks long context for a known single-request delta.
      contextTokens: countTokens(event.longContextInputTokens)
    })
  })
}

async function managedAccountHomes(root: string, systemHome: string): Promise<string[]> {
  const homes: string[] = []
  for (const entry of await readSourceDirectory(root)) {
    if (!entry.isDirectory()) {
      continue
    }
    const home = await readOwnedHostCodexManagedHome({
      candidatePath: join(root, entry.name, 'home'),
      managedAccountsRoot: root,
      systemCodexHomePath: systemHome,
      expectedAccountId: entry.name
    }).catch(() => null)
    if (home) {
      homes.push(home)
    }
  }
  return homes
}

async function collectCodexFiles(dir: string, managed: boolean, sources: DashboardSource[]) {
  for (const entry of await readSourceDirectory(dir)) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      await collectCodexFiles(path, managed, sources)
    } else if (entry.isFile() && /\.jsonl(?:\.zst)?$/.test(entry.name)) {
      sources.push({
        path,
        provider: 'codex',
        managed,
        compressed: path.endsWith('.zst'),
        parse: (signal) => parseDashboardCodexFile(path, signal)
      })
    }
  }
}

export async function dashboardCodexSources(
  userDataPath: string,
  home: string,
  codexHome?: string
) {
  const systemHome = join(home, '.codex')
  const runtime = join(userDataPath, 'codex-runtime-home')
  const runtimeHomes = (await lstat(runtime).catch(() => null))?.isDirectory()
    ? [join(runtime, 'home'), runtime]
    : []
  const managed = [
    ...runtimeHomes,
    ...(await managedAccountHomes(join(userDataPath, 'codex-accounts'), systemHome)),
    ...(await managedAccountHomes(join(home, ...GUEST_CODEX_ACCOUNTS_ROOT_SEGMENTS), systemHome))
  ]
  const sources: DashboardSource[] = []
  const collect = async (root: string, owned: boolean) => {
    if (!(await lstat(root).catch(() => null))?.isDirectory()) {
      return
    }
    for (const name of ['sessions', 'archived_sessions']) {
      await collectCodexFiles(join(root, name), owned, sources)
    }
  }
  for (const root of managed) {
    await collect(root, true)
  }
  const configured = codexHome?.trim()
  for (const root of new Set([
    systemHome,
    ...(configured && isAbsolute(configured) ? [configured] : [])
  ])) {
    await collect(root, false)
  }
  return sources.sort(
    (a, b) =>
      Number(b.managed) - Number(a.managed) ||
      Number(a.compressed) - Number(b.compressed) ||
      a.path.localeCompare(b.path)
  )
}
