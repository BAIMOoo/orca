import type { Dispatch, SetStateAction } from 'react'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import type {
  ChatMarginBriefModelOption,
  ChatMarginGenerateBriefResult,
  ChatMarginMemoRecord
} from './chat-margins-contracts'
import {
  generateChatMarginBrief,
  getChatMarginMemo,
  hasNativeChatMarginsGetMemo,
  readFallbackChatMarginMemo,
  saveChatMarginMemo
} from './chat-margins-bridge'
import type { ChatMarginsCopy } from './chat-margins-i18n'
import {
  applyPendingNoteOps,
  extractFallbackTranscript,
  mergeNoteListsById,
  sameNoteList
} from './chat-margins-memo-notes'
import {
  collectPendingMemoOps,
  createMemoSlice,
  enqueueReconcileIfAllowed,
  recordCommittedNoteOp,
  resetRuntimeForSegment,
  type MemoRuntimeState,
  type MemoSessionSlice
} from './chat-margins-memo-state'

function patchSegmentSlice(
  setSlice: Dispatch<SetStateAction<MemoSessionSlice>>,
  segmentKey: string,
  patch: Partial<MemoSessionSlice>
): void {
  setSlice((prev) => (prev.segmentKey !== segmentKey ? prev : { ...prev, ...patch }))
}

export function drainMemoWriteQueue(args: {
  rt: MemoRuntimeState
  executionHostId: string
  sessionId: string
  setSlice: Dispatch<SetStateAction<MemoSessionSlice>>
  readCopy: () => ChatMarginsCopy
}): void {
  const { rt, executionHostId, sessionId, setSlice, readCopy } = args
  if (rt.inFlight !== null || rt.queue.length === 0) {
    return
  }
  const entry = rt.queue.shift()
  if (!entry) {
    return
  }
  rt.inFlight = entry
  rt.dirtyDuringInFlight = false
  const epoch = rt.segmentEpoch
  const activeSegmentKey = rt.segmentKey
  const payloadNotes = entry.op
    ? applyPendingNoteOps(rt.confirmedNotes, [entry.op])
    : (entry.reconcileNotes ?? rt.confirmedNotes)

  void saveChatMarginMemo({ executionHostId, sessionId, notes: payloadNotes })
    .then((result) => {
      if (rt.segmentEpoch !== epoch) {
        entry.resolve(false)
        return
      }
      rt.inFlight = null
      recordCommittedNoteOp(rt, entry.op)
      const savedNotes = result.memo?.notes ?? payloadNotes
      rt.lastCommitUpdatedAt = Math.max(rt.lastCommitUpdatedAt, result.memo?.updatedAt ?? 0)

      let nextConfirmed = savedNotes
      if (rt.dirtyDuringInFlight) {
        const retained = rt.confirmedNotes.filter((note) => !rt.localDeletedIds.has(note.id))
        nextConfirmed = mergeNoteListsById(savedNotes, retained)
        if (!sameNoteList(savedNotes, nextConfirmed)) {
          enqueueReconcileIfAllowed(rt, nextConfirmed, true)
        }
      } else {
        rt.reconcileCount = 0
      }

      rt.confirmedNotes = nextConfirmed
      const displayed = applyPendingNoteOps(rt.confirmedNotes, collectPendingMemoOps(rt))
      patchSegmentSlice(setSlice, activeSegmentKey, {
        notes: displayed,
        noteError: null,
        ...(entry.carried ? { preClearCarried: true, carrying: false } : {})
      })
      entry.resolve(true)
      drainMemoWriteQueue(args)
    })
    .catch(() => {
      if (rt.segmentEpoch !== epoch) {
        entry.resolve(false)
        return
      }
      rt.inFlight = null
      const displayed = applyPendingNoteOps(rt.confirmedNotes, collectPendingMemoOps(rt))
      patchSegmentSlice(setSlice, activeSegmentKey, {
        notes: displayed,
        noteError: readCopy().memoSaveError,
        ...(entry.carried ? { carrying: false } : {})
      })
      entry.resolve(false)
      drainMemoWriteQueue(args)
    })
}

export function runMemoBriefGeneration(args: {
  rt: MemoRuntimeState
  executionHostId: string
  sessionId: string
  preferredModelId: string | null
  overrideModel?: ChatMarginBriefModelOption | null
  loadModels: () => Promise<ChatMarginBriefModelOption[]>
  readCopy: () => ChatMarginsCopy
  readMessages: () => readonly NativeChatMessage[]
  setSlice: Dispatch<SetStateAction<MemoSessionSlice>>
}): void {
  const {
    rt,
    executionHostId,
    sessionId,
    preferredModelId,
    overrideModel,
    loadModels,
    readCopy,
    readMessages,
    setSlice
  } = args
  const epoch = rt.segmentEpoch
  const activeSegmentKey = rt.segmentKey
  patchSegmentSlice(setSlice, activeSegmentKey, { generating: true, briefError: null })

  const startRequest = (
    chosen: ChatMarginBriefModelOption | null
  ): Promise<ChatMarginGenerateBriefResult> | null =>
    rt.segmentEpoch !== epoch
      ? null
      : generateChatMarginBrief({
          executionHostId,
          sessionId,
          ...(chosen ? { agentId: chosen.agentId, model: chosen.model } : {}),
          language: readCopy().locale,
          fallbackTranscript: extractFallbackTranscript(readMessages())
        })

  const knownModel =
    overrideModel ??
    (preferredModelId ? (rt.models.find((item) => item.id === preferredModelId) ?? null) : null)

  const requestPromise =
    preferredModelId && !knownModel
      ? loadModels().then((fetched) =>
          startRequest(fetched.find((item) => item.id === preferredModelId) ?? null)
        )
      : Promise.resolve(startRequest(knownModel))

  void requestPromise
    .then((result) => {
      if (!result || rt.segmentEpoch !== epoch) {
        return
      }
      if (result.ok) {
        rt.brief = result.brief
        patchSegmentSlice(setSlice, activeSegmentKey, {
          brief: result.brief,
          generating: false,
          briefError: null
        })
        return
      }
      patchSegmentSlice(setSlice, activeSegmentKey, {
        generating: false,
        briefError: readCopy().briefErrorMessages[result.errorCode] ?? result.message
      })
    })
    .catch(() => {
      if (rt.segmentEpoch === epoch) {
        patchSegmentSlice(setSlice, activeSegmentKey, {
          generating: false,
          briefError: readCopy().briefErrorMessages.GENERATION_FAILED
        })
      }
    })
}

