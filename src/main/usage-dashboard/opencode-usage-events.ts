import {
  selectOpenCodeSessionUsageRows,
  type OpenCodeUsageRow
} from '../opencode-usage/opencode-usage-row-queries'
import { parseOpenCodeUsageRow } from '../opencode-usage/opencode-usage-row-parsing'
import { columnExists, tableExists } from '../opencode-usage/schema-helpers'
import Database from '../sqlite/sync-database'
import type { ParsedUsageFile } from './dashboard-source'
import { countTokens, toUsageEvent } from './usage-dashboard-event'

function column(db: Database, table: string, alias: string, name: string): string {
  return columnExists(db, table, name) ? `${alias}.${name}` : 'NULL'
}

function collectMessages(
  db: Database,
  table: 'session_message' | 'message',
  sessions: 'session_v2' | 'session',
  parsed: ParsedUsageFile,
  claimed: Set<string>
): void {
  const sessionMetadata = (name: string) => column(db, sessions, 's', name)
  const data = 'CASE WHEN json_valid(m.data) THEN m.data END'
  const assistant = columnExists(db, table, 'type')
    ? "m.type = 'assistant'"
    : `json_extract(${data}, '$.role') = 'assistant'`
  const project =
    tableExists(db, 'project') &&
    columnExists(db, 'project', 'worktree') &&
    columnExists(db, sessions, 'project_id')
  const projectJoin = project ? 'LEFT JOIN project p ON s.project_id = p.id' : ''
  const fields = ['tokens', 'time', 'modelID', 'providerID', 'modelId', 'providerId', 'model']
  const projected = fields.map((field) => `'${field}', json_extract(${data}, '$.${field}')`)
  projected.push(`'path', json_object('cwd', json_extract(${data}, '$.path.cwd'))`)
  const query = db.prepare(
    `SELECT m.id, m.session_id, m.time_created, ${column(db, table, 'm', 'time_updated')} AS time_updated,
      ${sessionMetadata('directory')} AS directory, ${sessionMetadata('model')} AS session_model,
      NULL AS title, ${project ? 'p.worktree' : 'NULL'} AS worktree,
      CASE WHEN ${data} IS NOT NULL THEN json_object(${projected.join(', ')}) END AS data
    FROM ${table} m LEFT JOIN ${sessions} s ON m.session_id = s.id ${projectJoin}
    WHERE ${assistant}`
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: SELECT projects the existing usage row contract.
  collectUsageRows(query.iterate() as Iterable<OpenCodeUsageRow>, parsed, claimed)
}

function collectUsageRows(
  rows: Iterable<OpenCodeUsageRow>,
  parsed: ParsedUsageFile,
  claimed: Set<string>,
  sessionAggregate = false
): void {
  const alreadyClaimed = new Set(claimed)
  for (const row of rows) {
    if (alreadyClaimed.has(row.session_id)) {
      continue
    }
    if (typeof row.data !== 'string') {
      parsed.corrupt = true
      continue
    }
    try {
      const usage = parseOpenCodeUsageRow(row)
      if (usage) {
        const cacheWrite = countTokens(usage.cacheWriteInputTokens)
        const event = toUsageEvent(usage, JSON.stringify([row.session_id, row.id]), {
          uncachedInputTokens: usage.inputTokens - usage.cachedInputTokens,
          cacheReadTokens: usage.cachedInputTokens - cacheWrite,
          cacheWriteTokens: cacheWrite,
          // OpenCode records reasoning separately from visible output.
          outputTokens: usage.outputTokens + usage.reasoningOutputTokens,
          contextTokens: sessionAggregate ? 0 : undefined,
          reasoningTokens: usage.reasoningOutputTokens
        })
        if (event) {
          parsed.events.push(event)
          claimed.add(row.session_id)
        }
      }
    } catch {
      parsed.corrupt = true
    }
  }
}

export function parseOpenCodeUsageEvents(path: string) {
  const db = new Database(path, { readonly: true, timeout: 250 })
  const parsed: ParsedUsageFile = { events: [], corrupt: false }
  const claimed = new Set<string>()
  try {
    db.exec('BEGIN DEFERRED')
    const hasSessionV2 = tableExists(db, 'session_v2')
    if (tableExists(db, 'session_message') && hasSessionV2) {
      collectMessages(db, 'session_message', 'session_v2', parsed, claimed)
    } else if (tableExists(db, 'session_message') && tableExists(db, 'session')) {
      collectMessages(db, 'session_message', 'session', parsed, claimed)
    }
    if (hasSessionV2) {
      collectUsageRows(selectOpenCodeSessionUsageRows(db), parsed, claimed, true)
    }
    if (tableExists(db, 'message') && tableExists(db, 'session')) {
      collectMessages(db, 'message', 'session', parsed, claimed)
    }
    if (!hasSessionV2) {
      collectUsageRows(selectOpenCodeSessionUsageRows(db), parsed, claimed, true)
    }
    db.exec('COMMIT')
    return parsed
  } catch (error) {
    if (db.isTransaction) {
      db.exec('ROLLBACK')
    }
    throw error
  } finally {
    db.close()
  }
}
