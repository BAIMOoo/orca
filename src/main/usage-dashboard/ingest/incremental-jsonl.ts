import { createHash } from 'node:crypto'
import { open, type FileHandle } from 'node:fs/promises'
import { basename } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { LEDGER_PARSER_VERSION } from '../ledger/ledger-schema'
import type { LedgerCandidate } from '../ledger/ledger-source-store'
import {
  dependencyValue,
  initialLineState,
  lineStateSchema,
  parseLine,
  type LineState
} from './line-parser'
import type { DiscoveredSourceFile } from './source-discovery'
import { usageKey } from '../usage-dashboard-event'

const checkpointSchema = lazyZodSchema(() =>
  z.object({
    parserVersion: z.literal(LEDGER_PARSER_VERSION),
    contextKey: z.string(),
    state: lineStateSchema,
    nextOrdinal: z.number().int().nonnegative(),
    tentativeStartOrdinal: z.number().int().nonnegative().optional(),
    inherited: z.string().nullable(),
    finalDependency: z.string().nullable(),
    stableCorrupt: z.boolean()
  })
)
export type JsonlCheckpoint = z.infer<typeof checkpointSchema>
const BLOCK_SIZE = 64 * 1024
const MAX_LINE_CHARS = 32 * 1024 * 1024
const MAX_LINE_BYTES = 3 * MAX_LINE_CHARS

export function readCheckpoint(value: unknown): JsonlCheckpoint | null {
  if (typeof value !== 'string') {
    return null
  }
  try {
    const result = checkpointSchema.safeParse(JSON.parse(value))
    return result.success ? result.data : null
  } catch {
    return null
  }
}

type PreviousCursor = {
  byteOffset: number
  prefixDigest: string | null
  checkpoint: JsonlCheckpoint | null
}

export function parserContextKey(source: DiscoveredSourceFile): string {
  return usageKey(
    JSON.stringify([
      source.provider,
      source.sessionId ?? basename(source.path),
      source.group,
      source.subagent
    ])
  )
}

async function* readRange(file: FileHandle, start: number, end: number, signal: AbortSignal) {
  const buffer = Buffer.allocUnsafe(BLOCK_SIZE)
  for (let offset = start; offset < end;) {
    signal.throwIfAborted()
    const { bytesRead } = await file.read(buffer, 0, Math.min(buffer.length, end - offset), offset)
    if (!bytesRead) {
      throw new Error('Usage source changed while reading')
    }
    offset += bytesRead
    yield buffer.subarray(0, bytesRead)
  }
}

async function verifyPrefix(
  file: FileHandle,
  size: number,
  previous: PreviousCursor | null,
  source: DiscoveredSourceFile,
  inherited: string | null,
  signal: AbortSignal
) {
  const hash = createHash('sha256')
  const saved = previous?.checkpoint
  if (
    previous &&
    saved &&
    previous.byteOffset >= 0 &&
    previous.byteOffset <= size &&
    saved.state.provider === source.provider &&
    saved.contextKey === parserContextKey(source) &&
    saved.inherited === inherited &&
    saved.nextOrdinal >= 0 &&
    (saved.tentativeStartOrdinal === undefined || saved.tentativeStartOrdinal === saved.nextOrdinal)
  ) {
    let last = 10
    for await (const bytes of readRange(file, 0, previous.byteOffset, signal)) {
      hash.update(bytes)
      last = bytes.at(-1) ?? 10
    }
    if (last === 10 && hash.copy().digest('hex') === previous.prefixDigest) {
      return { hash, saved, byteOffset: previous.byteOffset }
    }
  }
  return { hash: createHash('sha256'), saved: null, byteOffset: 0 }
}

export async function readIncrementalJsonl(
  source: DiscoveredSourceFile,
  size: number,
  inherited: string | null,
  previous: PreviousCursor | null,
  signal: AbortSignal
) {
  const file = await open(source.path, 'r')
  try {
    const {
      hash,
      saved,
      byteOffset: start
    } = await verifyPrefix(file, size, previous, source, inherited, signal)
    const state = saved?.state ?? initialLineState(source)
    let ordinal = saved?.nextOrdinal ?? 0
    let offset = start
    let stableCorrupt = saved?.stableCorrupt ?? false
    let corrupt = stableCorrupt
    let digest = hash.copy().digest('hex')
    let pending: Buffer[] = []
    let pendingBytes = 0
    const candidates: LedgerCandidate[] = []
    const consume = (parser: LineState) => {
      if (pendingBytes > MAX_LINE_BYTES) {
        corrupt = true
        return
      }
      const line = Buffer.concat(pending, pendingBytes).toString('utf8')
      if (line.length > MAX_LINE_CHARS) {
        corrupt = true
        return
      }
      if (!line.trim()) {
        return
      }
      try {
        const events = parseLine(source, parser, line, inherited)
        events.forEach((event, subIndex) => candidates.push({ ordinal, subIndex, event }))
      } catch {
        corrupt = true
      }
    }
    const add = (bytes: Buffer) => {
      pendingBytes += bytes.length
      if (pendingBytes <= MAX_LINE_BYTES) {
        pending.push(Buffer.from(bytes))
      }
    }
    for await (const bytes of readRange(file, start, size, signal)) {
      let beginning = 0
      for (
        let newline = bytes.indexOf(10);
        newline !== -1;
        newline = bytes.indexOf(10, beginning)
      ) {
        add(bytes.subarray(beginning, newline))
        consume(state)
        ordinal++
        offset += pendingBytes + 1
        stableCorrupt = corrupt
        pending = []
        pendingBytes = 0
        beginning = newline + 1
      }
      if (beginning) {
        hash.update(bytes.subarray(0, beginning))
        digest = hash.copy().digest('hex')
      }
      const remainder = bytes.subarray(beginning)
      add(remainder)
      hash.update(remainder)
    }
    const stableState = structuredClone(state)
    const stableOrdinal = ordinal
    const beforeTail = candidates.length
    if (pendingBytes) {
      consume(state)
    }
    const checkpoint: JsonlCheckpoint = {
      parserVersion: LEDGER_PARSER_VERSION,
      contextKey: parserContextKey(source),
      state: stableState,
      nextOrdinal: stableOrdinal,
      inherited,
      finalDependency: dependencyValue(state),
      stableCorrupt,
      tentativeStartOrdinal: candidates.length > beforeTail ? stableOrdinal : undefined
    }
    return {
      append: Boolean(saved),
      expectedByteOffset: start,
      truncateFromOrdinal: saved?.tentativeStartOrdinal,
      byteOffset: offset,
      prefixDigest: digest,
      checkpoint,
      candidates,
      corrupt,
      parsedBytes: size - start
    }
  } finally {
    await file.close()
  }
}
