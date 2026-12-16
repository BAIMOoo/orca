import { basename, isAbsolute, join, relative, sep } from 'node:path'
import { record } from '../../shared/agent-hook-listener/providers/codex/codex-rollout-jsonl-format'
import { parseClaudeUsageRecord } from '../claude-usage/transcript-record-parser'
import { buildClaudeUsageDedupeKey } from '../claude-usage/claude-usage-dedupe-key'
import {
  listMuseSessionLogFiles,
  type MuseSessionLogRef
} from '../muse-usage/muse-session-log-discovery'
import {
  parseMuseUsageLine,
  type MuseUsageParseContext
} from '../muse-usage/muse-usage-record-parser'
import {
  compareOpenCodeClaimPriority,
  listOpenCodeDatabases,
  listOpenCodeDatabasesInDirectory
} from '../opencode-usage/opencode-database-discovery'
import type { UsageStoreHost } from '../usage/usage-store-host'
import { readSourceDirectory, type DashboardSource } from './dashboard-source'
import { readDashboardOpenCodeViaWorker } from '../usage/scan-worker/usage-scan-worker-spawn'
import { readUsageJsonl } from './read-usage-jsonl'
import { toUsageEvent, usageCwd, type UsageEvent } from './usage-dashboard-event'

async function parseClaude(path: string, signal: AbortSignal) {
  return readUsageJsonl(path, false, signal, (row, line) => {
    if (row.type !== 'assistant') {
      return null
    }
    const message = record(row.message)
    if (!message) {
      return null
    }
    const id = (value: unknown) => (typeof value === 'string' ? value : null)
    const usage = parseClaudeUsageRecord(
      typeof row.sessionId === 'string'
        ? line
        : JSON.stringify({
            type: row.type,
            sessionId: basename(path, '.jsonl'),
            timestamp: row.timestamp,
            cwd: row.cwd,
            message: { model: message.model, usage: message.usage }
          })
    )
    if (!usage) {
      return null
    }
    const key =
      buildClaudeUsageDedupeKey({
        uuid: id(row.uuid),
        requestId: id(row.requestId),
        message: { id: id(message.id) }
      }) ?? JSON.stringify([usage.sessionId, usage.timestamp, usage.model])
    return toUsageEvent(usage, key, {
      uncachedInputTokens: usage.inputTokens,
      cacheReadTokens: usage.cacheReadTokens,
      cacheWriteTokens: usage.cacheWriteTokens,
      cacheWrite1hTokens: usage.cacheWrite1hTokens,
      outputTokens: usage.outputTokens
    })
  })
}

export async function dashboardClaudeSources(
  host: UsageStoreHost,
  home: string
): Promise<DashboardSource[]> {
  const profiles = await host.claudeProfileDirs()
  const roots = new Set([
    ...profiles,
    ...['projects', 'transcripts'].map((name) => join(home, '.claude', name))
  ])
  const groups = await Promise.all(
    [...roots].map(async (root) => {
      const paths: string[] = []
      await collectClaudeLogs(root, paths)
      const managed =
        isWithinPath(join(host.userDataPath, 'claude-profiles'), root) ||
        isWithinPath(join(home, '.local', 'share', 'orca', 'claude-profiles'), root)
      return paths.sort().map((path): DashboardSource => ({
        path,
        provider: 'claude',
        managed,
        parse: (signal) => parseClaude(path, signal)
      }))
    })
  )
  return groups.flat().sort((a, b) => Number(b.managed) - Number(a.managed))
}

async function collectClaudeLogs(root: string, paths: string[]): Promise<void> {
  for (const entry of await readSourceDirectory(root)) {
    const path = join(root, entry.name)
    if (entry.isDirectory()) {
      await collectClaudeLogs(path, paths)
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      paths.push(path)
    }
  }
}

async function parseMuse(log: MuseSessionLogRef, signal: AbortSignal) {
  const context: MuseUsageParseContext = { sessionId: log.sessionId, cwd: null, currentModel: null }
  const parsed = await readUsageJsonl(log.path, false, signal, (_row, line) => {
    const events: UsageEvent[] = []
    for (const usage of parseMuseUsageLine(line, context)) {
      const event = toUsageEvent(usage, usage.eventKey, {
        uncachedInputTokens: usage.inputTokens - usage.cachedInputTokens,
        cacheReadTokens: usage.cachedInputTokens,
        outputTokens: usage.outputTokens,
        reasoningTokens: usage.reasoningOutputTokens
      })
      if (event) {
        events.push(event)
      }
    }
    return events
  })
  return log.isSubagent ? parsed : { ...parsed, sessionCwd: usageCwd(context.cwd) ?? undefined }
}

export async function dashboardMuseSources(sessionsDir: string): Promise<DashboardSource[]> {
  return (await listMuseSessionLogFiles(sessionsDir).catch(() => []))
    .sort((a, b) => Number(a.isSubagent) - Number(b.isSubagent))
    .map((log): DashboardSource => ({
      path: log.path,
      provider: 'muse',
      managed: false,
      museSession: { id: log.sessionId, isSubagent: log.isSubagent },
      parse: (signal) => parseMuse(log, signal)
    }))
}

export async function dashboardOpenCodeSources(
  host: UsageStoreHost,
  environment: NodeJS.ProcessEnv
): Promise<DashboardSource[]> {
  const managedPaths = new Set(
    (
      await Promise.all(
        (await host.openCodeAccountDataDirs()).map((dir) =>
          listOpenCodeDatabasesInDirectory(dir, undefined, host.signal)
        )
      )
    ).flat()
  )
  const external = await listOpenCodeDatabases(undefined, undefined, host.signal, environment)
  const paths = [...new Set([...managedPaths, ...external])].sort(
    (a, b) =>
      Number(managedPaths.has(b)) - Number(managedPaths.has(a)) ||
      compareOpenCodeClaimPriority(a, b)
  )
  return paths.map((path): DashboardSource => ({
    path,
    provider: 'opencode',
    managed: managedPaths.has(path),
    wal: true,
    parse: () => readDashboardOpenCodeViaWorker(path)
  }))
}

function isWithinPath(root: string, path: string): boolean {
  const child = relative(root, path)
  return !isAbsolute(child) && child !== '..' && !child.startsWith(`..${sep}`)
}
