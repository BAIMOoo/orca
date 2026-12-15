import { useCallback, useEffect, useRef, useState } from 'react'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import {
  chatMarginMemoStorageKey,
  type ChatMarginBriefModelOption,
  type ChatMarginBriefState,
  type ChatMarginManualNote,
  type ChatMarginMemoRecord
} from './chat-margins-contracts'
import {
  generateChatMarginBrief,
  getChatMarginMemo,
  listChatMarginBriefModels,
  saveChatMarginMemo,
  subscribeChatMarginMemoUpdates
} from './chat-margins-bridge'
import type { ChatMarginsCopy } from './chat-margins-i18n'
import {
  appendManualNote,
  extractFallbackTranscript,
  mergePreClearNotes,
  updateManualNoteText
} from './chat-margins-memo-notes'

type MemoSessionSlice = {
  storageKey: string
  brief: ChatMarginBriefState | null
  notes: ChatMarginManualNote[]
  preClearMemo: ChatMarginMemoRecord | null
  loading: boolean
  generating: boolean
  errorMessage: string | null
  preClearCarried: boolean
}

function createEmptySlice(storageKey: string): MemoSessionSlice {
  return {
    storageKey,
    brief: null,
    notes: [],
    preClearMemo: null,
    loading: true,
    generating: false,
    errorMessage: null,
    preClearCarried: false
  }
}

