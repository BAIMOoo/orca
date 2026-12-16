import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { UsageStoreHost } from '../usage/usage-store-host'
import { UsageDashboardService } from './usage-dashboard-service'

export async function dashboardFixture() {
  const directory = await mkdtemp(join(tmpdir(), 'orca-usage-dashboard-'))
  const userData = join(directory, 'user-data')
  const home = join(directory, 'home')
  const host: UsageStoreHost = {
    userDataPath: userData,
    signal: new AbortController().signal,
    readCatalog: async () => ({ repoIds: [], worktreesByRepo: [] }),
    claudeProfileDirs: async () => [],
    openCodeAccountDataDirs: async () => [],
    telemetry: { isEnabled: async () => false, capture: async () => false }
  }
  return {
    userData,
    home,
    host,
    service: new UsageDashboardService(host, home, {}),
    cleanup: () => rm(directory, { recursive: true, force: true })
  }
}

export async function writeDashboardFixture(path: string, content: string | Buffer) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, content)
}

export function codexFixture(id: string, cwd: string, timestamp: string, input = 1000) {
  return [
    { type: 'session_meta', payload: { id, cwd } },
    { type: 'turn_context', payload: { model: 'gpt-6.3-astra' } },
    {
      type: 'event_msg',
      timestamp,
      payload: {
        type: 'token_count',
        info: {
          last_token_usage: {
            input_tokens: input,
            cached_input_tokens: 800,
            output_tokens: 200,
            reasoning_output_tokens: 60
          }
        }
      }
    }
  ]
    .map((row) => JSON.stringify(row))
    .join('\n')
}

export function agyFixture(timestamp: string, input = 100) {
  return [
    { step_index: 0, model: 'gemini-4-neon-high', created_at: timestamp },
    {
      step_index: 1,
      source: 'SYSTEM',
      type: 'CHECKPOINT',
      model: null,
      created_at: timestamp,
      input_tokens: input,
      cache_read_tokens: 500,
      output_tokens: 50
    }
  ]
    .map((row) => JSON.stringify(row))
    .join('\n')
}
