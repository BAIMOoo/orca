import { createReadStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { StringDecoder } from 'node:string_decoder'
import * as zlib from 'node:zlib'
import {
  record,
  type JsonRecord
} from '../../shared/agent-hook-listener/providers/codex/codex-rollout-jsonl-format'
import type { ParsedUsageFile } from './dashboard-source'
import type { UsageEvent } from './usage-dashboard-event'
import { hasCompleteZstdFrames } from './zstd-frame-boundaries'

export const supportsUsageZstd = typeof zlib.createZstdDecompress === 'function'
const MAX_LINE_CHARS = 32 * 1024 * 1024
const MAX_ARCHIVE_CHARS = 1024 * 1024 * 1024
class UsageArchiveSizeError extends Error {}

type ParseLine = (row: JsonRecord, line: string) => UsageEvent | UsageEvent[] | null

async function* lines(chunks: AsyncIterable<Buffer>, compressed: boolean) {
  const decoder = new StringDecoder('utf8')
  let pending: string | null = ''
  let decodedChars = 0
  for await (const bytes of chunks) {
    const chunk = decoder.write(bytes)
    decodedChars += chunk.length
    if (compressed && decodedChars > MAX_ARCHIVE_CHARS) {
      throw new UsageArchiveSizeError('Usage archive exceeds the decoded size limit')
    }
    let offset = 0
    for (const piece of chunk.split('\n')) {
      pending =
        pending !== null && pending.length + piece.length <= MAX_LINE_CHARS ? pending + piece : null
      offset += piece.length
      if (offset < chunk.length) {
        yield pending
        pending = ''
        offset++
      }
    }
  }
  const tail = decoder.end()
  if (pending !== '' || tail) {
    yield pending === null ? null : pending + tail
  }
}

export async function readUsageJsonl(
  path: string,
  compressed: boolean,
  signal: AbortSignal,
  parse: ParseLine
): Promise<ParsedUsageFile> {
  if (compressed && 'bun' in process.versions && !(await hasCompleteZstdFrames(path, signal))) {
    return { events: [], corrupt: true, archiveSkipped: true }
  }
  const parsed: ParsedUsageFile = { events: [], corrupt: false }
  const consume = async (input: AsyncIterable<Buffer>) => {
    for await (const line of lines(input, compressed)) {
      signal.throwIfAborted()
      if (line?.trim() === '') {
        continue
      }
      try {
        const row = line === null ? undefined : record(JSON.parse(line))
        if (line === null || !row) {
          parsed.corrupt = true
          continue
        }
        const usage = parse(row, line)
        if (Array.isArray(usage)) {
          parsed.events.push(...usage)
        } else if (usage) {
          parsed.events.push(usage)
        }
      } catch {
        parsed.corrupt = true
      }
    }
  }
  const input = createReadStream(path)
  try {
    await (compressed
      ? pipeline(input, zlib.createZstdDecompress(), consume, { signal })
      : pipeline(input, consume, { signal }))
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : null
    if (
      compressed &&
      (error instanceof UsageArchiveSizeError ||
        code === 'Z_BUF_ERROR' ||
        (typeof code === 'string' && code.startsWith('ZSTD_error_')))
    ) {
      return { events: [], corrupt: true, archiveSkipped: true }
    }
    throw error
  }
  return parsed
}
