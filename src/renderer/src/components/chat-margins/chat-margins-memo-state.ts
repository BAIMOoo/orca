import type {
  ChatMarginBriefModelOption,
  ChatMarginBriefState,
  ChatMarginManualNote,
  ChatMarginMemoRecord,
  ChatMarginsMemoUpdatedEvent
} from './chat-margins-contracts'
import { hasNativeChatMarginsGetMemo, readFallbackChatMarginMemo } from './chat-margins-bridge'
import {
  applyPendingNoteOps,
  mergeNoteListsById,
  sameNoteList,
  type ChatMarginMemoHydrationStatus,
  type PendingMemoNoteOp
} from './chat-margins-memo-notes'

export type { ChatMarginMemoHydrationStatus }

export type QueuedNoteWrite = {
  op: PendingMemoNoteOp | null
  reconcileNotes?: ChatMarginManualNote[]
  carried: boolean
  resolve: (ok: boolean) => void
}

export type MemoSessionSlice = {
  storageKey: string
  segmentKey: string
  hydration: ChatMarginMemoHydrationStatus
  brief: ChatMarginBriefState | null
  notes: ChatMarginManualNote[]
  preClearMemo: ChatMarginMemoRecord | null
  preClearCarried: boolean
  carrying: boolean
  generating: boolean
  briefError: string | null
  noteError: string | null
  loadError: string | null
}

export type MemoRuntimeState = {
  segmentKey: string
  storageKey: string
  segmentEpoch: number
  hydration: ChatMarginMemoHydrationStatus
  confirmedNotes: ChatMarginManualNote[]
  brief: ChatMarginBriefState | null
  preClearMemo: ChatMarginMemoRecord | null
  queue: QueuedNoteWrite[]
  inFlight: QueuedNoteWrite | null
  localAddedNotes: Map<string, ChatMarginManualNote>
  localDeletedIds: Set<string>
  lastCommitUpdatedAt: number
  dirtyDuringInFlight: boolean
  reconcileCount: number
  lastReloadNonce: number
  nextOpId: number
  modelsKey: string | null
  models: ChatMarginBriefModelOption[]
  modelsPromise: Promise<ChatMarginBriefModelOption[]> | null
}

export function memoSegmentKey(storageKey: string, clearCount: number): string {
  return `${storageKey}#${Math.max(0, Math.floor(clearCount))}`
}

export function createMemoSlice(
  storageKey: string,
  segmentKey: string,
  overrides?: Partial<MemoSessionSlice>
): MemoSessionSlice {
  return {
    storageKey,
    segmentKey,
    hydration: 'loading',
    brief: null,
    notes: [],
    preClearMemo: null,
    preClearCarried: false,
    carrying: false,
    generating: false,
    briefError: null,
    noteError: null,
    loadError: null,
    ...overrides
  }
}

export function createInitialMemoSlice(args: {
  executionHostId: string
  sessionId: string
  clearedFromSessionId: string | null
  storageKey: string
  segmentKey: string
}): MemoSessionSlice {
  if (!hasNativeChatMarginsGetMemo()) {
    const result = readFallbackChatMarginMemo(args)
    return createMemoSlice(args.storageKey, args.segmentKey, {
      hydration: 'ready',
      brief: result.memo?.brief ?? null,
      notes: result.memo?.notes ?? [],
      preClearMemo: result.preClearMemo ?? null
    })
  }
  return createMemoSlice(args.storageKey, args.segmentKey)
}

export function createMemoRuntimeState(): MemoRuntimeState {
  return {
    segmentKey: '',
    storageKey: '',
    segmentEpoch: 0,
    hydration: 'loading',
    confirmedNotes: [],
    brief: null,
    preClearMemo: null,
    queue: [],
    inFlight: null,
    localAddedNotes: new Map(),
    localDeletedIds: new Set(),
    lastCommitUpdatedAt: 0,
    dirtyDuringInFlight: false,
    reconcileCount: 0,
    lastReloadNonce: 0,
    nextOpId: 1,
    modelsKey: null,
    models: [],
    modelsPromise: null
  }
}

export function collectPendingMemoOps(runtime: MemoRuntimeState): PendingMemoNoteOp[] {
  const ops: PendingMemoNoteOp[] = runtime.inFlight?.op ? [runtime.inFlight.op] : []
  for (const item of runtime.queue) {
    if (item.op) {
      ops.push(item.op)
    }
  }
  return ops
}

export function resetRuntimeForSegment(
  rt: MemoRuntimeState,
  storageKey: string,
  segmentKey: string,
  reloadNonce: number
): void {
  rt.lastReloadNonce = reloadNonce
  rt.segmentEpoch += 1
  if (rt.inFlight) {
    rt.inFlight.resolve(false)
    rt.inFlight = null
  }
  while (rt.queue.length > 0) {
    rt.queue.shift()?.resolve(false)
  }
  rt.segmentKey = segmentKey
  rt.storageKey = storageKey
  rt.localAddedNotes.clear()
  rt.localDeletedIds.clear()
  rt.lastCommitUpdatedAt = 0
  rt.dirtyDuringInFlight = false
  rt.reconcileCount = 0
}