export function runMemoSegmentHydration(args: {
  rt: MemoRuntimeState
  executionHostId: string
  sessionId: string
  clearedFromSessionId: string | null
  storageKey: string
  segmentKey: string
  reloadNonce: number
  readCopy: () => ChatMarginsCopy
  setSlice: Dispatch<SetStateAction<MemoSessionSlice>>
}): () => void {
  const {
    rt,
    executionHostId,
    sessionId,
    clearedFromSessionId,
    storageKey,
    segmentKey,
    reloadNonce,
    readCopy,
    setSlice
  } = args
  const segmentChanged = rt.segmentKey !== segmentKey
  const sameSessionClear = segmentChanged && rt.storageKey === storageKey
  const prevSnapshot: ChatMarginMemoRecord | null =
    sameSessionClear && (rt.brief !== null || rt.confirmedNotes.length > 0)
      ? {
          schemaVersion: 1,
          storageKey,
          executionHostId,
          sessionId,
          brief: rt.brief,
          notes: rt.confirmedNotes,
          updatedAt: rt.lastCommitUpdatedAt || Date.now()
        }
      : null

  if (segmentChanged || rt.hydration === 'error' || rt.lastReloadNonce !== reloadNonce) {
    resetRuntimeForSegment(rt, storageKey, segmentKey, reloadNonce)
    if (!hasNativeChatMarginsGetMemo()) {
      const local = sameSessionClear
        ? { memo: null, preClearMemo: prevSnapshot }
        : readFallbackChatMarginMemo({ executionHostId, sessionId, clearedFromSessionId })
      rt.hydration = 'ready'
      rt.brief = local.memo?.brief ?? null
      rt.confirmedNotes = local.memo?.notes ?? []
      rt.preClearMemo = local.preClearMemo ?? null
      setSlice(
        createMemoSlice(storageKey, segmentKey, {
          hydration: 'ready',
          brief: rt.brief,
          notes: rt.confirmedNotes,
          preClearMemo: rt.preClearMemo
        })
      )
      return () => undefined
    }
    rt.hydration = 'loading'
    rt.brief = null
    rt.confirmedNotes = []
    rt.preClearMemo = prevSnapshot
    setSlice(createMemoSlice(storageKey, segmentKey))
  }

  if (!hasNativeChatMarginsGetMemo()) {
    const local = readFallbackChatMarginMemo({ executionHostId, sessionId, clearedFromSessionId })
    if (local.preClearMemo && rt.preClearMemo === null) {
      rt.preClearMemo = local.preClearMemo
      setSlice((prev) =>
        prev.segmentKey !== segmentKey ? prev : { ...prev, preClearMemo: local.preClearMemo }
      )
    }
    return () => undefined
  }

  let cancelled = false
  const epoch = rt.segmentEpoch
  void getChatMarginMemo({ executionHostId, sessionId, clearedFromSessionId })
    .then((result) => {
      if (cancelled || rt.segmentEpoch !== epoch) {
        return
      }
      rt.hydration = 'ready'
      rt.preClearMemo = result.preClearMemo ?? rt.preClearMemo ?? prevSnapshot
      rt.lastCommitUpdatedAt = Math.max(rt.lastCommitUpdatedAt, result.memo?.updatedAt ?? 0)
      if (rt.inFlight === null && rt.queue.length === 0) {
        rt.confirmedNotes = result.memo?.notes ?? []
      }
      rt.brief = result.memo?.brief ?? rt.brief
      const displayed = applyPendingNoteOps(rt.confirmedNotes, collectPendingMemoOps(rt))
      setSlice((prev) => {
        const sameSeg = prev.segmentKey === segmentKey
        return createMemoSlice(storageKey, segmentKey, {
          hydration: 'ready',
          brief: rt.brief,
          notes: displayed,
          preClearMemo: rt.preClearMemo,
          preClearCarried: sameSeg ? prev.preClearCarried : false,
          carrying: sameSeg ? prev.carrying : false,
          generating: sameSeg ? prev.generating : false,
          briefError: sameSeg ? prev.briefError : null,
          noteError: sameSeg ? prev.noteError : null
        })
      })
    })
    .catch(() => {
      if (cancelled || rt.segmentEpoch !== epoch || rt.hydration === 'ready') {
        return
      }
      rt.hydration = 'error'
      rt.brief = null
      rt.confirmedNotes = []
      rt.preClearMemo = null
      setSlice(
        createMemoSlice(storageKey, segmentKey, {
          hydration: 'error',
          loadError: readCopy().memoLoadError
        })
      )
    })
  return () => {
    cancelled = true
  }
}
