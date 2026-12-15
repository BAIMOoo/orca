import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'
import { readSourceDirectory, type DashboardSource } from './dashboard-source'
import { readUsageJsonl } from './read-usage-jsonl'
import { countTokens, toUsageEvent, usageModelId } from './usage-dashboard-event'

const chunkOrder = new Intl.Collator('en', { numeric: true })

export async function parseAntigravityUsageFile(
  path: string,
  sessionId: string,
  signal: AbortSignal
) {
  let currentModel: string | null = null
  const parsed = await readUsageJsonl(path, false, signal, (row) => {
    const model = usageModelId(row.model)
    currentModel = model ?? currentModel
    if (typeof row.created_at !== 'string') {
      return null
    }
    const uncachedInputTokens = countTokens(row.input_tokens)
    const cacheReadTokens = countTokens(row.cache_read_tokens)
    const outputTokens = countTokens(row.output_tokens)
    const stepKey = Number.isSafeInteger(row.step_index)
      ? String(row.step_index)
      : JSON.stringify([row.created_at, uncachedInputTokens, cacheReadTokens, outputTokens])
    const inheritModel = row.source === 'SYSTEM' && row.type === 'CHECKPOINT'
    const event = toUsageEvent(
      {
        sessionId,
        timestamp: row.created_at,
        model: model ?? (inheritModel ? currentModel : null),
        cwd: null
      },
      JSON.stringify([sessionId, stepKey]),
      { uncachedInputTokens, cacheReadTokens, outputTokens }
    )
    return event && { ...event, inheritModel }
  })
  return { ...parsed, lastModel: currentModel ?? undefined }
}

async function transcriptPaths(logs: string): Promise<string[]> {
  const primary = join(logs, 'transcript.jsonl')
  try {
    return (await lstat(primary)).isFile() ? [primary] : []
  } catch (error) {
    if (!isDefinitiveAbsence(error)) {
      return []
    }
  }
  const chunks = join(logs, 'chunks', 'transcript')
  if (!(await lstat(join(logs, 'chunks')).catch(() => null))?.isDirectory()) {
    return []
  }
  return (await readSourceDirectory(chunks))
    .filter((entry) => entry.isFile() && entry.name.endsWith('.jsonl'))
    .map((entry) => entry.name)
    .sort(chunkOrder.compare)
    .map((name) => join(chunks, name))
}

async function scanBrain(brain: string, managed: boolean): Promise<DashboardSource[]> {
  const sources: DashboardSource[] = []
  for (const session of await readSourceDirectory(brain)) {
    if (!session.isDirectory()) {
      continue
    }
    const generated = join(brain, session.name, '.system_generated')
    const logs = join(generated, 'logs')
    if (
      !(await lstat(generated).catch(() => null))?.isDirectory() ||
      !(await lstat(logs).catch(() => null))?.isDirectory()
    ) {
      continue
    }
    for (const path of await transcriptPaths(logs)) {
      sources.push({
        path,
        provider: 'antigravity',
        managed,
        agySession: join(brain, session.name),
        parse: (signal) => parseAntigravityUsageFile(path, session.name, signal)
      })
    }
  }
  return sources
}

export async function antigravitySources(
  userDataPath: string,
  home: string,
  includeExternal: boolean
): Promise<DashboardSource[]> {
  const managed = join(userDataPath, 'agy-sessions')
  const sources: DashboardSource[] = []
  for (const slot of await readSourceDirectory(managed)) {
    if (slot.isDirectory()) {
      sources.push(...(await scanBrain(join(managed, slot.name, 'brain'), true)))
    }
  }
  if (includeExternal && (await lstat(join(home, '.gemini')).catch(() => null))?.isDirectory()) {
    for (const cli of ['antigravity-cli', 'antigravity']) {
      const root = join(home, '.gemini', cli)
      if ((await lstat(root).catch(() => null))?.isDirectory()) {
        sources.push(...(await scanBrain(join(root, 'brain'), false)))
      }
    }
  }
  return sources
}
