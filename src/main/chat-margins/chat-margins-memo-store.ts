import type {
  ChatMarginDeleteMemoRequest,
  ChatMarginGetMemoRequest,
  ChatMarginGetMemoResult,
  ChatMarginMemoRecord,
  ChatMarginMemoUpdated,
  ChatMarginSaveMemoRequest
} from '../../shared/chat-margins'
import { KeyedJsonRowCache } from '../sqlite/row-cache/keyed-json-row-cache'
import { addressOf, memoRow, saveMemoRequest } from './chat-margins-validation'

type StoredMemo = {
  memo: ChatMarginMemoRecord
  clearAt: number | null
  preClearMemo: ChatMarginMemoRecord | null
}

export class ChatMarginsMemoStore {
  private readonly cache: KeyedJsonRowCache
  private rows: Map<string, string> | undefined

  constructor(
    path: string,
    private readonly updated: (event: ChatMarginMemoUpdated) => void = () => {}
  ) {
    this.cache = new KeyedJsonRowCache(path, { schemaVersion: 1 })
  }

  close(): void {
    this.cache.close()
  }

  get(
    input: ChatMarginGetMemoRequest,
    context: { clearAt?: number | null; predecessor?: string | null } = {}
  ): ChatMarginGetMemoResult {
    const address = addressOf(input)
    const saved = this.read(address.storageKey)
    const entry = this.current(saved, context.clearAt)
    if (entry && entry !== saved) {
      this.write(address.storageKey, entry)
    }
    const predecessor = input.clearedFromSessionId ?? context.predecessor
    const previous =
      predecessor && predecessor !== address.sessionId
        ? this.read(addressOf({ ...address, sessionId: predecessor }).storageKey)
        : null
    const memo = entry?.memo ?? null
    const clearAt = entry?.clearAt ?? context.clearAt ?? null
    return {
      memo,
      preClearMemo: entry?.preClearMemo ?? previous?.memo ?? null,
      ...(clearAt !== null
        ? { clearedInSession: !memo?.brief || memo.brief.generatedAt < clearAt }
        : {})
    }
  }

  save(input: ChatMarginSaveMemoRequest, clearAt?: number | null): ChatMarginMemoRecord {
    const patch = saveMemoRequest.parse(input)
    const address = addressOf(patch)
    const previous = this.current(this.read(address.storageKey), clearAt)
    const memo: ChatMarginMemoRecord = {
      ...address,
      schemaVersion: 1,
      brief: patch.brief !== undefined ? patch.brief : (previous?.memo.brief ?? null),
      notes: patch.notes ?? previous?.memo.notes ?? [],
      updatedAt: Date.now()
    }
    this.write(address.storageKey, {
      memo,
      clearAt: previous?.clearAt ?? clearAt ?? null,
      preClearMemo: previous?.preClearMemo ?? null
    })
    return memo
  }

  delete(input: ChatMarginDeleteMemoRequest): void {
    this.write(addressOf(input).storageKey, null)
  }

  private current(row: StoredMemo | null, clearAt?: number | null): StoredMemo | null {
    if (!row || clearAt == null || (row.clearAt !== null && clearAt <= row.clearAt)) {
      return row
    }
    const { memo } = row
    const brief = memo.brief && memo.brief.generatedAt < clearAt ? memo.brief : null
    const oldNotes = memo.notes.filter((note) => note.updatedAt < clearAt)
    const hasSnapshot = brief !== null || oldNotes.length > 0
    return {
      clearAt,
      preClearMemo: hasSnapshot ? { ...memo, brief, notes: oldNotes } : row.preClearMemo,
      memo: brief ? { ...memo, brief: null, updatedAt: Date.now() } : memo
    }
  }

  private read(key: string): StoredMemo | null {
    const json = this.load().get(key)
    if (json === undefined) {
      return null
    }
    try {
      const parsed = memoRow.safeParse(JSON.parse(json))
      return parsed.success && parsed.data.memo.storageKey === key ? parsed.data : null
    } catch {
      return null
    }
  }

  private load(): Map<string, string> {
    if (!this.rows) {
      const rows = new Map<string, string>()
      const snapshot = this.cache.loadStreamed(
        () => null,
        ({ key, json }) => rows.set(key, json)
      )
      if (snapshot.kind === 'unavailable') {
        throw snapshot.error
      }
      this.rows = rows
    }
    return this.rows
  }

  private write(key: string, entry: StoredMemo | null): void {
    const rows = this.load()
    const json = entry ? JSON.stringify(entry) : null
    this.cache.patch(new Map([[key, json]]), () => {
      const next = new Map(rows)
      if (json === null) {
        next.delete(key)
      } else {
        next.set(key, json)
      }
      return [...next].map(([key, json]) => ({ key, json }))
    })
    if (json === null) {
      rows.delete(key)
    } else {
      rows.set(key, json)
    }
    this.updated({ storageKey: key, memo: entry?.memo ?? null })
  }
}
