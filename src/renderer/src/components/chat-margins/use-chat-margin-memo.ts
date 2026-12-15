import { useCallback, useEffect, useRef, useState } from 'react'
import { chatMarginMemoStorageKey, type ChatMarginBriefModelOption } from './chat-margins-contracts'
import {
  getChatMarginMemo,
  hasNativeChatMarginsGetMemo,
  listChatMarginBriefModels,
  subscribeChatMarginMemoUpdates
} from './chat-margins-bridge'
import {
  applyPendingNoteOps,
  computeCarryOverNotes,
  createManualNote,
  type ChatMarginMemoHydrationStatus,
  type UseChatMarginMemoArgs,
  type UseChatMarginMemoResult
} from './chat-margins-memo-notes'
import {
  drainMemoWriteQueue,
  runMemoBriefGeneration,
  runMemoSegmentHydration
} from './chat-margins-memo-actions'
import {
  applyIncomingMemoUpdate,
  collectPendingMemoOps,
  createInitialMemoSlice,
  createMemoRuntimeState,
  memoSegmentKey,
  type MemoRuntimeState,
  type MemoSessionSlice,
  type QueuedNoteWrite
} from './chat-margins-memo-state'

export type { ChatMarginMemoHydrationStatus, UseChatMarginMemoArgs, UseChatMarginMemoResult }

