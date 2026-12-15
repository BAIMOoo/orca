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
  createMemoSlice,
  memoSegmentKey,
  mergeNoteListsById,
  sameNoteList,
  type ChatMarginMemoHydrationStatus,
  type MemoSessionSlice,
  type PendingMemoNoteOp,
  type QueuedNoteWrite
} from './chat-margins-memo-notes'

export {
  createMemoSlice,
  memoSegmentKey,
  type ChatMarginMemoHydrationStatus,
  type MemoSessionSlice,
  type QueuedNoteWrite
}

export type MemoRuntimeState = {
  segmentKey: string
  storageKey: string
  segmentEpoch: number
  clearedAt: number | null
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
  modelsLoaded: boolean
  modelsPromise: Promise<ChatMarginBriefModelOption[]> | null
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
    clearedAt: null,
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
    modelsLoaded: false,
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
  reloadNonce: number,
  clearedAt: number | null = null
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
  rt.clearedAt = clearedAt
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
  const rawIncomingBrief = incomingMemo?.brief ?? null
  const stalePreClearBrief =
    rt.clearedAt !== null &&
    rawIncomingBrief !== null &&
    rawIncomingBrief.generatedAt < rt.clearedAt
  const incomingBrief = stalePreClearBrief ? rt.brief : rawIncomingBrief
  const shouldRefreshPreClear =
    rt.brief !== null && incomingBrief === null && rt.preClearMemo === null

  const pendingOps = collectPendingMemoOps(rt)
  if (
    stalePreClearBrief &&
    incomingMemo !== null &&
    rt.lastCommitUpdatedAt > 0 &&
    incomingMemo.updatedAt < rt.lastCommitUpdatedAt
  ) {
    return {
      brief: rt.brief,
      notes: applyPendingNoteOps(rt.confirmedNotes, pendingOps),
      needsReconcileDrain: false,
      shouldRefreshPreClear: false
    }
  }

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

  const sanitizedIncoming =
    rt.localDeletedIds.size > 0
      ? incomingNotes.filter((note) => !rt.localDeletedIds.has(note.id))
      : incomingNotes
  const resurrectedLocalDelete = sanitizedIncoming.length !== incomingNotes.length

  const prevIds = new Set(rt.confirmedNotes.map((note) => note.id))
  const incomingIds = new Set(sanitizedIncoming.map((note) => note.id))
  const hasUnknownRemoteAddition = sanitizedIncoming.some((note) => !prevIds.has(note.id))
  const missingLocalAdds = [...rt.localAddedNotes.values()].filter(
    (note) => !incomingIds.has(note.id)
  )

  if ((hasUnknownRemoteAddition && missingLocalAdds.length > 0) || resurrectedLocalDelete) {
    const merged =
      hasUnknownRemoteAddition && missingLocalAdds.length > 0
        ? mergeNoteListsById(sanitizedIncoming, missingLocalAdds)
        : sanitizedIncoming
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
  rt.confirmedNotes = sanitizedIncoming
  rt.brief = incomingBrief
  if (incomingMemo) {
    rt.lastCommitUpdatedAt = Math.max(rt.lastCommitUpdatedAt, incomingMemo.updatedAt)
  }
  return {
    brief: incomingBrief,
    notes: sanitizedIncoming,
    needsReconcileDrain: false,
    shouldRefreshPreClear
  }
}