export function useChatMarginMemo(args: {
  executionHostId: string
  sessionId: string
  clearedFromSessionId: string | null
  messages: readonly NativeChatMessage[]
  preferredModelId: string | null
  isVisible: boolean
  copy: ChatMarginsCopy
}): {
  brief: ChatMarginBriefState | null
  notes: ChatMarginManualNote[]
  preClearMemo: ChatMarginMemoRecord | null
  preClearCarried: boolean
  loading: boolean
  generating: boolean
  errorMessage: string | null
  models: ChatMarginBriefModelOption[]
  loadModels: () => void
  addNote: (text: string) => void
  updateNote: (noteId: string, text: string) => void
  deleteNote: (noteId: string) => void
  carryOverPreClearNotes: () => void
  triggerGenerateBrief: (overrideModel?: ChatMarginBriefModelOption | null) => void
} {
  const {
    executionHostId,
    sessionId,
    clearedFromSessionId,
    messages,
    preferredModelId,
    isVisible,
    copy
  } = args

  const storageKey = chatMarginMemoStorageKey(executionHostId, sessionId)
  const [slice, setSlice] = useState<MemoSessionSlice>(() => createEmptySlice(storageKey))
  const [models, setModels] = useState<ChatMarginBriefModelOption[]>([])
  const modelsLoadedRef = useRef(false)
  const activeKeyRef = useRef(storageKey)
  const notesRef = useRef<ChatMarginManualNote[]>(slice.notes)
  const messagesRef = useRef(messages)
  const mutationVersionRef = useRef(0)

  useEffect(() => {
    activeKeyRef.current = storageKey
  }, [storageKey])

  useEffect(() => {
    notesRef.current = slice.storageKey === storageKey ? slice.notes : []
  }, [slice.notes, slice.storageKey, storageKey])

  useEffect(() => {
    messagesRef.current = messages
  }, [messages])

  useEffect(() => {
    if (!isVisible) {
      return
    }
    let cancelled = false
    const loadVersion = mutationVersionRef.current
    void getChatMarginMemo({ executionHostId, sessionId, clearedFromSessionId })
      .then((result) => {
        if (cancelled || activeKeyRef.current !== storageKey) {
          return
        }
        setSlice((prev) => {
          // If the user edited or generated while getMemo was in flight, keep newer local state.
          if (mutationVersionRef.current !== loadVersion && prev.storageKey === storageKey) {
            return {
              ...prev,
              preClearMemo: result.preClearMemo ?? prev.preClearMemo,
              loading: false
            }
          }
          return {
            storageKey,
            brief: result.memo?.brief ?? null,
            notes: result.memo?.notes ?? [],
            preClearMemo: result.preClearMemo ?? null,
            loading: false,
            generating: false,
            errorMessage: null,
            preClearCarried: false
          }
        })
      })
      .catch(() => {
        if (cancelled || activeKeyRef.current !== storageKey) {
          return
        }
        setSlice((prev) => ({ ...prev, storageKey, loading: false }))
      })
    return () => {
      cancelled = true
    }
  }, [clearedFromSessionId, executionHostId, isVisible, sessionId, storageKey])

  useEffect(() => {
    return subscribeChatMarginMemoUpdates((event) => {
      const eventKey =
        event.storageKey ?? chatMarginMemoStorageKey(event.executionHostId, event.sessionId)
      if (eventKey !== activeKeyRef.current) {
        return
      }
      setSlice((prev) =>
        prev.storageKey !== eventKey
          ? prev
          : {
              ...prev,
              brief: event.memo?.brief ?? null,
              notes: event.memo?.notes ?? [],
              loading: false
            }
      )
    })
  }, [])

  const loadModels = useCallback(() => {
    if (modelsLoadedRef.current) {
      return
    }
    modelsLoadedRef.current = true
    void listChatMarginBriefModels({ executionHostId, sessionId }).then((list) => {
      setModels(list)
    })
  }, [executionHostId, sessionId])

  const persistNotes = useCallback(
    (nextNotes: ChatMarginManualNote[], carried = false) => {
      mutationVersionRef.current += 1
      notesRef.current = nextNotes
      setSlice((prev) => ({
        ...prev,
        storageKey,
        notes: nextNotes,
        ...(carried ? { preClearCarried: true } : {})
      }))
      void saveChatMarginMemo({ executionHostId, sessionId, notes: nextNotes }).catch(
        () => undefined
      )
    },
    [executionHostId, sessionId, storageKey]
  )

  const addNote = useCallback(
    (rawText: string) => {
      const nextNotes = appendManualNote(notesRef.current, rawText)
      if (nextNotes) {
        persistNotes(nextNotes)
      }
    },
    [persistNotes]
  )

  const updateNote = useCallback(
    (noteId: string, rawText: string) => {
      const nextNotes = updateManualNoteText(notesRef.current, noteId, rawText)
      if (nextNotes) {
        persistNotes(nextNotes)
      }
    },
    [persistNotes]
  )

  const deleteNote = useCallback(
    (noteId: string) => {
      persistNotes(notesRef.current.filter((note) => note.id !== noteId))
    },
    [persistNotes]
  )

  const carryOverPreClearNotes = useCallback(() => {
    const sourceNotes = slice.storageKey === storageKey ? (slice.preClearMemo?.notes ?? []) : []
    if (sourceNotes.length === 0) {
      return
    }
    const merged = mergePreClearNotes(notesRef.current, sourceNotes)
    if (merged.length > notesRef.current.length) {
      persistNotes(merged, true)
    } else {
      setSlice((prev) => ({ ...prev, preClearCarried: true }))
    }
  }, [persistNotes, slice.preClearMemo, slice.storageKey, storageKey])

  const triggerGenerateBrief = useCallback(
    (overrideModel?: ChatMarginBriefModelOption | null) => {
      mutationVersionRef.current += 1
      const requestKey = storageKey
      const chosenModel =
        overrideModel ??
        (preferredModelId ? (models.find((m) => m.id === preferredModelId) ?? null) : null)

      setSlice((prev) => ({
        ...prev,
        storageKey: requestKey,
        generating: true,
        errorMessage: null
      }))

      void generateChatMarginBrief({
        executionHostId,
        sessionId,
        ...(chosenModel ? { agentId: chosenModel.agentId, model: chosenModel.model } : {}),
        language: copy.locale,
        fallbackTranscript: extractFallbackTranscript(messagesRef.current)
      })
        .then((result) => {
          if (activeKeyRef.current !== requestKey) {
            return
          }
          if (result.ok) {
            setSlice((prev) => ({
              ...prev,
              storageKey: requestKey,
              brief: result.brief,
              generating: false,
              errorMessage: null
            }))
            return
          }
          setSlice((prev) => ({
            ...prev,
            storageKey: requestKey,
            generating: false,
            errorMessage: copy.briefErrorMessages[result.errorCode] ?? result.message
          }))
        })
        .catch(() => {
          if (activeKeyRef.current !== requestKey) {
            return
          }
          setSlice((prev) => ({
            ...prev,
            storageKey: requestKey,
            generating: false,
            errorMessage: copy.briefErrorMessages.GENERATION_FAILED
          }))
        })
    },
    [copy, executionHostId, models, preferredModelId, sessionId, storageKey]
  )

  const activeSlice = slice.storageKey === storageKey ? slice : createEmptySlice(storageKey)

  return {
    brief: activeSlice.brief,
    notes: activeSlice.notes,
    preClearMemo: activeSlice.preClearMemo,
    preClearCarried: activeSlice.preClearCarried,
    loading: activeSlice.loading,
    generating: activeSlice.generating,
    errorMessage: activeSlice.errorMessage,
    models,
    loadModels,
    addNote,
    updateNote,
    deleteNote,
    carryOverPreClearNotes,
    triggerGenerateBrief
  }
}