export function useChatMarginMemo(args: UseChatMarginMemoArgs): UseChatMarginMemoResult {
  const {
    executionHostId,
    sessionId,
    clearedFromSessionId,
    clearCount = 0,
    messages,
    preferredModelId,
    isVisible,
    copy
  } = args

  const storageKey = chatMarginMemoStorageKey(executionHostId, sessionId)
  const segmentKey = memoSegmentKey(storageKey, clearCount)

  const [slice, setSlice] = useState<MemoSessionSlice>(() =>
    createInitialMemoSlice({
      executionHostId,
      sessionId,
      clearedFromSessionId,
      storageKey,
      segmentKey
    })
  )
  const [models, setModels] = useState<ChatMarginBriefModelOption[]>([])
  const [reloadNonce, setReloadNonce] = useState(0)

  const runtimeRef = useRef<MemoRuntimeState | null>(null)
  const messagesRef = useRef(messages)
  const copyRef = useRef(copy)
  const clearedFromRef = useRef(clearedFromSessionId)

  useEffect(() => {
    messagesRef.current = messages
  }, [messages])

  useEffect(() => {
    copyRef.current = copy
  }, [copy])

  useEffect(() => {
    clearedFromRef.current = clearedFromSessionId
  }, [clearedFromSessionId])

  const getRuntime = useCallback((): MemoRuntimeState => {
    if (!runtimeRef.current) {
      runtimeRef.current = createMemoRuntimeState()
    }
    return runtimeRef.current
  }, [])

  const drainQueue = useCallback(() => {
    drainMemoWriteQueue({
      rt: getRuntime(),
      executionHostId,
      sessionId,
      setSlice,
      readCopy: () => copyRef.current
    })
  }, [executionHostId, getRuntime, sessionId])

  const enqueueOp = useCallback(
    (
      buildOp: (opId: number) => NonNullable<QueuedNoteWrite['op']>,
      carried = false
    ): Promise<boolean> => {
      const rt = getRuntime()
      if (rt.segmentKey !== segmentKey || rt.hydration !== 'ready') {
        return Promise.resolve(false)
      }
      const opId = rt.nextOpId
      rt.nextOpId += 1
      return new Promise<boolean>((resolve) => {
        rt.queue.push({ op: buildOp(opId), carried, resolve })
        const displayed = applyPendingNoteOps(rt.confirmedNotes, collectPendingMemoOps(rt))
        setSlice((prev) =>
          prev.segmentKey !== segmentKey
            ? prev
            : {
                ...prev,
                notes: displayed,
                noteError: null,
                ...(carried ? { carrying: true } : {})
              }
        )
        drainQueue()
      })
    },
    [drainQueue, getRuntime, segmentKey]
  )

  useEffect(() => {
    if (!isVisible) {
      return
    }
    return runMemoSegmentHydration({
      rt: getRuntime(),
      executionHostId,
      sessionId,
      clearedFromSessionId,
      storageKey,
      segmentKey,
      reloadNonce,
      readCopy: () => copyRef.current,
      setSlice
    })
  }, [
    clearedFromSessionId,
    clearCount,
    executionHostId,
    getRuntime,
    isVisible,
    reloadNonce,
    segmentKey,
    sessionId,
    storageKey
  ])

  useEffect(() => {
    const rt = getRuntime()
    return subscribeChatMarginMemoUpdates((event) => {
      if (event.storageKey !== rt.storageKey || rt.hydration !== 'ready') {
        return
      }
      const activeSegmentKey = rt.segmentKey
      const epoch = rt.segmentEpoch
      const outcome = applyIncomingMemoUpdate(rt, event)
      if (outcome.shouldRefreshPreClear && hasNativeChatMarginsGetMemo()) {
        void getChatMarginMemo({
          executionHostId,
          sessionId,
          clearedFromSessionId: clearedFromRef.current
        })
          .then((refreshed) => {
            if (rt.segmentEpoch !== epoch || !refreshed.preClearMemo) {
              return
            }
            rt.preClearMemo = refreshed.preClearMemo
            setSlice((prev) =>
              prev.segmentKey !== activeSegmentKey
                ? prev
                : { ...prev, preClearMemo: refreshed.preClearMemo }
            )
          })
          .catch(() => undefined)
      }
      setSlice((prev) =>
        prev.segmentKey !== activeSegmentKey
          ? prev
          : { ...prev, brief: outcome.brief, notes: outcome.notes }
      )
      if (outcome.needsReconcileDrain) {
        drainQueue()
      }
    })
  }, [drainQueue, executionHostId, getRuntime, sessionId])

  const loadModels = useCallback((): Promise<ChatMarginBriefModelOption[]> => {
    const rt = getRuntime()
    if (rt.modelsKey === storageKey && rt.modelsPromise) {
      return rt.modelsPromise
    }
    rt.modelsKey = storageKey
    const promise = listChatMarginBriefModels({ executionHostId, sessionId }).then((list) => {
      if (rt.modelsKey === storageKey) {
        rt.models = list
        setModels(list)
      }
      return list
    })
    rt.modelsPromise = promise
    return promise
  }, [executionHostId, getRuntime, sessionId, storageKey])

  useEffect(() => {
    if (isVisible) {
      void loadModels()
    }
  }, [isVisible, loadModels])

  const retryLoad = useCallback(() => setReloadNonce((n) => n + 1), [])

  const addNote = useCallback(
    (rawText: string): Promise<boolean> => {
      const created = createManualNote(rawText)
      return created
        ? enqueueOp((opId) => ({ opId, kind: 'add', note: created }))
        : Promise.resolve(false)
    },
    [enqueueOp]
  )

  const updateNote = useCallback(
    (noteId: string, rawText: string): Promise<boolean> => {
      const text = rawText.trim()
      return text
        ? enqueueOp((opId) => ({ opId, kind: 'update', noteId, text, updatedAt: Date.now() }))
        : Promise.resolve(false)
    },
    [enqueueOp]
  )

  const deleteNote = useCallback(
    (noteId: string): Promise<boolean> => enqueueOp((opId) => ({ opId, kind: 'delete', noteId })),
    [enqueueOp]
  )

  const carryOverPreClearNotes = useCallback((): Promise<boolean> => {
    const rt = getRuntime()
    if (rt.segmentKey !== segmentKey || rt.hydration !== 'ready') {
      return Promise.resolve(false)
    }
    const sourceNotes = rt.preClearMemo?.notes ?? []
    if (sourceNotes.length === 0) {
      return Promise.resolve(false)
    }
    const displayed = applyPendingNoteOps(rt.confirmedNotes, collectPendingMemoOps(rt))
    const appended = computeCarryOverNotes(displayed, sourceNotes)
    if (appended.length === 0) {
      setSlice((prev) =>
        prev.segmentKey !== segmentKey ? prev : { ...prev, preClearCarried: true }
      )
      return Promise.resolve(true)
    }
    return enqueueOp((opId) => ({ opId, kind: 'carry', notes: appended }), true)
  }, [enqueueOp, getRuntime, segmentKey])

  const triggerGenerateBrief = useCallback(
    (overrideModel?: ChatMarginBriefModelOption | null) => {
      runMemoBriefGeneration({
        rt: getRuntime(),
        executionHostId,
        sessionId,
        preferredModelId,
        overrideModel,
        loadModels,
        readCopy: () => copyRef.current,
        readMessages: () => messagesRef.current,
        setSlice
      })
    },
    [executionHostId, getRuntime, loadModels, preferredModelId, sessionId]
  )

  const activeSlice =
    slice.segmentKey === segmentKey
      ? slice
      : createInitialMemoSlice({
          executionHostId,
          sessionId,
          clearedFromSessionId,
          storageKey,
          segmentKey
        })

  return {
    brief: activeSlice.brief,
    notes: activeSlice.notes,
    preClearMemo: activeSlice.preClearMemo,
    preClearCarried: activeSlice.preClearCarried,
    carrying: activeSlice.carrying,
    loading: activeSlice.hydration === 'loading',
    hydrationStatus: activeSlice.hydration,
    generating: activeSlice.generating,
    errorMessage: activeSlice.briefError,
    noteErrorMessage: activeSlice.noteError,
    loadErrorMessage: activeSlice.loadError,
    models,
    loadModels,
    retryLoad,
    addNote,
    updateNote,
    deleteNote,
    carryOverPreClearNotes,
    triggerGenerateBrief
  }
}