export function recordCommittedNoteOp(rt: MemoRuntimeState, op: PendingMemoNoteOp | null): void {
  if (!op) {
    return
  }
  switch (op.kind) {
    case 'add':
      rt.localAddedNotes.set(op.note.id, op.note)
      rt.localDeletedIds.delete(op.note.id)
      break
    case 'carry':
      for (const note of op.notes) {
        rt.localAddedNotes.set(note.id, note)
        rt.localDeletedIds.delete(note.id)
      }
      break
    case 'update': {
      const existing = rt.localAddedNotes.get(op.noteId)
      if (existing) {
        rt.localAddedNotes.set(op.noteId, {
          ...existing,
          text: op.text,
          updatedAt: op.updatedAt
        })
      }
      break
    }
    case 'delete':
      rt.localAddedNotes.delete(op.noteId)
      rt.localDeletedIds.add(op.noteId)
      break
  }
}

export function enqueueReconcileIfAllowed(
  rt: MemoRuntimeState,
  notes: ChatMarginManualNote[],
  front = false
): boolean {
  if (rt.reconcileCount >= 2) {
    return false
  }
  rt.reconcileCount += 1
  const item: QueuedNoteWrite = {
    op: null,
    reconcileNotes: notes,
    carried: false,
    resolve: () => undefined
  }
  if (front) {
    rt.queue.unshift(item)
  } else {
    rt.queue.push(item)
  }
  return true
}

export function applyIncomingMemoUpdate(
  rt: MemoRuntimeState,
  event: ChatMarginsMemoUpdatedEvent
): {
  brief: ChatMarginBriefState | null
  notes: ChatMarginManualNote[]
  needsReconcileDrain: boolean
  shouldRefreshPreClear: boolean
} {
  const incomingMemo = event.memo
  const incomingNotes = incomingMemo?.notes ?? []
  const incomingBrief = incomingMemo?.brief ?? null
  const shouldRefreshPreClear =
    rt.brief !== null && incomingBrief === null && rt.preClearMemo === null

  const pendingOps = collectPendingMemoOps(rt)
  if (pendingOps.length > 0 || rt.inFlight !== null) {
    const filteredIncoming = incomingNotes.filter((note) => !rt.localDeletedIds.has(note.id))
    const mergedConfirmed = mergeNoteListsById(rt.confirmedNotes, filteredIncoming)
    if (!sameNoteList(rt.confirmedNotes, mergedConfirmed)) {
      rt.confirmedNotes = mergedConfirmed
      rt.dirtyDuringInFlight = true
    }
    rt.brief = incomingBrief
    return {
      brief: incomingBrief,
      notes: applyPendingNoteOps(rt.confirmedNotes, pendingOps),
      needsReconcileDrain: false,
      shouldRefreshPreClear
    }
  }

  if (
    incomingMemo !== null &&
    rt.lastCommitUpdatedAt > 0 &&
    incomingMemo.updatedAt < rt.lastCommitUpdatedAt
  ) {
    const mergedConfirmed = mergeNoteListsById(
      rt.confirmedNotes,
      incomingNotes.filter((note) => !rt.localDeletedIds.has(note.id))
    )
    const discoveredConcurrent = !sameNoteList(rt.confirmedNotes, mergedConfirmed)
    rt.confirmedNotes = mergedConfirmed
    const keepNewerBrief =
      incomingBrief && (!rt.brief || incomingBrief.generatedAt >= rt.brief.generatedAt)
        ? incomingBrief
        : rt.brief
    rt.brief = keepNewerBrief
    const needsReconcileDrain =
      discoveredConcurrent && enqueueReconcileIfAllowed(rt, mergedConfirmed)
    return {
      brief: keepNewerBrief,
      notes: mergedConfirmed,
      needsReconcileDrain,
      shouldRefreshPreClear
    }
  }

  const prevIds = new Set(rt.confirmedNotes.map((note) => note.id))
  const incomingIds = new Set(incomingNotes.map((note) => note.id))
  const hasUnknownRemoteAddition = incomingNotes.some((note) => !prevIds.has(note.id))
  const missingLocalAdds = [...rt.localAddedNotes.values()].filter(
    (note) => !incomingIds.has(note.id)
  )

  if (hasUnknownRemoteAddition && missingLocalAdds.length > 0) {
    const merged = mergeNoteListsById(incomingNotes, missingLocalAdds)
    rt.confirmedNotes = merged
    rt.brief = incomingBrief
    const needsReconcileDrain = enqueueReconcileIfAllowed(rt, merged)
    return {
      brief: incomingBrief,
      notes: merged,
      needsReconcileDrain,
      shouldRefreshPreClear
    }
  }

  for (const localId of rt.localAddedNotes.keys()) {
    if (!incomingIds.has(localId)) {
      rt.localAddedNotes.delete(localId)
    }
  }
  rt.confirmedNotes = incomingNotes
  rt.brief = incomingBrief
  if (incomingMemo) {
    rt.lastCommitUpdatedAt = Math.max(rt.lastCommitUpdatedAt, incomingMemo.updatedAt)
  }
  return {
    brief: incomingBrief,
    notes: incomingNotes,
    needsReconcileDrain: false,
    shouldRefreshPreClear
  }
}
