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
  briefAnchorSequence?: number | null
  briefAnchorEpoch?: string | null
  preClearMemo: ChatMarginMemoRecord | null
}

export type MemoClearBoundaryInput = {
  clearAt?: number | null
  clearBoundaryId?: string | null
  briefAnchorSequence?: number | null
  briefAnchorEpoch?: string | null
}

export type MemoStoredClearState = {
  clearAt: number | null
  clearBoundaryId: string | null
  hasBrief: boolean
  briefAnchorSequence: number | null
  briefAnchorEpoch: string | null
  preClearBriefAt: number | null
}

function normalizeClearInput(input?: number | null | MemoClearBoundaryInput) {
  const obj = typeof input === 'number' || input == null ? { clearAt: input ?? null } : input
  return {
    clearAt: obj.clearAt ?? null,
    clearBoundaryId: obj.clearBoundaryId ?? null,
    briefAnchorSequence: obj.briefAnchorSequence ?? null,
    briefAnchorEpoch: obj.briefAnchorEpoch ?? null
  }
}

export class ChatMarginsMemoStore {
  private readonly cache: KeyedJsonRowCache
  private rows: Map<string, string> | undefined
  private readonly unverifiedBriefKeys = new Set<string>()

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
      briefAnchorSequence: row?.briefAnchorSequence ?? null,
      briefAnchorEpoch: row?.briefAnchorEpoch ?? null,
      preClearBriefAt: row?.preClearMemo?.brief?.generatedAt ?? null
    }
  }

  get(
    input: ChatMarginGetMemoRequest,
    context: MemoClearBoundaryInput & { predecessor?: string | null; briefVerified?: boolean } = {}
  ): ChatMarginGetMemoResult {
    const address = addressOf(input)
    const saved = this.read(address.storageKey)
    const hasContextClear = context.clearAt != null || context.clearBoundaryId != null
    const entry = saved
      ? this.current(
          saved,
          context.clearAt,
          context.clearBoundaryId,
          address.executionHostId !== 'local'
        )
      : hasContextClear
        ? {
            memo: {
              ...address,
              schemaVersion: 1 as const,
              brief: null,
              notes: [],
              updatedAt: Date.now()
            },
            clearAt: context.clearAt ?? null,
            clearBoundaryId: context.clearBoundaryId ?? null,
            briefBoundaryId: null,
            briefAnchorSequence: null,
            briefAnchorEpoch: null,
            preClearMemo: null
          }
        : null
    if (entry && entry !== saved) {
      this.write(address.storageKey, entry, saved !== null)
    }
    const predecessor = input.clearedFromSessionId ?? context.predecessor
    const previous =
      predecessor && predecessor !== address.sessionId
        ? this.read(addressOf({ ...address, sessionId: predecessor }).storageKey)
        : null
    const rawMemo = entry?.memo ?? null
    const hideUnverifiedBrief = context.briefVerified === false && rawMemo?.brief != null
    if (hideUnverifiedBrief) {
      this.unverifiedBriefKeys.add(address.storageKey)
    } else if (context.briefVerified !== false) {
      this.unverifiedBriefKeys.delete(address.storageKey)
    }
    const memo = hideUnverifiedBrief && rawMemo ? { ...rawMemo, brief: null } : rawMemo
    const clearAt = entry?.clearAt ?? context.clearAt ?? null
    const clearBoundaryId = entry?.clearBoundaryId ?? context.clearBoundaryId ?? null
    const clearedInSession =
      !hideUnverifiedBrief && (clearAt !== null || clearBoundaryId !== null)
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
    const { clearAt, clearBoundaryId, briefAnchorSequence, briefAnchorEpoch } =
      normalizeClearInput(clear)
    const previous = this.current(
      this.read(address.storageKey),
      clearAt,
      clearBoundaryId,
      address.executionHostId !== 'local'
    )
    const effectiveClearAt = previous?.clearAt ?? clearAt ?? null
    const effectiveBoundaryId = previous?.clearBoundaryId ?? clearBoundaryId ?? null
    const hasBriefPatch = patch.brief !== undefined
    if (hasBriefPatch) {
      this.unverifiedBriefKeys.delete(address.storageKey)
    }
    const briefMeta = hasBriefPatch
      ? patch.brief === null
        ? { briefBoundaryId: null, briefAnchorSequence: null, briefAnchorEpoch: null }
        : { briefBoundaryId: effectiveBoundaryId, briefAnchorSequence, briefAnchorEpoch }
      : {
          briefBoundaryId: previous?.briefBoundaryId ?? null,
          briefAnchorSequence: previous?.briefAnchorSequence ?? null,
          briefAnchorEpoch: previous?.briefAnchorEpoch ?? null
        }
    const memo: ChatMarginMemoRecord = {
      ...address,
      schemaVersion: 1,
      brief: hasBriefPatch ? patch.brief! : (previous?.memo.brief ?? null),
      notes: patch.notes ?? previous?.memo.notes ?? [],
      updatedAt: Date.now()
    }
    const maskBrief =
      !hasBriefPatch && this.unverifiedBriefKeys.has(address.storageKey) && memo.brief !== null
    const publicMemo = maskBrief ? { ...memo, brief: null } : memo
    this.write(
      address.storageKey,
      {
        memo,
        clearAt: effectiveClearAt,
        clearBoundaryId: effectiveBoundaryId,
        ...briefMeta,
        preClearMemo: previous?.preClearMemo ?? null
      },
      true,
      publicMemo
    )
    return publicMemo
  }

  delete(input: ChatMarginDeleteMemoRequest): void {
    const storageKey = addressOf(input).storageKey
    this.unverifiedBriefKeys.delete(storageKey)
    this.write(storageKey, null)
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
      if (
        rowBoundaryId === nextBoundaryId ||
        (nextClearAt !== null && row.clearAt !== null && nextClearAt < row.clearAt)
      ) {
        return row
      }
      if (rowBoundaryId === null && row.clearAt !== null && nextClearAt === row.clearAt) {
        const briefIsPostClear =
          row.memo.brief !== null && row.memo.brief.generatedAt >= row.clearAt
        return {
          ...row,
          clearBoundaryId: nextBoundaryId,
          briefBoundaryId: briefIsPostClear ? nextBoundaryId : (row.briefBoundaryId ?? null)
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
      briefAnchorSequence: brief ? null : (row.briefAnchorSequence ?? null),
      briefAnchorEpoch: brief ? null : (row.briefAnchorEpoch ?? null),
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

  private write(
    key: string,
    entry: StoredMemo | null,
    notify = true,
    broadcastMemo: ChatMarginMemoRecord | null = entry?.memo ?? null
  ): void {
    const rows = this.load()
    const json = entry ? JSON.stringify(entry) : null
    const apply = (map: Map<string, string>) => {
      if (json === null) {
        map.delete(key)
      } else {
        map.set(key, json)
      }
      return map
    }
    this.cache.patch(new Map([[key, json]]), () =>
      [...apply(new Map(rows))].map(([rowKey, rowJson]) => ({ key: rowKey, json: rowJson }))
    )
    apply(rows)
    if (notify) {
      this.updated({ storageKey: key, memo: broadcastMemo })
    }
  }
}
