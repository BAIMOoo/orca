import { lstat } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { isDefinitiveAbsence } from '../../../shared/errors/definitive-filesystem-absence'
import type { UsageDashboardProviderId } from '../../../shared/usage-dashboard/types'
import { entries, noteGap, root, type DiscoveredRoot, type RootsSnapshot } from './discovery-root'
import { resolveHostCodexManagedHomeVerdict } from '../../codex-accounts/managed-homes/host-codex-managed-home-ownership'
import { GUEST_CODEX_ACCOUNTS_ROOT_SEGMENTS } from '../../codex-accounts/managed-homes/guest-codex-account-homes'
import {
  compareOpenCodeClaimPriority,
  listOpenCodeDatabases,
  listOpenCodeDatabasesInDirectory
} from '../../opencode-usage/opencode-database-discovery'

export type { DiscoveredRoot, DiscoveredSourceFile, RootsSnapshot } from './discovery-root'

async function collectLogs(
  result: DiscoveredRoot,
  path: string,
  managed: boolean,
  archive = false
) {
  for (const entry of await entries(result, path)) {
    const child = join(path, entry.name)
    if (entry.isDirectory()) {
      await collectLogs(result, child, managed, archive)
    } else if (entry.isFile() && (archive ? /\.jsonl(?:\.zst)?$/ : /\.jsonl$/).test(entry.name)) {
      result.files.push({
        path: child,
        provider: result.provider,
        managed,
        compressed: child.endsWith('.zst')
      })
    }
  }
}

async function codexRoots(snapshot: RootsSnapshot) {
  const { userDataPath, home, environment } = snapshot
  const result = root('codex', 'host')
  const system = join(home, '.codex')
  const runtime = join(userDataPath, 'codex-runtime-home')
  const homes = [join(runtime, 'home'), runtime]
  for (const managedRoot of [
    join(userDataPath, 'codex-accounts'),
    join(home, ...GUEST_CODEX_ACCOUNTS_ROOT_SEGMENTS)
  ]) {
    for (const entry of await entries(result, managedRoot)) {
      if (!entry.isDirectory()) {
        continue
      }
      try {
        const verdict = resolveHostCodexManagedHomeVerdict({
          candidatePath: join(managedRoot, entry.name, 'home'),
          managedAccountsRoot: managedRoot,
          systemCodexHomePath: system,
          expectedAccountId: entry.name
        })
        if (verdict.kind === 'indeterminate') {
          noteGap(result, verdict.error)
        } else if (verdict.kind === 'owned') {
          homes.push(verdict.homePath)
        }
      } catch (error) {
        noteGap(result, error)
      }
    }
  }
  const configured = environment.CODEX_HOME?.trim()
  for (const [paths, managed] of [
    [homes, true],
    [[system, ...(configured && isAbsolute(configured) ? [configured] : [])], false]
  ] as const) {
    for (const path of new Set(paths)) {
      for (const name of ['sessions', 'archived_sessions']) {
        await collectLogs(result, join(path, name), managed, true)
      }
    }
  }
  result.files.sort(
    (a, b) =>
      Number(b.managed) - Number(a.managed) ||
      Number(a.compressed) - Number(b.compressed) ||
      a.path.localeCompare(b.path)
  )
  return [result]
}

