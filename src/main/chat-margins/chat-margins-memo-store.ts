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
  clearBoundaryId?: string | null
  briefBoundaryId?: string | null
  preClearMemo: ChatMarginMemoRecord | null
}

export type MemoClearBoundaryInput = {
  clearAt?: number | null
  clearBoundaryId?: string | null
}

export type MemoStoredClearState = {
  clearAt: number | null
  clearBoundaryId: string | null
  hasBrief: boolean
  preClearBriefAt: number | null
}

function normalizeClearInput(input?: number | null | MemoClearBoundaryInput): {
  clearAt: number | null
  clearBoundaryId: string | null
} {
  if (typeof input === 'number' || input == null) {
    return { clearAt: input ?? null, clearBoundaryId: null }
  }
  return {
    clearAt: input.clearAt ?? null,
    clearBoundaryId: input.clearBoundaryId ?? null
  }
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

  getClearState(input: ChatMarginDeleteMemoRequest): MemoStoredClearState {
    const row = this.read(addressOf(input).storageKey)
    return {
      clearAt: row?.clearAt ?? null,
      clearBoundaryId: row?.clearBoundaryId ?? null,
      hasBrief: row?.memo.brief != null,
      preClearBriefAt: row?.preClearMemo?.brief?.generatedAt ?? null
    }
  }

  get(
    input: ChatMarginGetMemoRequest,
    context: MemoClearBoundaryInput & { predecessor?: string | null } = {}
  ): ChatMarginGetMemoResult {
    const address = addressOf(input)
    const saved = this.read(address.storageKey)
    const entry = this.current(
      saved,
      context.clearAt,
      context.clearBoundaryId,
      address.executionHostId !== 'local'
    )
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
    const clearBoundaryId = entry?.clearBoundaryId ?? context.clearBoundaryId ?? null
    const hasClear = clearAt !== null || clearBoundaryId !== null
    const clearedInSession = hasClear
      ? !memo?.brief ||
        (clearBoundaryId !== null
          ? entry?.briefBoundaryId !== clearBoundaryId
          : clearAt !== null && memo.brief.generatedAt < clearAt)
      : undefined
    return {
      memo,
      preClearMemo: entry?.preClearMemo ?? previous?.memo ?? null,
      ...(clearedInSession !== undefined ? { clearedInSession } : {})
    }
  }

  save(
    input: ChatMarginSaveMemoRequest,
    clear?: number | null | MemoClearBoundaryInput
  ): ChatMarginMemoRecord {
    const patch = saveMemoRequest.parse(input)
    const address = addressOf(patch)
    const { clearAt, clearBoundaryId } = normalizeClearInput(clear)
    const previous = this.current(
      this.read(address.storageKey),
      clearAt,
      clearBoundaryId,
      address.executionHostId !== 'local'
    )
    const effectiveClearAt = previous?.clearAt ?? clearAt ?? null
    const effectiveBoundaryId = previous?.clearBoundaryId ?? clearBoundaryId ?? null
    const nextBrief = patch.brief !== undefined ? patch.brief : (previous?.memo.brief ?? null)
    const nextBriefBoundaryId =
      patch.brief !== undefined
        ? patch.brief === null
          ? null
          : effectiveBoundaryId
        : (previous?.briefBoundaryId ?? null)
    const memo: ChatMarginMemoRecord = {
      ...address,
      schemaVersion: 1,
      brief: nextBrief,
      notes: patch.notes ?? previous?.memo.notes ?? [],
      updatedAt: Date.now()
    }
    this.write(address.storageKey, {
      memo,
      clearAt: effectiveClearAt,
      clearBoundaryId: effectiveBoundaryId,
      briefBoundaryId: nextBriefBoundaryId,
      preClearMemo: previous?.preClearMemo ?? null
    })
    return memo
  }

  delete(input: ChatMarginDeleteMemoRequest): void {
    this.write(addressOf(input).storageKey, null)
  }

  private current(
    row: StoredMemo | null,
    clearAt?: number | null,
    clearBoundaryId?: string | null,
    isRemote = false
  ): StoredMemo | null {
    const nextClearAt = clearAt ?? null
    const nextBoundaryId = clearBoundaryId ?? null
    if (!row || (nextClearAt === null && nextBoundaryId === null)) {
      return row
    }
    const rowBoundaryId = row.clearBoundaryId ?? null
    if (nextBoundaryId !== null) {
      if (rowBoundaryId === nextBoundaryId) {
        return row
      }
      if (
        rowBoundaryId !== null &&
        nextClearAt !== null &&
        row.clearAt !== null &&
        nextClearAt < row.clearAt
      ) {
        return row
      }
      if (rowBoundaryId === null && row.clearAt !== null) {
        if (nextClearAt !== null && nextClearAt < row.clearAt) {
          return row
        }
        if (nextClearAt === row.clearAt) {
          const briefIsPostClear =
            row.memo.brief !== null && row.memo.brief.generatedAt >= row.clearAt
          return {
            ...row,
            clearBoundaryId: nextBoundaryId,
            briefBoundaryId: briefIsPostClear ? nextBoundaryId : (row.briefBoundaryId ?? null)
          }
        }
      }
    } else if (nextClearAt === null || (row.clearAt !== null && nextClearAt <= row.clearAt)) {
      return row
    }
    const { memo } = row
    const brief =
      nextBoundaryId !== null
        ? memo.brief && row.briefBoundaryId !== nextBoundaryId
          ? memo.brief
          : null
        : memo.brief && nextClearAt !== null && memo.brief.generatedAt < nextClearAt
          ? memo.brief
          : null
    const oldNotes =
      isRemote && nextBoundaryId !== null
        ? [...memo.notes]
        : nextClearAt !== null
          ? memo.notes.filter((note) => note.updatedAt < nextClearAt)
          : [...memo.notes]
    const hasSnapshot = brief !== null || oldNotes.length > 0
    return {
      clearAt: nextClearAt ?? row.clearAt,
      clearBoundaryId: nextBoundaryId ?? rowBoundaryId,
      briefBoundaryId: brief ? null : (row.briefBoundaryId ?? null),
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