function within(parent: string, child: string) {
  const rel = relative(parent, child)
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`)
}

async function claudeRoots(snapshot: RootsSnapshot) {
  const { home, userDataPath, claudeProfileDirs } = snapshot
  const result = await Promise.all(
    [
      ...new Set([
        ...claudeProfileDirs,
        join(home, '.claude', 'projects'),
        join(home, '.claude', 'transcripts')
      ])
    ].map(async (path) => {
      const discovered = root('claude', path)
      const managed =
        within(join(userDataPath, 'claude-profiles'), path) ||
        within(join(home, '.local', 'share', 'orca', 'claude-profiles'), path)
      await collectLogs(discovered, path, managed)
      discovered.files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
      return discovered
    })
  )
  return result.sort(
    (a, b) => Number(b.files[0]?.managed ?? false) - Number(a.files[0]?.managed ?? false)
  )
}

const chunkOrder = new Intl.Collator('en', { numeric: true })
async function scanBrain(result: DiscoveredRoot, brain: string, managed: boolean) {
  for (const session of await entries(result, brain)) {
    if (!session.isDirectory()) {
      continue
    }
    const group = join(brain, session.name)
    const logs = join(group, '.system_generated', 'logs')
    const primary = join(logs, 'transcript.jsonl')
    const add = (path: string) =>
      result.files.push({
        path,
        provider: 'antigravity',
        managed,
        sessionId: session.name,
        group,
        chunk: path !== primary
      })
    try {
      if ((await lstat(primary)).isFile()) {
        add(primary)
      }
      continue
    } catch (error) {
      if (!isDefinitiveAbsence(error)) {
        noteGap(result, error)
        continue
      }
    }
    const chunks = join(logs, 'chunks', 'transcript')
    const files = (await entries(result, chunks)).filter(
      (entry) => entry.isFile() && entry.name.endsWith('.jsonl')
    )
    for (const entry of files.sort((a, b) => chunkOrder.compare(a.name, b.name))) {
      add(join(chunks, entry.name))
    }
  }
}

export const externalAgyRootId = root('antigravity', 'external').rootId
async function agyRoots(snapshot: RootsSnapshot, all: boolean) {
  const managed = root('antigravity', 'managed')
  const base = join(snapshot.userDataPath, 'agy-sessions')
  for (const slot of await entries(managed, base)) {
    if (slot.isDirectory()) {
      await scanBrain(managed, join(base, slot.name, 'brain'), true)
    }
  }
  const external = root('antigravity', 'external')
  if (all) {
    for (const cli of ['antigravity-cli', 'antigravity']) {
      await scanBrain(external, join(snapshot.home, '.gemini', cli, 'brain'), false)
    }
  }
  return [managed, external]
}

async function museRoots(path: string) {
  const result = root('muse', path)
  async function subagents(dir: string, group: string, sessionId: string, depth: number) {
    if (depth > 4) {
      return
    }
    const base = join(dir, 'subagent')
    for (const child of await entries(result, base)) {
      if (!child.isDirectory()) {
        continue
      }
      const path = join(base, child.name)
      result.files.push({
        path: join(path, 'session.jsonl'),
        provider: 'muse',
        managed: false,
        sessionId,
        group,
        subagent: true
      })
      await subagents(path, group, sessionId, depth + 1)
    }
  }
  async function visit(dir: string, depth: number) {
    for (const entry of await entries(result, dir)) {
      if (
        !entry.isDirectory() ||
        (depth < 3 && !(depth === 0 ? /^\d{4}$/ : /^\d{2}$/).test(entry.name))
      ) {
        continue
      }
      const child = join(dir, entry.name)
      if (depth < 3) {
        await visit(child, depth + 1)
      } else {
        result.files.push({
          path: join(child, 'session.jsonl'),
          provider: 'muse',
          managed: false,
          sessionId: entry.name,
          group: entry.name
        })
        await subagents(child, entry.name, entry.name, 1)
      }
    }
  }
  await visit(path, 0)
  result.files.sort(
    (a, b) =>
      Number(Boolean(a.subagent)) - Number(Boolean(b.subagent)) || a.path.localeCompare(b.path)
  )
  return [result]
}

async function openCodeRoots(snapshot: RootsSnapshot, signal: AbortSignal) {
  const result = root('opencode', 'host')
  const refusal = (_path: string, error: unknown) => noteGap(result, error)
  const managed = new Set(
    (
      await Promise.all(
        snapshot.openCodeAccountDataDirs.map((dir) =>
          listOpenCodeDatabasesInDirectory(dir, refusal, signal, refusal)
        )
      )
    ).flat()
  )
  const dataHome =
    snapshot.environment.XDG_DATA_HOME?.trim() || join(snapshot.home, '.local', 'share')
  const external = await listOpenCodeDatabases(refusal, refusal, signal, {
    ...snapshot.environment,
    XDG_DATA_HOME: dataHome
  })
  result.files = [...new Set([...managed, ...external])]
    .sort(
      (a, b) =>
        Number(managed.has(b)) - Number(managed.has(a)) || compareOpenCodeClaimPriority(a, b)
    )
    .map((path) => ({ path, provider: 'opencode', managed: managed.has(path), wal: true }))
  return [result]
}

export async function discoverSources(
  snapshot: RootsSnapshot,
  provider: UsageDashboardProviderId,
  all: boolean,
  signal: AbortSignal
): Promise<DiscoveredRoot[]> {
  signal.throwIfAborted()
  const dataHome =
    snapshot.environment.XDG_DATA_HOME?.trim() || join(snapshot.home, '.local', 'share')
  switch (provider) {
    case 'codex':
      return codexRoots(snapshot)
    case 'claude':
      return claudeRoots(snapshot)
    case 'antigravity':
      return agyRoots(snapshot, all)
    case 'muse':
      return museRoots(join(dataHome, 'muse', 'sessions'))
    case 'opencode':
      return openCodeRoots(snapshot, signal)
  }
}
